import type { RaidChannelError } from "@forever/game-data";
import type { InternalApi, RaidChannelWork } from "./api";
import { tr, type Lang } from "./i18n";
import { escapeMd } from "./render";
import type { Logger } from "./sync";

/**
 * Un salon Discord par raid (11/12/2026) : le site dit quels raids attendent leur salon, lesquels sont à renommer et à
 * supprimer ; le bot agit sur Discord et rapporte. Il ne supprime que les salons que le site lui désigne, c'est-à-dire
 * ceux dont il a lui-même rapporté la création. Logique pure, testée avec un faux Discord ; main.ts fournit l'accès.
 */

/** Accès à Discord (discord.js dans main.ts, faux dans les tests). Les deux suppressions ne lèvent rien pour un salon ou un message déjà supprimé. */
export interface RaidChannelDiscord {
  /** Crée le salon dans la catégorie de #raids (modelChannelId), avec ses droits ; renvoie l'identifiant du salon. */
  create(c: { guildId: string; modelChannelId: string; name: string }): Promise<string>;
  send(channelId: string, text: string): Promise<string>;
  edit(channelId: string, messageId: string, text: string): Promise<void>;
  rename(channelId: string, name: string): Promise<void>;
  removeChannel(channelId: string): Promise<void>;
  removeMessage(channelId: string, messageId: string): Promise<void>;
}

/** #raids introuvable (supprimé) ou qui n'est pas un salon textuel de serveur. */
export class MissingModel extends Error {
  constructor() { super("salon modèle introuvable"); this.name = "MissingModel"; }
}

/** Codes d'erreur de l'API de Discord. */
const UNKNOWN_CHANNEL = 10003, MISSING_ACCESS = 50001, MISSING_PERMISSIONS = 50013, MAX_GUILD_CHANNELS = 30013, INVALID_FORM = 50035;
/** Après une erreur sur un salon (renommage, suppression), pas de nouvel essai avant une heure. */
export const RETRY_AFTER_ERROR_MS = 3600e3;
/**
 * Discord permet 2 renommages par 10 minutes et par salon ; au-delà, discord.js attend (sans erreur) et bloquerait toute
 * la relève. Un salon n'est donc renommé qu'une fois toutes les 5 minutes : le dernier nom voulu l'emporte.
 */
export const RENAME_EVERY_MS = 5 * 60e3;

/** Droit d'une permission de salon (recopiée de #raids). */
export interface Overwrite { id: string; type: number; allow: bigint; deny: bigint }

/**
 * Droits du salon d'un raid. #raids suit sa catégorie : rien à recopier, le salon suit la catégorie lui aussi (et le bot y
 * garde « Gérer les salons » s'il l'a sur la catégorie). Sinon : les permissions de #raids, limitées à ce que le bot a
 * dans #raids (Discord refuse d'accorder ou d'interdire un droit qu'il n'a pas), plus, pour le bot lui-même, `rights`
 * limités à ce qu'il a dans la catégorie.
 */
export function raidChannelOverwrites(o: { locked: boolean; me: string; overwrites: Overwrite[]; botInModel: bigint; botInParent: bigint; rights?: bigint }): Overwrite[] | undefined {
  if (o.locked) return undefined;
  const rights = o.rights ?? 0n;
  const own = o.overwrites.find(x => x.id === o.me);
  const copied = o.overwrites.filter(x => x.id !== o.me).map(x => ({ id: x.id, type: x.type, allow: x.allow & o.botInModel, deny: x.deny & o.botInModel }));
  return [...copied, {
    id: o.me, type: 1,
    allow: ((own?.allow ?? 0n) & o.botInModel) | (rights & o.botInParent),
    deny: (own?.deny ?? 0n) & ~rights & o.botInModel,
  }];
}

/** Refus de Discord à la création, en code pour le site (Administration › Discord l'explique). */
export function raidChannelError(e: unknown): RaidChannelError {
  if (e instanceof MissingModel) return "missing";
  const code = Number((e as { code?: unknown } | null)?.code);
  if (code === MISSING_PERMISSIONS || code === MISSING_ACCESS) return "permission";
  if (code === MAX_GUILD_CHANNELS) return "full";
  // Catégorie pleine (50 salons) : erreur de formulaire sur la catégorie
  if (code === INVALID_FORM && JSON.stringify((e as { rawError?: unknown }).rawError ?? "").includes("MAX_CHANNELS")) return "full";
  if (code === UNKNOWN_CHANNEL) return "missing";
  return "other";
}

/** Ligne postée dans #raids : « 📅 Nouveau raid : #salon · Hyjal Summit, jeudi 10 décembre 2026 21:00 » (horodatage Discord). */
export function noticeText(v: { channelId: string; raidName: string; scheduledAt: string | null; lang: Lang }): string {
  const channel = `<#${v.channelId}>`, name = escapeMd(v.raidName);
  return v.scheduledAt
    ? tr(v.lang, "📅 Nouveau raid : {channel} · {name}, {when}", { channel, name, when: `<t:${Math.floor(Date.parse(v.scheduledAt) / 1000)}:F>` })
    : tr(v.lang, "📅 Nouveau raid : {channel} · {name}", { channel, name });
}

type Api = Pick<InternalApi, "raidChannels" | "raidChannelCreated" | "raidChannelRenamed" | "raidChannelRemoved" | "raidChannelFailed">;
type Created = { raidId: string; guildId: string; channelId: string; name: string; noticeChannelId: string | null; noticeMessageId: string | null };

export function createRaidChannels(api: Api, discord: RaidChannelDiscord, log: Logger, now = () => Date.now()) {
  /** Salons créés dont le rapport au site a échoué : rapportés au tour suivant, jamais recréés. */
  const unreported = new Map<string, Created>();
  /** Salons en erreur (renommage, suppression) : pas de nouvel essai avant cette heure. */
  const blocked = new Map<number, number>();
  /** Dernier renommage réussi de chaque salon. */
  const renamed = new Map<number, number>();
  let running = false;

  async function report(c: Created) {
    await api.raidChannelCreated(c);
    unreported.delete(c.raidId);
  }

  async function createAll(list: RaidChannelWork["create"]) {
    const refused = new Set<string>();
    for (const c of list) {
      if (refused.has(c.groupId) || unreported.has(c.raidId)) continue;
      let channelId: string;
      try {
        channelId = await discord.create({ guildId: c.guildId, modelChannelId: c.modelChannelId, name: c.name });
      } catch (e) {
        refused.add(c.groupId);
        const error = raidChannelError(e);
        log.warn(`Salon du raid ${c.raidId} non créé (${error})`, e instanceof Error ? e.message : e);
        await api.raidChannelFailed(c.groupId, error);
        continue;
      }
      let noticeMessageId: string | null = null;
      try { noticeMessageId = await discord.send(c.modelChannelId, noticeText({ channelId, raidName: c.raidName, scheduledAt: c.scheduledAt, lang: c.lang })); }
      catch (e) { log.warn(`Ligne du salon ${channelId} non postée`, e instanceof Error ? e.message : e); }
      const created: Created = { raidId: c.raidId, guildId: c.guildId, channelId, name: c.name, noticeChannelId: noticeMessageId ? c.modelChannelId : null, noticeMessageId };
      unreported.set(c.raidId, created);
      log.info(`Salon créé : #${c.name}`);
      await report(created);
    }
  }

  async function guarded(id: number, what: string, fn: () => Promise<void>) {
    if ((blocked.get(id) ?? 0) > now()) return;
    try { await fn(); blocked.delete(id); } catch (e) {
      blocked.set(id, now() + RETRY_AFTER_ERROR_MS);
      log.warn(`Salon ${id} : ${what} impossible (nouvel essai dans une heure)`, e instanceof Error ? e.message : e);
    }
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      // Salons créés dont le rapport au site a échoué : rapportés d'abord, que leur raid attende encore ou non
      for (const c of [...unreported.values()]) {
        try { await report(c); } catch (e) { log.warn(`Salon ${c.channelId} toujours pas rapporté au site`, e instanceof Error ? e.message : e); }
      }
      const work = await api.raidChannels();
      try { await createAll(work.create); } catch (e) { log.warn("Salons des raids non créés", e instanceof Error ? e.message : e); }
      for (const r of work.rename) {
        if (now() - (renamed.get(r.id) ?? -Infinity) < RENAME_EVERY_MS) continue;
        await guarded(r.id, "renommage", async () => {
          await discord.rename(r.channelId, r.name);
          if (r.notice) {
            try { await discord.edit(r.notice.channelId, r.notice.messageId, noticeText({ channelId: r.channelId, raidName: r.raidName, scheduledAt: r.scheduledAt, lang: r.lang })); }
            catch (e) { log.warn(`Ligne du salon ${r.channelId} non mise à jour`, e instanceof Error ? e.message : e); }
          }
          renamed.set(r.id, now());
          await api.raidChannelRenamed(r.id, r.name);
        });
      }
      for (const r of work.remove) {
        await guarded(r.id, "suppression", async () => {
          if (r.notice) await discord.removeMessage(r.notice.channelId, r.notice.messageId);
          await discord.removeChannel(r.channelId);
          await api.raidChannelRemoved(r.id);
        });
      }
    } finally { running = false; }
  }

  return { tick };
}
