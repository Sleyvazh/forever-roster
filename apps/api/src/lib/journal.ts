import { gameName, instanceOf, JOURNAL_RAIDS, journalBosses, matchJournalBoss, PLAN_ROLE_LETTER, TACTIC_BLOCKS, type JournalExport, type JournalPlace, type RaidPrep, type TacticBlock } from "@forever/game-data";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { journalPlaces, raidLogs, raids, tacticEdits } from "../db/schema";
import { HEAL_EXPORT_AFTER_MS, HEAL_EXPORT_BEFORE_MS } from "./heals";
import { groupNames } from "./prep";

/**
 * Données du Journal de raid d'une guilde pour l'addon (bloc FRJ, addon 1.12.0) : plans de salle des raids de la soirée
 * et retouches de la tactique des boss des raids à venir du Journal, chances de butin vues par les guildes du site.
 * Places des boss sur les cartes : posées par les admins du site, communes à toutes les guildes (comme les chances).
 */

/** Raid lu par l'export du FRG (les raids à venir que le bloc FRG liste déjà). */
type JournalRaidRow = { id: string; name: string; scheduledAt: Date | null; prep: RaidPrep };

/** Clé du Journal d'un raid (bd, hyjal, ony) : l'instance de sa préparation, sinon celle de son nom ; null hors Journal. */
export function journalRaidOf(r: { name: string; prep: RaidPrep | null }): string | null {
  const inst = r.prep?.instance ?? instanceOf(r.name);
  return inst && (JOURNAL_RAIDS as readonly string[]).includes(inst) ? inst : null;
}

/**
 * Données du bloc FRJ d'une guilde. `raidRows` : les raids de l'export FRG ; seuls ceux d'une instance du Journal comptent,
 * le plus proche de `now` d'abord (sans date : en dernier). Retouches : boss de ces raids, dans l'ordre des raids puis du
 * catalogue, blocs dans l'ordre de TACTIC_BLOCKS ; version : secondes Unix de la retouche.
 */
export async function journalExportData(db: Db, groupId: string, raidRows: JournalRaidRow[], now: Date): Promise<JournalExport> {
  const dist = (r: JournalRaidRow) => (r.scheduledAt ? Math.abs(r.scheduledAt.getTime() - now.getTime()) : Number.POSITIVE_INFINITY);
  const keys = [...new Set([...raidRows].sort((a, b) => dist(a) - dist(b))
    .flatMap(r => { const k = journalRaidOf(r); return k ? journalBosses(k).map(b => b.key) : []; }))];
  const chances = await journalChances(db, now);
  const places = await journalPlaceList(db);
  if (!keys.length) return { plans: [], edits: [], places, chances };
  const plans = await exportPlans(db, groupId, raidRows, now);
  const rows = await db.select({ boss: tacticEdits.boss, block: tacticEdits.block, lines: tacticEdits.lines, version: tacticEdits.version })
    .from(tacticEdits).where(and(eq(tacticEdits.groupId, groupId), inArray(tacticEdits.boss, keys)));
  const order = (b: string) => TACTIC_BLOCKS.indexOf(b as TacticBlock);
  const edits = rows.filter(r => order(r.block) >= 0)
    .sort((a, b) => keys.indexOf(a.boss) - keys.indexOf(b.boss) || order(a.block) - order(b.block))
    .map(r => ({ boss: r.boss, block: r.block as TacticBlock, version: r.version, lines: r.lines }));
  return { plans, edits, places, chances };
}

/** Cadre lu en base : quatre entiers, sinon pas de cadre (une valeur abîmée ne doit pas casser l'export). */
function readFrame(v: unknown): JournalPlace["frame"] {
  const f = v as Record<string, unknown> | null;
  if (!f || typeof f !== "object") return null;
  const nums = (["x", "y", "w", "h"] as const).map(k => f[k]);
  return nums.every(n => Number.isInteger(n)) ? { x: f.x as number, y: f.y as number, w: f.w as number, h: f.h as number } : null;
}

/**
 * Places des boss sur les cartes, pour toutes les guildes : ordre des raids du Journal puis du catalogue ; une ligne dont
 * le boss n'est plus au catalogue est laissée de côté.
 */
export async function journalPlaceList(db: Db): Promise<JournalPlace[]> {
  const rows = new Map((await db.select().from(journalPlaces)).map(r => [r.boss, r]));
  return JOURNAL_RAIDS.flatMap(raidKey => journalBosses(raidKey).flatMap(b => {
    const r = rows.get(b.key);
    return r ? [{ boss: b.key, sheet: r.sheet, x: r.x, y: r.y, frame: readFrame(r.frame) }] : [];
  }));
}

/**
 * Plans de salle à envoyer : raids du Journal de la soirée (même fenêtre que le plan des soins), boss du catalogue de leur
 * raid dans son ordre, persos encore dans le groupe sous leur prénom en jeu. Un plan sans position n'est pas envoyé (une
 * ligne P sans ligne Q ne dirait rien à l'addon) ; un raid sans plan non plus.
 */
async function exportPlans(db: Db, groupId: string, raidRows: JournalRaidRow[], now: Date): Promise<JournalExport["plans"]> {
  const evening = raidRows.filter(r => r.scheduledAt && journalRaidOf(r)
    && r.scheduledAt.getTime() >= now.getTime() - HEAL_EXPORT_BEFORE_MS && r.scheduledAt.getTime() <= now.getTime() + HEAL_EXPORT_AFTER_MS);
  if (!evening.length) return [];
  const stored = new Map((await db.select({ id: raids.id, plans: raids.plans }).from(raids)
    .where(and(eq(raids.groupId, groupId), inArray(raids.id, evening.map(r => r.id))))).map(r => [r.id, r.plans]));
  if (![...stored.values()].some(p => p.bosses.some(b => b.positions.length))) return [];
  const { byId } = await groupNames(db, groupId);
  return evening.flatMap(r => {
    const catalogue = journalBosses(journalRaidOf(r)!).map(b => b.key);
    const bosses = (stored.get(r.id)?.bosses ?? [])
      .filter(b => catalogue.includes(b.boss) && b.positions.length)
      .sort((a, b) => catalogue.indexOf(a.boss) - catalogue.indexOf(b.boss))
      .map(b => ({ boss: b.boss, version: b.version, positions: b.positions.map(p => ({
        marker: p.marker, role: PLAN_ROLE_LETTER[p.role] ?? "a", x: p.x, y: p.y, name: p.name,
        names: p.characterIds.flatMap(id => { const n = byId.get(id); return n ? [gameName(n)] : []; }),
      })) }));
    return bosses.length ? [{ raidId: r.id, at: Math.floor(r.scheduledAt!.getTime() / 1000), bosses }] : [];
  });
}

/** Durée de garde en mémoire des chances de butin : une heure. */
const CHANCES_TTL_MS = 3_600_000;
let chancesCache: { at: number; data: JournalExport["chances"] } | null = null;

/** Vide la mémoire des chances (tests). */
export function resetJournalChances(): void { chancesCache = null; }

/**
 * Chances de butin vues par toutes les guildes du site : par boss du Journal, nombre de kills et, par objet, nombre de
 * kills où il est tombé. Un bilan compte au plus un kill par boss ; un objet compte une fois par bilan et boss (objets
 * distincts du butin rangé sous ce boss), seulement s'il est dans la table de butin du boss. Bilans sans kill, boss et
 * instances inconnus : ignorés. Rien n'identifie une guilde, une soirée ou un joueur. Gardé une heure en mémoire
 * (`now` sert à l'expiration). Ordre : raids du Journal, boss du catalogue, objets par numéro.
 */
export async function journalChances(db: Db, now: Date): Promise<JournalExport["chances"]> {
  if (chancesCache && now.getTime() - chancesCache.at >= 0 && now.getTime() - chancesCache.at < CHANCES_TTL_MS) return chancesCache.data;
  const rows = await db.select({ kills: raidLogs.kills, loot: raidLogs.loot, name: raids.name, prep: raids.prep })
    .from(raidLogs).innerJoin(raids, eq(raids.id, raidLogs.raidId))
    .where(sql`jsonb_array_length(${raidLogs.kills}) > 0`);
  const counts = new Map<string, { kills: number; items: Map<number, number> }>();
  for (const r of rows) {
    const raidKey = journalRaidOf(r);
    if (!raidKey) continue;
    const killed = new Set(r.kills.flatMap(k => { const b = matchJournalBoss(raidKey, k.boss); return b ? [b] : []; }));
    const dropped = new Map<string, Set<number>>();
    for (const l of r.loot) {
      const b = matchJournalBoss(raidKey, l.boss);
      if (b) (dropped.get(b) ?? dropped.set(b, new Set()).get(b)!).add(l.itemId);
    }
    for (const b of killed) {
      const c = counts.get(b) ?? counts.set(b, { kills: 0, items: new Map() }).get(b)!;
      c.kills++;
      const table = journalBosses(raidKey).find(x => x.key === b)?.loot ?? [];
      for (const id of dropped.get(b) ?? []) if (table.includes(id)) c.items.set(id, (c.items.get(id) ?? 0) + 1);
    }
  }
  const data = JOURNAL_RAIDS.flatMap(raidKey => journalBosses(raidKey).flatMap(b => {
    const c = counts.get(b.key);
    return c ? [{ boss: b.key, kills: c.kills, items: Object.fromEntries([...c.items].sort((x, y) => x[0] - y[0])) as Record<number, number> }] : [];
  }));
  chancesCache = { at: now.getTime(), data };
  return data;
}
