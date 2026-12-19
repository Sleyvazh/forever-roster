import {
  gameName, LOOT_CATEGORIES, LOOT_COUNT_DAYS, lootCategory, lootCountLabel, lootCountShort, lootSkipReason, zonedParts, zonedTime,
  type LootCategory, type LootCategoryCounts, type LootSettings,
} from "@forever/game-data";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, groupCharacters, lootCorrections, lootExclusions, raidLogs, raids, raidSignups, users, type RaidLogLoot } from "../db/schema";
import { groupLootSettings } from "./loot";
import { groupGame, nameIndex } from "./log-names";
import { effectiveLoot, matchDrops, raidReceivers, type EffectiveLoot } from "./loot-receivers";
import { type Lang } from "./i18n";

/**
 * Compte des objets reçus (lot I), montré au conseil du butin (addon) et dans l'onglet Présence.
 * Période choisie par les officiers : saison (depuis une date), 30 derniers jours ou X derniers raids relevés.
 * Comptent les objets de spé principale (lootSkipReason), sauf ceux que les officiers ont exclus,
 * plus les corrections manuelles datées dans la période. Total par perso, et par joueur (ses persos du groupe).
 * Détail du total (retours du raid de test) : conseil BiS, conseil Upgrade, jets MS (lootCategory), plus les corrections
 * de ces catégories ; le reste (chef de butin, objet noté, soft reserve, correction sans catégorie) est dans le total seulement.
 */

const key = (name: string) => gameName(name).toLowerCase();
/** Un objet du bilan tel que relevé (nom d'origine, avant un changement de receveur). */
const dropKey = (raidId: string, l: EffectiveLoot) => `${raidId}:${l.itemId}:${l.at}:${key(l.reassigned?.previous ?? l.name)}`;

/** Minuit (heure de Paris) du jour AAAA-MM-JJ. */
export function seasonStartDate(day: string | null): Date | null {
  const m = day?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return zonedTime(Number(m[1]), Number(m[2]), Number(m[3]), 0, 0);
}
/** Aujourd'hui (heure de Paris), au format AAAA-MM-JJ. */
export function todayParis(now = new Date()) {
  const p = zonedParts(now);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export interface LootCountRow {
  characterId: string; userId: string; name: string; cls: string; owner: string; isMain: boolean;
  /** Royaume de la fiche (Roster : noms « Prénom-Royaume » de la ligne N du texte pour l'addon). */
  realm: string;
  /** Objets de ce perso (corrections comprises), et de tous les persos du joueur dans le groupe. */
  own: number; player: number;
  /** Le compte retenu par le groupe (par joueur ou par perso). */
  count: number;
  /** Détail du compte retenu (même période, par joueur ou par perso) : BiS, Upgrade, jets MS ; le reste est dans count seulement. */
  bis: number; upgrade: number; ms: number;
}
export interface LootCountSummary {
  mode: LootSettings["countMode"]; by: LootSettings["countBy"];
  /** « depuis le 05/11/2026 », « sur les 30 derniers jours »… et version courte (« saison », « 30 j », « 5 raids »). */
  label: string; short: string;
  /** Début de la période (null : tout l'historique). */
  since: Date | null;
  /** Raids relevés pris en compte. */
  raids: number;
}

/** Bilans du groupe dans la période (du plus récent au plus ancien) et début effectif de la période. */
async function windowLogs(db: Db, groupId: string, s: LootSettings, now: Date) {
  const when = sql<Date>`coalesce(${raids.scheduledAt}, ${raidLogs.startedAt})`;
  let since: Date | null = s.countMode === "days" ? new Date(now.getTime() - LOOT_COUNT_DAYS * 86400_000)
    : s.countMode === "season" ? seasonStartDate(s.seasonStart) : null;
  const logs = await db.select({ raidId: raidLogs.raidId, loot: raidLogs.loot, when: when.mapWith(v => new Date(v as unknown as string)) })
    .from(raidLogs).innerJoin(raids, eq(raids.id, raidLogs.raidId))
    .where(and(eq(raids.groupId, groupId), ...(since ? [gte(when, since)] : [])))
    .orderBy(desc(when)).limit(s.countMode === "raids" ? s.countRaids : 500);
  // X derniers raids : la période commence au plus ancien d'entre eux (pour les corrections)
  if (s.countMode === "raids" && logs.length >= s.countRaids) since = logs.at(-1)!.when;
  return { logs, since };
}

export async function groupLootCounts(db: Db, groupId: string, settings?: LootSettings, now = new Date(), lang: Lang = "fr") {
  const s = settings ?? await groupLootSettings(db, groupId);
  const { logs, since } = await windowLogs(db, groupId, s, now);
  const chars = await db.select({ id: characters.id, name: characters.name, realm: characters.realm, cls: characters.cls, userId: characters.userId, owner: users.displayName, isMain: groupCharacters.isMain })
    .from(characters).innerJoin(groupCharacters, and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.groupId, groupId)))
    .innerJoin(users, eq(users.id, characters.userId));
  // Noms relevés : prénom (Forever) ou « Prénom-Royaume » (Roster)
  const find = nameIndex(await groupGame(db, groupId), chars);

  const ids = logs.map(l => l.raidId);
  const excluded = await raidExclusions(db, logs);
  const receivers = await raidReceivers(db, ids);
  const signed = new Set(ids.length ? (await db.select({ raidId: raidSignups.raidId, characterId: raidSignups.characterId }).from(raidSignups).where(inArray(raidSignups.raidId, ids)))
    .flatMap(x => (x.characterId ? [`${x.raidId}:${x.characterId}`] : [])) : []);

  const nowSec = Math.floor(now.getTime() / 1000);
  // Par perso : total et détail (BiS, Upgrade, jets MS)
  type Tally = { n: number } & LootCategoryCounts;
  const zero = (): Tally => ({ n: 0, bis: 0, upgrade: 0, ms: 0 });
  const own = new Map<string, Tally>();
  const add = (id: string, n: number, kind: LootCategory | null) => {
    const t = own.get(id) ?? zero();
    t.n += n;
    if (kind) t[kind] += n;
    own.set(id, t);
  };
  for (const l of logs) {
    // Receveurs changés par les officiers : un characterId forcé l'emporte sur le prénom du bilan
    for (const x of effectiveLoot(l.loot, receivers.get(l.raidId) ?? [])) {
      if (!countsHere(l.raidId, x, excluded, nowSec)) continue;
      const list = x.characterId ? chars.filter(c => c.id === x.characterId) : find(x.name);
      // Même prénom pour deux persos du groupe : celui inscrit au raid
      const c = list.find(c => signed.has(`${l.raidId}:${c.id}`)) ?? list[0];
      if (c) add(c.id, 1, lootCategory(x));
    }
  }
  // Une correction avec une catégorie compte dans le total et dans sa catégorie
  const corrections = await db.select({ characterId: lootCorrections.characterId, delta: lootCorrections.delta, kind: lootCorrections.kind }).from(lootCorrections)
    .where(and(eq(lootCorrections.groupId, groupId), ...(since ? [gte(lootCorrections.createdAt, since)] : [])));
  for (const c of corrections) add(c.characterId, c.delta, c.kind);

  const perUser = new Map<string, Tally>();
  for (const c of chars) {
    const t = perUser.get(c.userId) ?? zero(), o = own.get(c.id);
    if (o) for (const k of ["n", ...LOOT_CATEGORIES] as const) t[k] += o[k];
    perUser.set(c.userId, t);
  }
  const rows: LootCountRow[] = chars.map(c => {
    const o = own.get(c.id) ?? zero(), p = perUser.get(c.userId) ?? zero();
    const kept = s.countBy === "player" ? p : o;
    return { characterId: c.id, userId: c.userId, name: c.name, realm: c.realm, cls: c.cls, owner: c.owner, isMain: c.isMain,
      own: o.n, player: p.n, count: kept.n, bis: kept.bis, upgrade: kept.upgrade, ms: kept.ms };
  });
  const summary: LootCountSummary = { mode: s.countMode, by: s.countBy, label: lootCountLabel(s, lang), short: lootCountShort(s, lang), since, raids: logs.length };
  return { summary, rows };
}

/** Objets exclus des raids (un objet du bilan est repéré par `dropKey`). */
export type Exclusions = Set<string>;

/**
 * Exclusions des raids donnés. Une exclusion suit l'objet : retrouvé par son identifiant et son heure (2 s près),
 * le prénom ne sert qu'à départager deux exemplaires ; un nouvel envoi du bilan, ou un changement de receveur, la garde.
 */
export async function raidExclusions(db: Db, logs: { raidId: string; loot: RaidLogLoot[] }[]): Promise<Exclusions> {
  const out: Exclusions = new Set();
  if (!logs.length) return out;
  const lootOf = new Map(logs.map(l => [l.raidId, l.loot]));
  const rows = await db.select().from(lootExclusions).where(inArray(lootExclusions.raidId, logs.map(l => l.raidId)));
  for (const raidId of new Set(rows.map(e => e.raidId))) {
    const mine = rows.filter(e => e.raidId === raidId), loot = lootOf.get(raidId) ?? [];
    matchDrops(loot, mine.map(e => ({ itemId: e.itemId, at: e.at, name: e.recipient }))).forEach(i => { if (i >= 0) out.add(dropKey(raidId, loot[i]!)); });
  }
  return out;
}

/** L'objet est-il sorti du compte par un officier ? */
export const isExcluded = (raidId: string, l: EffectiveLoot, exclusions: Exclusions) => exclusions.has(dropKey(raidId, l));

/** L'objet compte-t-il (spé principale, ni en attente ni gardé, pas exclu par un officier) ? `now` : heure unix. */
export function countsHere(raidId: string, l: EffectiveLoot, excluded: Exclusions, now: number) {
  return lootSkipReason(l, now) === null && !isExcluded(raidId, l, excluded);
}
