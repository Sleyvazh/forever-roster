import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, gameGuilds, groupCharacters, groups, siteAlerts } from "../db/schema";
import { bus } from "./events";

/**
 * Liste de guilde qui n'est plus prise (choix de Flo du 29/11, après 8 jours de listes ignorées sans que personne le
 * voie : le jeu ne donnait plus le royaume). Une guilde liée dont la dernière liste date de plus de 2 jours, alors que
 * des membres ont synchronisé leurs persos depuis (et récemment), est « pas à jour » :
 * - les officiers le voient dans « À faire » de l'Accueil, avec le dernier relevé écarté s'il y en a un ;
 * - les admins du site reçoivent une alerte (e-mail, salon des signalements, État du site), puis une autre quand une
 *   liste est de nouveau prise (site_alerts guild_stale / guild_ok, game_guilds.stale_at).
 * Une guilde où personne ne synchronise n'est pas signalée : rien ne dit qu'une liste aurait dû arriver.
 */

/** Liste plus vieille que ça, avec des synchros de membres depuis : pas à jour. */
export const ROSTER_STALE_MS = 2 * 86400e3;
/** Une synchro compte si elle a eu lieu au moins cette marge après la dernière liste (pas la même synchro). */
const AFTER_ROSTER_MS = 3600e3;

type GuildRow = typeof gameGuilds.$inferSelect;

export interface RosterHealth {
  /** Dernière liste prise (heure de la liste) et le perso qui l'a relevée. */
  rosterAt: Date | null; rosterBy: string;
  /** Dernière synchro d'un perso rangé dans la guilde, et son nom. */
  lastSyncAt: Date | null; lastSyncName: string;
  /** Dernier relevé écarté (autre guilde du jeu), s'il est venu après la dernière liste prise. */
  ignored: { at: Date; by: string; guild: string } | null;
  stale: boolean;
}

/** Santé de la liste d'une guilde liée. */
export async function rosterHealth(db: Db, gg: GuildRow, now: Date): Promise<RosterHealth> {
  const [last] = await db.select({ at: characters.addonSyncedAt, name: characters.name }).from(characters)
    .innerJoin(groupCharacters, and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.groupId, gg.groupId)))
    .where(isNotNull(characters.addonSyncedAt)).orderBy(desc(characters.addonSyncedAt)).limit(1);
  const lastSyncAt = last?.at ?? null;
  const rosterAt = gg.rosterAt;
  const stale = !!rosterAt && !!lastSyncAt
    && now.getTime() - rosterAt.getTime() > ROSTER_STALE_MS
    && lastSyncAt.getTime() > rosterAt.getTime() + AFTER_ROSTER_MS
    && now.getTime() - lastSyncAt.getTime() < ROSTER_STALE_MS;
  const ignored = gg.ignoredAt && (!rosterAt || gg.ignoredAt > rosterAt) ? { at: gg.ignoredAt, by: gg.ignoredBy, guild: gg.ignoredGuild } : null;
  return { rosterAt, rosterBy: gg.rosterBy, lastSyncAt, lastSyncName: last?.name ?? "", ignored, stale };
}

/** « jogging dans les marches · Horde · CAMWOW EU4 Realm 3 PvE », « … · Horde · (sans royaume) ». */
export const gameGuildText = (g: { name: string; faction: string; realm: string }) => `${g.name} · ${g.faction} · ${g.realm || "(sans royaume)"}`;

/** Relevé d'un membre écarté pour cette guilde (il portait une autre guilde du jeu) : gardé pour l'expliquer. */
export async function noteIgnoredRoster(db: Pick<Db, "update">, groupId: string, by: string, g: { name: string; faction: string; realm: string }, now: Date) {
  await db.update(gameGuilds).set({ ignoredAt: now, ignoredBy: by.slice(0, 80), ignoredGuild: gameGuildText(g).slice(0, 200) }).where(eq(gameGuilds.groupId, groupId));
}

/**
 * Vérification de chaque minute (site-status.ts) : ouvre l'alerte d'une guilde dont la liste n'est plus prise, la ferme
 * (« de nouveau à jour ») quand une liste arrive après l'alerte.
 */
export async function checkGuildLists(db: Db, now: Date) {
  const rows = await db.select({ gg: gameGuilds, name: groups.name }).from(gameGuilds).innerJoin(groups, eq(groups.id, gameGuilds.groupId));
  for (const { gg, name } of rows) {
    if (gg.staleAt) {
      // L'alerte s'est ouverte sur une liste de plus de 2 jours : toute liste plus récente la ferme (même relevée en jeu
      // un peu avant l'alerte et envoyée après)
      if (gg.rosterAt && gg.rosterAt.getTime() > gg.staleAt.getTime() - ROSTER_STALE_MS) {
        const [closed] = await db.update(gameGuilds).set({ staleAt: null })
          .where(and(eq(gameGuilds.groupId, gg.groupId), eq(gameGuilds.staleAt, gg.staleAt))).returning({ id: gameGuilds.groupId });
        if (closed) {
          await db.insert(siteAlerts).values({ kind: "guild_ok", text: `La liste de guilde de « ${name} » est de nouveau à jour`, createdAt: now });
          bus.group({ t: "guild", g: gg.groupId });
        }
      }
      continue;
    }
    const h = await rosterHealth(db, gg, now);
    if (!h.stale) continue;
    const days = Math.floor((now.getTime() - h.rosterAt!.getTime()) / 86400e3);
    const [opened] = await db.update(gameGuilds).set({ staleAt: now })
      .where(and(eq(gameGuilds.groupId, gg.groupId), eq(gameGuilds.rosterAt, h.rosterAt!))).returning({ id: gameGuilds.groupId });
    if (opened) await db.insert(siteAlerts).values({ kind: "guild_stale", text: `La liste de guilde de « ${name} » n'est plus prise depuis ${days} jours`, createdAt: now });
  }
}

/** Pour l'e-mail aux admins : où en est la guilde d'une alerte (retrouvée par son nom dans le texte). */
export async function guildAlertDetails(db: Db, text: string, now: Date, when: (d: Date) => string): Promise<string[]> {
  const name = /« (.+) »/.exec(text)?.[1];
  if (!name) return [];
  const [row] = await db.select({ gg: gameGuilds }).from(gameGuilds).innerJoin(groups, eq(groups.id, gameGuilds.groupId)).where(eq(groups.name, name)).limit(1);
  if (!row) return [];
  const h = await rosterHealth(db, row.gg, now);
  return [
    `Guilde du jeu liée : ${gameGuildText(row.gg)}.`,
    h.rosterAt ? `Dernière liste prise : ${when(h.rosterAt)}${h.rosterBy ? `, relevée par ${h.rosterBy}` : ""}.` : "Aucune liste prise.",
    ...(h.lastSyncAt ? [`Dernière synchro d'un membre : ${when(h.lastSyncAt)} (${h.lastSyncName}).`] : []),
    ...(h.ignored ? [`Dernier relevé écarté : ${when(h.ignored.at)}, envoyé par ${h.ignored.by || "?"}, pour la guilde du jeu ${h.ignored.guild} : ce n'est pas celle qui est liée.`] : []),
  ];
}
