import { compOfGroup, gameName, howToLoot, RAID_ITEMS_WEB, RAID_TOKENS, attendanceStatus, type AttendanceStatus, type LootHow, type RaidLogAttendee, type RaidLogLoot, type SignupStatus } from "@forever/game-data";
import { and, asc, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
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
/** `span` : début et fin du relevé où ce joueur a été vu (raid à deux compos, deux relevés). */
export type BookAttendee = RaidLogAttendee & { characterId?: string; span?: { start: number; end: number } };
/** Ce qu'on sait d'une compo (ou du raid entier, à une compo). */
export interface BookPart {
  comp: number; startedAt: Date; endedAt: Date; updatedAt: Date;
  addon: boolean; recorder: string; attendees: BookAttendee[]; hasPresence: boolean; presence: { by: string; at: Date } | null; loot: BookLoot[];
}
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
  /** Raid « 2 × 10 » : ce livre réunit les compos (la soirée compte pour un raid) ; `parts` : chacune, si on en sait quelque chose. */
  parts: BookPart[];
  /** Présence d'une compo pas connue : les persos placés dans l'autre, seuls à pouvoir être dits absents. null : tout est connu. */
  surely: ReadonlySet<string> | null;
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

/** Deux relevés réunis : un joueur vu dans les deux ne compte qu'une fois, là où il est resté le plus longtemps. */
function mergeAttendees(parts: readonly BookPart[]): BookAttendee[] {
  if (parts.length === 1) return parts[0]!.attendees;
  const best = new Map<string, BookAttendee>();
  for (const p of parts) for (const a of p.attendees) {
    const k = a.characterId ?? key(a.name), cur = best.get(k);
    if (!cur || a.last - a.first > cur.last - cur.first) best.set(k, { ...a, span: { start: sec(p.startedAt), end: sec(p.endedAt) } });
  }
  return [...best.values()];
}

/**
 * Bilans d'une guilde (ou de raids précis), du plus récent au plus ancien. `since` : raids depuis cette date. Un livre par
 * raid, même à deux compos (« 2 × 10 ») : chaque compo a son relevé et ses saisies (`parts`), la soirée compte une fois.
 */
export async function raidBooks(db: Db, q: { groupId: string; since?: Date | null; limit?: number } | { raidIds: string[] }): Promise<RaidBook[]> {
  if ("raidIds" in q && !q.raidIds.length) return [];
  const when = sql`coalesce(${raids.scheduledAt}, (SELECT min(${raidLogs.startedAt}) FROM ${raidLogs} WHERE ${raidLogs.raidId} = ${raids.id}), ${raids.createdAt})`;
  const has = (t: typeof raidLogs | typeof manualLoot | typeof manualPresence) => sql`EXISTS (SELECT 1 FROM ${t} WHERE ${t.raidId} = ${raids.id})`;
  const rows = await db.select({ raidId: raids.id, groupId: raids.groupId, name: raids.name, scheduledAt: raids.scheduledAt, createdAt: raids.createdAt, size: raids.size, comps: raids.comps, slots: raids.slots })
    .from(raids).where(and(
      "raidIds" in q ? inArray(raids.id, q.raidIds) : eq(raids.groupId, q.groupId),
      or(has(raidLogs), has(manualLoot), has(manualPresence)),
      ...("groupId" in q && q.since ? [gte(when, q.since)] : []),
    )).orderBy(desc(when), desc(raids.id)).limit("groupId" in q ? q.limit ?? 500 : q.raidIds.length);
  const ids = rows.map(r => r.raidId);
  if (!ids.length) return [];
  const logs = await db.select({ raidId: raidLogs.raidId, comp: raidLogs.comp, recorder: raidLogs.recorder, startedAt: raidLogs.startedAt, endedAt: raidLogs.endedAt, updatedAt: raidLogs.updatedAt,
    attendees: raidLogs.attendees, loot: raidLogs.loot }).from(raidLogs).where(inArray(raidLogs.raidId, ids)).orderBy(asc(raidLogs.comp));
  const receivers = await raidReceivers(db, ids);
  const loot = await db.select({ id: manualLoot.id, raidId: manualLoot.raidId, comp: manualLoot.comp, itemId: manualLoot.itemId, characterId: manualLoot.characterId, noted: manualLoot.name, name: characters.name,
    boss: manualLoot.boss, how: manualLoot.how, by: manualLoot.createdByName, at: manualLoot.createdAt })
    .from(manualLoot).leftJoin(characters, eq(characters.id, manualLoot.characterId)).where(inArray(manualLoot.raidId, ids)).orderBy(asc(manualLoot.createdAt), asc(manualLoot.id));
  // Prénoms de la guilde, seulement s'il y a un joueur de passage à en distinguer
  const guestRaids = new Set(loot.filter(l => !l.characterId).map(l => l.raidId));
  const guestGroups = [...new Set(rows.filter(r => guestRaids.has(r.raidId)).map(r => r.groupId))];
  const members = new Set((guestGroups.length ? await db.select({ groupId: groupCharacters.groupId, name: characters.name }).from(groupCharacters)
    .innerJoin(characters, eq(characters.id, groupCharacters.characterId)).where(inArray(groupCharacters.groupId, guestGroups)) : []).map(c => `${c.groupId}:${key(c.name)}`));
  const came = await db.select({ raidId: manualPresence.raidId, comp: manualPresence.comp, characterId: manualPresence.characterId, name: characters.name, by: manualPresence.createdByName, at: manualPresence.createdAt })
    .from(manualPresence).innerJoin(characters, eq(characters.id, manualPresence.characterId)).where(inArray(manualPresence.raidId, ids));

  return rows.map(r => {
    const inGuild = (n: string) => members.has(`${r.groupId}:${key(n)}`);
    const mine = { logs: logs.filter(l => l.raidId === r.raidId), loot: loot.filter(l => l.raidId === r.raidId), came: came.filter(c => c.raidId === r.raidId) };
    // Receveurs changés : retrouvés une fois dans le butin des deux compos réunies, puis rendus à chaque relevé
    const rawLoot = mine.logs.flatMap(l => l.loot), settled = effectiveLoot(rawLoot, receivers.get(r.raidId) ?? []);
    let from = 0;
    const lootOf = new Map(mine.logs.map(l => [l.comp, settled.slice(from, (from += l.loot.length))]));
    const comps = [...new Set([...mine.logs, ...mine.loot, ...mine.came].map(x => x.comp))].sort((a, b) => a - b);
    const parts = comps.map((comp): BookPart => {
      const log = mine.logs.find(l => l.comp === comp), items = mine.loot.filter(l => l.comp === comp), present = log ? [] : mine.came.filter(c => c.comp === comp);
      const start = log?.startedAt ?? r.scheduledAt ?? r.createdAt, end = log?.endedAt ?? start;
      const stamps = [log?.updatedAt, ...items.map(l => l.at), ...mine.came.filter(c => c.comp === comp).map(c => c.at)].filter((d): d is Date => !!d);
      return {
        comp, startedAt: start, endedAt: end, updatedAt: new Date(Math.max(...stamps.map(d => d.getTime()))), addon: !!log, recorder: log?.recorder ?? "",
        attendees: log ? log.attendees : present.map(c => ({ name: c.name, characterId: c.characterId, first: sec(start), last: sec(end), samples: 0 })),
        hasPresence: !!log || present.length > 0, presence: present.length ? { by: present[0]!.by, at: present[0]!.at } : null,
        loot: mergeManual(lootOf.get(comp) ?? [], items.map(l => ({ ...l, name: l.name ?? l.noted })), sec(r.scheduledAt ?? start), inGuild),
      };
    });
    const seen = parts.filter(p => p.hasPresence), one = seen.length ? seen : parts;
    const blind = new Set(Array.from({ length: r.comps }, (_, i) => i + 1).filter(c => r.comps > 1 && !seen.some(p => p.comp === c)));
    return {
      raidId: r.raidId, name: r.name, scheduledAt: r.scheduledAt,
      startedAt: new Date(Math.min(...one.map(p => p.startedAt.getTime()))), endedAt: new Date(Math.max(...one.map(p => p.endedAt.getTime()))),
      updatedAt: new Date(Math.max(...parts.map(p => p.updatedAt.getTime()))),
      addon: parts.some(p => p.addon), recorder: [...new Set(parts.map(p => p.recorder).filter(Boolean))].join(", "),
      attendees: mergeAttendees(seen.length ? seen : parts), hasPresence: seen.length > 0, presence: seen.find(p => p.presence)?.presence ?? null,
      loot: parts.flatMap(p => p.loot), rawLoot, parts,
      surely: blind.size ? new Set(r.slots.flatMap(s => (s.characterId && !blind.has(compOfGroup(s.group, r)) ? [s.characterId] : []))) : null,
    };
  });
}

/**
 * Statut d'un perso dans ce raid. Noté présent à la main : présent, même inscrit au banc. `ids` : le perso (ou ceux du
 * joueur) ; si la présence d'une des deux compos manque, seul un joueur placé dans l'autre peut être dit absent.
 */
export function bookStatus(b: Pick<RaidBook, "hasPresence" | "startedAt" | "endedAt" | "scheduledAt" | "surely">, a: BookAttendee | null, signup: SignupStatus | null, ids: readonly string[] = []): AttendanceStatus | null {
  if (!b.hasPresence) return null;
  if (a?.characterId) return "present";
  if (!a && signup !== "bench" && b.surely && !ids.some(id => b.surely!.has(id))) return null;
  return attendanceStatus(a, a?.span ?? { start: sec(b.startedAt), end: sec(b.endedAt) }, b.scheduledAt ? sec(b.scheduledAt) : null, signup);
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
