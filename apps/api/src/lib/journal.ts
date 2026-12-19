import { instanceOf, JOURNAL_RAIDS, journalBosses, TACTIC_BLOCKS, type JournalExport, type RaidPrep, type TacticBlock } from "@forever/game-data";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { tacticEdits } from "../db/schema";

/**
 * Données du Journal de raid d'une guilde pour l'addon (bloc FRJ, addon 1.12.0) : retouches de la tactique des boss des
 * raids à venir du Journal. Plans de salle, chances et places des boss : tâches suivantes (tableaux vides ici).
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
  const rows = await db.select({ boss: tacticEdits.boss, block: tacticEdits.block, lines: tacticEdits.lines, version: tacticEdits.version })
    .from(tacticEdits).where(and(eq(tacticEdits.groupId, groupId), inArray(tacticEdits.boss, keys)));
  const order = (b: string) => TACTIC_BLOCKS.indexOf(b as TacticBlock);
  const edits = rows.filter(r => order(r.block) >= 0)
    .sort((a, b) => keys.indexOf(a.boss) - keys.indexOf(b.boss) || order(a.block) - order(b.block))
    .map(r => ({ boss: r.boss, block: r.block as TacticBlock, version: r.version, lines: r.lines }));
  return { ...empty, edits };
}
