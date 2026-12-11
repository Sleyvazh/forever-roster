import { GAME_TIMEZONE, RAID_CHANNEL_KEEP_MS, raidChannelName, type RaidChannelError } from "@forever/game-data";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { groups, raidChannels, raids } from "../db/schema";
import { KEEP_AFTER_MS } from "./channels";
import { bus } from "./events";
import { retireAnnouncements } from "./signups";

/**
 * Un salon Discord par raid (11/12/2026, réglage de la guilde, coupé d'office) : le bot crée le salon de chaque raid à
 * venir à côté de #raids (même catégorie, mêmes droits), y pose l'annonce et signale le salon d'une ligne dans #raids ;
 * il le renomme si le nom ou la date du raid change, et le supprime 24 h après l'heure du raid (ou avec le raid).
 * Le site garde une ligne par salon dont le bot a rapporté la création (`raid_channels`) : le bot ne supprime que ceux-là.
 * Mécanique : celle des annonces. Le bot relève le travail (`raidChannelWork`), agit sur Discord, rapporte.
 */

type Notice = { channelId: string; messageId: string } | null;
export interface RaidChannelWork {
  create: { raidId: string; groupId: string; guildId: string; modelChannelId: string; name: string; raidName: string; scheduledAt: string | null; lang: "fr" | "en" }[];
  rename: { id: number; channelId: string; name: string; raidName: string; scheduledAt: string | null; lang: "fr" | "en"; notice: Notice }[];
  remove: { id: number; channelId: string; notice: Notice }[];
}
export interface RaidChannelSettings { each: boolean; error: RaidChannelError | null; retryAt: string | null; open: string[] }

/** Après un refus de Discord, la guilde n'a plus de création avant une heure (ses raids restent dans #raids). */
export const RAID_CHANNEL_RETRY_MS = 3600e3;

const notice = (r: { noticeChannelId: string | null; noticeMessageId: string | null }): Notice =>
  r.noticeChannelId && r.noticeMessageId ? { channelId: r.noticeChannelId, messageId: r.noticeMessageId } : null;

/**
 * Raid qui attend son salon : réglage activé, #raids lié, pas de refus en cours, pas encore de salon. L'outbox ne
 * l'annonce pas (pas de passage par #raids) ; la relève du bot le crée. Requête jointe à `groups` et, à gauche, à
 * `raid_channels` (CHANNEL_OF_RAID).
 */
export function awaitingChannel(now: Date): SQL {
  return and(eq(groups.oneChannelPerRaid, true), isNotNull(groups.discordChannelId),
    or(isNull(groups.raidChannelRetryAt), lte(groups.raidChannelRetryAt, now)), isNull(raidChannels.id))!;
}

/**
 * Salons à supprimer : avec `groupId`, tous ceux des raids de ce groupe (réglage coupé, #raids délié ou changé) ; sans,
 * ceux des raids passés depuis plus de 24 h et ceux des groupes au réglage coupé ou sans #raids. La ligne perd son raid
 * (le bot supprime le salon au tour suivant) ; l'annonce de ces raids partait avec le salon : leurs champs Discord sont
 * vidés, un raid à venir est republié dans #raids.
 */
export async function releaseRaidChannels(db: Db, opts: { groupId?: string; now?: Date }): Promise<number> {
  const now = opts.now ?? new Date();
  const rows = await db.select({ id: raidChannels.id, raidId: raids.id, channelId: raidChannels.channelId }).from(raidChannels)
    .innerJoin(raids, eq(raids.id, raidChannels.raidId)).innerJoin(groups, eq(groups.id, raids.groupId))
    .where(opts.groupId ? eq(raids.groupId, opts.groupId) : or(
      lte(raids.scheduledAt, new Date(now.getTime() - RAID_CHANNEL_KEEP_MS)), eq(groups.oneChannelPerRaid, false), isNull(groups.discordChannelId)));
  if (!rows.length) return 0;
  await db.update(raidChannels).set({ raidId: null }).where(inArray(raidChannels.id, rows.map(r => r.id)));
  for (const r of rows) {
    await db.update(raids).set({ discordChannelId: null, discordMessageId: null, discordSyncedAt: null })
      .where(and(eq(raids.id, r.raidId), eq(raids.discordChannelId, r.channelId)));
  }
  return rows.length;
}

/** Travail du bot : salons à créer (10 au plus), à renommer, à supprimer (20 au plus). */
export async function raidChannelWork(db: Db, now: Date): Promise<RaidChannelWork> {
  await releaseRaidChannels(db, { now });
  const toCreate = await db.select({
    raidId: raids.id, groupId: groups.id, guildId: groups.discordGuildId, modelChannelId: groups.discordChannelId, raidName: raids.name, scheduledAt: raids.scheduledAt, lang: groups.lang,
  }).from(raids).innerJoin(groups, eq(groups.id, raids.groupId)).leftJoin(raidChannels, eq(raidChannels.raidId, raids.id))
    .where(and(awaitingChannel(now), or(isNull(raids.scheduledAt), gt(raids.scheduledAt, new Date(now.getTime() - KEEP_AFTER_MS)))))
    .orderBy(asc(raids.createdAt)).limit(10);
  const live = await db.select({ ch: raidChannels, raidName: raids.name, scheduledAt: raids.scheduledAt, lang: groups.lang }).from(raidChannels)
    .innerJoin(raids, eq(raids.id, raidChannels.raidId)).innerJoin(groups, eq(groups.id, raids.groupId));
  const gone = await db.select().from(raidChannels).where(isNull(raidChannels.raidId)).orderBy(asc(raidChannels.id)).limit(20);
  return {
    create: toCreate.map(r => ({
      raidId: r.raidId, groupId: r.groupId, guildId: r.guildId!, modelChannelId: r.modelChannelId!, raidName: r.raidName,
      scheduledAt: r.scheduledAt?.toISOString() ?? null, lang: r.lang, name: raidChannelName(r.raidName, r.scheduledAt, GAME_TIMEZONE, r.lang),
    })),
    rename: live.flatMap(r => {
      const name = raidChannelName(r.raidName, r.scheduledAt, GAME_TIMEZONE, r.lang);
      return name === r.ch.name ? [] : [{
        id: r.ch.id, channelId: r.ch.channelId, name, raidName: r.raidName, scheduledAt: r.scheduledAt?.toISOString() ?? null, lang: r.lang, notice: notice(r.ch),
      }];
    }),
    remove: gone.map(r => ({ id: r.id, channelId: r.channelId, notice: notice(r) })),
  };
}

/**
 * Le bot rapporte un salon créé. Gardé sur le raid s'il existe toujours, réglage activé, #raids lié et sans autre
 * salon (un refus en cours n'empêche pas : un salon créé avant le refus reste) : l'erreur de la guilde est effacée et
 * l'annonce quitte #raids. Sinon la ligne n'a pas de raid : le salon est supprimé au tour suivant.
 */
export async function recordRaidChannel(db: Db, b: { raidId: string; guildId: string; channelId: string; name: string; noticeChannelId: string | null; noticeMessageId: string | null }): Promise<{ kept: boolean }> {
  const [r] = await db.select({ groupId: raids.groupId, each: groups.oneChannelPerRaid, linked: groups.discordChannelId, has: raidChannels.id }).from(raids)
    .innerJoin(groups, eq(groups.id, raids.groupId)).leftJoin(raidChannels, eq(raidChannels.raidId, raids.id)).where(eq(raids.id, b.raidId));
  const kept = !!r && r.each && !!r.linked && !r.has;
  const values = { guildId: b.guildId, channelId: b.channelId, name: b.name, noticeChannelId: b.noticeChannelId, noticeMessageId: b.noticeMessageId };
  // Même salon rapporté deux fois (rapport refait par le bot) : une seule ligne
  const [row] = await db.insert(raidChannels).values({ ...values, raidId: kept ? b.raidId : null })
    .onConflictDoNothing({ target: raidChannels.channelId }).returning({ id: raidChannels.id });
  if (!row) {
    const [cur] = await db.select({ raidId: raidChannels.raidId }).from(raidChannels).where(eq(raidChannels.channelId, b.channelId));
    return { kept: cur?.raidId === b.raidId };
  }
  if (kept) {
    await db.update(groups).set({ raidChannelError: null, raidChannelRetryAt: null }).where(eq(groups.id, r!.groupId));
    await retireAnnouncements(db, r!.groupId);
    bus.group({ t: "raids", g: r!.groupId });
    bus.group({ t: "group", g: r!.groupId });
  }
  return { kept };
}

/** Réglage de la guilde et salons ouverts (noms seulement, jamais d'identifiant), par date du raid. */
export async function raidChannelSettings(db: Db, groupId: string): Promise<RaidChannelSettings> {
  const [g] = await db.select({ each: groups.oneChannelPerRaid, error: groups.raidChannelError, retryAt: groups.raidChannelRetryAt }).from(groups).where(eq(groups.id, groupId));
  const open = await db.select({ name: raidChannels.name }).from(raidChannels).innerJoin(raids, eq(raids.id, raidChannels.raidId))
    .where(eq(raids.groupId, groupId)).orderBy(sql`${raids.scheduledAt} asc nulls last`, asc(raids.name));
  return { each: !!g?.each, error: g?.error ?? null, retryAt: g?.retryAt?.toISOString() ?? null, open: open.map(o => o.name) };
}

/** Groupe dont un raid a ce salon (commandes tapées dans le salon d'un raid). */
export async function groupOfRaidChannel(db: Db, guildId: string, channelId: string) {
  const [r] = await db.select({ group: groups }).from(raidChannels).innerJoin(raids, eq(raids.id, raidChannels.raidId)).innerJoin(groups, eq(groups.id, raids.groupId))
    .where(and(eq(raidChannels.guildId, guildId), eq(raidChannels.channelId, channelId)));
  return r?.group ?? null;
}
