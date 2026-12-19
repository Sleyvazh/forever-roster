import { gameName, instanceOf, JOURNAL_RAIDS, journalBosses, PLAN_ROLE_LETTER, TACTIC_BLOCKS, type JournalExport, type RaidPrep, type TacticBlock } from "@forever/game-data";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { raids, tacticEdits } from "../db/schema";
import { HEAL_EXPORT_AFTER_MS, HEAL_EXPORT_BEFORE_MS } from "./heals";
import { groupNames } from "./prep";

/**
 * Données du Journal de raid d'une guilde pour l'addon (bloc FRJ, addon 1.12.0) : plans de salle des raids de la soirée
 * et retouches de la tactique des boss des raids à venir du Journal. Chances et places des boss : tâches suivantes
 * (tableaux vides ici).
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
  const empty: JournalExport = { plans: [], edits: [], places: [], chances: [] };
  if (!keys.length) return empty;
  const plans = await exportPlans(db, groupId, raidRows, now);
  const rows = await db.select({ boss: tacticEdits.boss, block: tacticEdits.block, lines: tacticEdits.lines, version: tacticEdits.version })
    .from(tacticEdits).where(and(eq(tacticEdits.groupId, groupId), inArray(tacticEdits.boss, keys)));
  const order = (b: string) => TACTIC_BLOCKS.indexOf(b as TacticBlock);
  const edits = rows.filter(r => order(r.block) >= 0)
    .sort((a, b) => keys.indexOf(a.boss) - keys.indexOf(b.boss) || order(a.block) - order(b.block))
    .map(r => ({ boss: r.boss, block: r.block as TacticBlock, version: r.version, lines: r.lines }));
  return { ...empty, plans, edits };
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
