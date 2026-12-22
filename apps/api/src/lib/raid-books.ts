import { gameName, howToLoot, RAID_ITEMS_WEB, RAID_TOKENS, attendanceStatus, type AttendanceStatus, type LootHow, type RaidLogAttendee, type RaidLogLoot, type SignupStatus } from "@forever/game-data";
import { and, asc, desc, eq, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, gameItems, groupCharacters, manualLoot, manualPresence, raidLogs, raids } from "../db/schema";
import { effectiveLoot, raidReceivers, type EffectiveLoot } from "./loot-receivers";

/**
 * Le bilan d'un raid tel qu'il compte, au même endroit pour tous les écrans : bilan de l'addon (s'il y en a un), receveurs
 * changés par les officiers, puis butin et présence notés à la main (22/12/2026). Un raid sans bilan de l'addon mais rempli
 * à la main a donc son bilan ici ; un bilan de l'addon reçu plus tard n'efface aucune saisie.
 */
export interface BookLoot extends EffectiveLoot {
  /** Saisi à la main ; `merged` : le même objet pour le même joueur est aussi dans le bilan de l'addon (compté une fois). */
  manual?: { id: string; by: string; how: LootHow; merged: boolean };
  /** Joueur de passage : jamais rapproché d'un perso de la guilde du même prénom. */
  outsider?: boolean;
  /** Saisi à la main, et noté par l'addon chez quelqu'un d'autre : deux exemplaires, ou un receveur à corriger. */
  also?: string;
  /** Nom relevé par l'addon quand la saisie l'a remplacé (repère de l'objet pour les exclusions). */
  raw?: string;
}
export type BookAttendee = RaidLogAttendee & { characterId?: string };
export interface RaidBook {
  raidId: string; name: string; scheduledAt: Date | null; startedAt: Date; endedAt: Date; updatedAt: Date;
  /** Bilan de l'addon reçu, et son auteur. */
  addon: boolean; recorder: string;
  attendees: BookAttendee[];
  /** Présence connue (addon ou à la main) : sans elle, le raid ne compte pas dans les colonnes de présence. */
  hasPresence: boolean;
  /** Présence notée à la main, quand c'est elle qui sert. */
  presence: { by: string; at: Date } | null;
  loot: BookLoot[];
  /** Butin de l'addon tel que relevé (repère des exclusions). */
  rawLoot: RaidLogLoot[];
}

const key = (name: string) => gameName(name).toLowerCase();
const sec = (d: Date) => Math.floor(d.getTime() / 1000);
type ManualRow = { id: string; itemId: number; characterId: string | null; name: string; boss: string; how: LootHow; by: string };

/**
 * Réunit les saisies au butin de l'addon : le même objet pour le même joueur n'est compté qu'une fois, la façon saisie l'emporte.
 * `inGuild` : ce prénom est-il celui d'un perso de la guilde ? Un joueur de passage ne prend jamais la ligne d'un perso de la
 * guilde, même du même prénom.
 */
export function mergeManual(addon: readonly EffectiveLoot[], manual: readonly ManualRow[], at: number, inGuild: (name: string) => boolean): BookLoot[] {
  const out: BookLoot[] = addon.map(l => ({ ...l }));
  const claimed = new Set<number>();
  const added: BookLoot[] = [];
  for (const m of manual) {
    const who = key(m.name);
    const guest = !m.characterId;
    const same = (l: EffectiveLoot) => (guest && inGuild(m.name) ? false : l.characterId ? l.characterId === m.characterId : key(l.name) === who);
    const planned = (l: EffectiveLoot) => !(guest && inGuild(m.name)) && l.state === "hand" && !!l.want && key(l.want) === who;
    const free = addon.flatMap((l, i) => (l.itemId === m.itemId && !claimed.has(i) ? [i] : []));
    const i = free.find(n => !addon[n]!.state && same(addon[n]!)) ?? free.find(n => planned(addon[n]!)) ?? free.find(n => same(addon[n]!));
    const mark = { name: m.name, ...(m.characterId ? { characterId: m.characterId } : { outsider: true }) };
    if (i === undefined) {
      added.push({ itemId: m.itemId, at, boss: m.boss, ...howToLoot(m.how), ...mark, manual: { id: m.id, by: m.by, how: m.how, merged: false } });
      continue;
    }
    claimed.add(i);
    const l = addon[i]!;
    const e: BookLoot = { ...l, ...mark, boss: m.boss || l.boss, raw: l.reassigned?.previous ?? l.name, manual: { id: m.id, by: m.by, how: m.how, merged: true } };
    if (!m.characterId) delete e.characterId;
    const ownHow = m.how !== "none";
    if (l.state) { delete e.state; delete e.want; }
    if (ownHow || (l.state && !planned(l))) { delete e.method; delete e.response; delete e.detail; Object.assign(e, ownHow ? howToLoot(m.how) : { method: "ml" }); }
    out[i] = e;
  }
  for (const e of added) {
    const other = addon.findIndex((l, i) => l.itemId === e.itemId && !claimed.has(i));
    if (other >= 0) e.also = addon[other]!.name;
  }
  return [...out, ...added];
}

/** Bilans d'une guilde (ou de raids précis), du plus récent au plus ancien. `since` : raids depuis cette date. */
export async function raidBooks(db: Db, q: { groupId: string; since?: Date | null; limit?: number } | { raidIds: string[] }): Promise<RaidBook[]> {
  if ("raidIds" in q && !q.raidIds.length) return [];
  const when = sql`coalesce(${raids.scheduledAt}, ${raidLogs.startedAt}, ${raids.createdAt})`;
  const rows = await db.select({
    raidId: raids.id, groupId: raids.groupId, name: raids.name, scheduledAt: raids.scheduledAt, createdAt: raids.createdAt,
    addon: sql<boolean>`${raidLogs.raidId} IS NOT NULL`, recorder: raidLogs.recorder, startedAt: raidLogs.startedAt, endedAt: raidLogs.endedAt, updatedAt: raidLogs.updatedAt,
    attendees: raidLogs.attendees, loot: raidLogs.loot,
  }).from(raids).leftJoin(raidLogs, eq(raidLogs.raidId, raids.id)).where(and(
    "raidIds" in q ? inArray(raids.id, q.raidIds) : eq(raids.groupId, q.groupId),
    or(isNotNull(raidLogs.raidId), sql`EXISTS (SELECT 1 FROM ${manualLoot} WHERE ${manualLoot.raidId} = ${raids.id})`, sql`EXISTS (SELECT 1 FROM ${manualPresence} WHERE ${manualPresence.raidId} = ${raids.id})`),
    ...("groupId" in q && q.since ? [gte(when, q.since)] : []),
  )).orderBy(desc(when), desc(raids.id)).limit("groupId" in q ? q.limit ?? 500 : q.raidIds.length);
  const ids = rows.map(r => r.raidId);
  if (!ids.length) return [];
  const receivers = await raidReceivers(db, ids);
  const loot = await db.select({ id: manualLoot.id, raidId: manualLoot.raidId, itemId: manualLoot.itemId, characterId: manualLoot.characterId, noted: manualLoot.name, name: characters.name,
    boss: manualLoot.boss, how: manualLoot.how, by: manualLoot.createdByName, at: manualLoot.createdAt })
    .from(manualLoot).leftJoin(characters, eq(characters.id, manualLoot.characterId)).where(inArray(manualLoot.raidId, ids)).orderBy(asc(manualLoot.createdAt), asc(manualLoot.id));
  // Prénoms de la guilde, seulement s'il y a un joueur de passage à en distinguer
  const guestRaids = new Set(loot.filter(l => !l.characterId).map(l => l.raidId));
  const guestGroups = [...new Set(rows.filter(r => guestRaids.has(r.raidId)).map(r => r.groupId))];
  const members = new Set((guestGroups.length ? await db.select({ groupId: groupCharacters.groupId, name: characters.name }).from(groupCharacters)
    .innerJoin(characters, eq(characters.id, groupCharacters.characterId)).where(inArray(groupCharacters.groupId, guestGroups)) : []).map(c => `${c.groupId}:${key(c.name)}`));
  const came = await db.select({ raidId: manualPresence.raidId, characterId: manualPresence.characterId, name: characters.name, by: manualPresence.createdByName, at: manualPresence.createdAt })
    .from(manualPresence).innerJoin(characters, eq(characters.id, manualPresence.characterId)).where(inArray(manualPresence.raidId, ids));

  return rows.map(r => {
    const mine = loot.filter(l => l.raidId === r.raidId), present = r.addon ? [] : came.filter(c => c.raidId === r.raidId);
    const start = r.startedAt ?? r.scheduledAt ?? r.createdAt, end = r.endedAt ?? start;
    const rawLoot = r.loot ?? [];
    const stamps = [r.updatedAt, ...mine.map(l => l.at), ...present.map(c => c.at)].filter((d): d is Date => !!d);
    return {
      raidId: r.raidId, name: r.name, scheduledAt: r.scheduledAt, startedAt: start, endedAt: end,
      updatedAt: new Date(Math.max(...stamps.map(d => d.getTime()))),
      addon: r.addon, recorder: r.recorder ?? "",
      attendees: r.addon ? r.attendees ?? [] : present.map(c => ({ name: c.name, characterId: c.characterId, first: sec(start), last: sec(end), samples: 0 })),
      hasPresence: r.addon || present.length > 0,
      presence: present.length ? { by: present[0]!.by, at: present[0]!.at } : null,
      loot: mergeManual(effectiveLoot(rawLoot, receivers.get(r.raidId) ?? []), mine.map(l => ({ ...l, name: l.name ?? l.noted })), sec(r.scheduledAt ?? start), n => members.has(`${r.groupId}:${key(n)}`)),
      rawLoot,
    };
  });
}

/** Statut d'un perso dans ce raid. Noté présent à la main : présent, même inscrit au banc. */
export function bookStatus(b: RaidBook, a: BookAttendee | null, signup: SignupStatus | null): AttendanceStatus | null {
  if (!b.hasPresence) return null;
  if (a?.characterId) return "present";
  return attendanceStatus(a, { start: sec(b.startedAt), end: sec(b.endedAt) }, b.scheduledAt ? sec(b.scheduledAt) : null, signup);
}

/** Cette ligne (objet ou présence) est-elle à ce perso ? Un perso choisi sur le site l'emporte sur le prénom relevé en jeu. */
export const isOf = (x: { name: string; characterId?: string; outsider?: boolean }, c: { id: string; name: string }) =>
  !x.outsider && (x.characterId ? x.characterId === c.id : key(x.name) === key(c.name));

/** Le perso du groupe qui a reçu cet objet ; plusieurs du même prénom : celui inscrit au raid. */
export function receiverIn<T extends { id: string; name: string }>(x: { name: string; characterId?: string; outsider?: boolean }, rows: readonly T[], signed: (id: string) => boolean): T | null {
  const list = rows.filter(c => isOf(x, c));
  return list.find(c => signed(c.id)) ?? list[0] ?? null;
}

const FALLBACK = new Map<number, { name: string; quality: number }>([
  ...Object.entries(RAID_TOKENS).map(([id, t]) => [Number(id), { name: t.name, quality: 4 }] as const),
  ...RAID_ITEMS_WEB.map(i => [i.id, { name: i.name, quality: i.quality }] as const),
]);
/** Nom et qualité des objets : base du jeu, sinon relevé d'un site externe. */
export async function itemNames(db: Db, ids: readonly number[]): Promise<Map<number, { name: string; quality: number }>> {
  const want = [...new Set(ids)];
  const out = new Map(want.flatMap(id => { const f = FALLBACK.get(id); return f ? [[id, f] as const] : []; }));
  if (want.length) for (const i of await db.select({ id: gameItems.id, name: gameItems.name, quality: gameItems.quality }).from(gameItems).where(inArray(gameItems.id, want))) out.set(i.id, { name: i.name, quality: i.quality });
  return out;
}
