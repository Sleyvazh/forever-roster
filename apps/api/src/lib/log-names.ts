import { gameName, type Game } from "@forever/game-data";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { groups } from "../db/schema";

/**
 * Rapprochement des noms relevés par l'addon (bilans de raid) avec les fiches du groupe : le prénom seul (l'addon ne
 * connaît que lui, le nom de famille est ignoré). Les fonctions gardent leur paramètre `game` (Roster, WoW Retail,
 * retiré le 08/12/2026) pour ne pas changer leurs appels.
 */
type Named = { name: string; realm?: string | null };

/** Clé d'un nom relevé par l'addon. */
export const logKey = (_game: Game, name: string) => gameName(name).toLowerCase();
/** Clé d'une fiche, à comparer à logKey. */
export const charKey = (_game: Game, c: Named) => gameName(c.name).toLowerCase();

/** Ce nom relevé désigne-t-il cette fiche ? */
export const sameLogName = (game: Game, logName: string, c: Named) => logKey(game, logName) === charKey(game, c);

/** Index des fiches par nom relevé : la ou les fiches qui portent ce nom. */
export function nameIndex<T extends Named>(game: Game, rows: T[]) {
  const full = new Map<string, T[]>();
  for (const c of rows) full.set(charKey(game, c), [...(full.get(charKey(game, c)) ?? []), c]);
  return (logName: string): T[] => full.get(logKey(game, logName)) ?? [];
}

/** Jeu d'un groupe (Forever par défaut). */
export async function groupGame(db: Db, groupId: string): Promise<Game> {
  const [g] = await db.select({ game: groups.game }).from(groups).where(eq(groups.id, groupId));
  return g?.game ?? "forever";
}
