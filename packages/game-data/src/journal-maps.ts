/**
 * Cartes des raids du Journal : le jeu range chaque minicarte de donjon en tuiles carrées (fichiers .blp, référencés
 * par numéro, jamais stockés dans Git). Une « feuille » pose ces tuiles les unes contre les autres, en pixels, pour que
 * l'addon les dessine d'un coup. Ce module porte les types, le nom d'une tuile et l'assemblage ; `scripts/journal-tiles.mjs`
 * relève les tuiles. Les tuiles d'un raid arrivent dans `JOURNAL_SHEETS` quand Flo a validé l'aperçu (liste vide d'ici là).
 */

/** Une tuile posée sur une feuille : numéro de fichier du jeu, coin haut-gauche et taille, en pixels de la feuille. */
export interface MapTile { file: number; x: number; y: number; w: number; h: number }

/** Une feuille de carte : taille en pixels et tuiles posées dessus. */
export interface MapSheet { name: string; w: number; h: number; tiles: MapTile[] }

/**
 * Feuilles de carte par raid (clés de `JOURNAL_RAIDS`). Vide tant qu'aucune carte n'a été relevée : l'addon sait
 * alors qu'il n'y a pas de carte pour ce raid.
 */
export const JOURNAL_SHEETS: Record<string, MapSheet[]> = { bd: [], hyjal: [], ony: [] };

/**
 * Lit un nom de fichier de tuile : `<préfixe>_<groupe>_<colonne>_<ligne>.blp`, où le groupe est trois chiffres avec
 * une lettre facultative devant (`000`, `A_004`, `B_007`) et colonne et ligne deux chiffres. Casse et dossier sont
 * sans importance ; les `.blp.meta` et tout autre nom donnent null.
 * Relevé sur les 52 fichiers d'Onyxia (`KL_OnyxiasLair_B_007_01_00.blp`). Non vérifié : l'ordre colonne puis ligne
 * (les deux ordres existent pour chaque groupe d'Onyxia, l'aperçu tranchera).
 */
export function parseTileName(path: string): { group: string; col: number; row: number } | null {
  const m = /_((?:[a-z]_)?\d{3})_(\d{2})_(\d{2})\.blp$/i.exec(path);
  if (!m) return null;
  return { group: m[1]!, col: Number(m[2]), row: Number(m[3]) };
}

/**
 * Assemble les tuiles en une feuille : chaque tuile est posée à l'origine de son groupe + (colonne, ligne) × `tile`,
 * puis la feuille est ramenée pour que son coin haut-gauche soit en 0,0 ; `w` et `h` couvrent toutes les tuiles.
 * Un numéro de fichier répété n'est gardé qu'une fois. Un groupe sans origine lève une erreur (carte fausse sinon).
 * Rend une liste (une feuille, ou aucune sans tuile) pour s'accorder à `JOURNAL_SHEETS`.
 */
export function assembleSheets(
  tiles: { file: number; group: string; col: number; row: number }[],
  groups: Record<string, { x: number; y: number }>,
  tile: number,
  name = "Carte",
): MapSheet[] {
  const seen = new Set<number>();
  const placed: MapTile[] = [];
  for (const t of tiles) {
    if (seen.has(t.file)) continue;
    seen.add(t.file);
    const origin = groups[t.group];
    if (!origin) throw new Error(`Groupe de tuiles sans origine : ${t.group}`);
    placed.push({ file: t.file, x: origin.x + t.col * tile, y: origin.y + t.row * tile, w: tile, h: tile });
  }
  if (placed.length === 0) return [];
  const minX = Math.min(...placed.map(t => t.x));
  const minY = Math.min(...placed.map(t => t.y));
  const out = placed.map(t => ({ ...t, x: t.x - minX, y: t.y - minY }));
  return [{ name, w: Math.max(...out.map(t => t.x + t.w)), h: Math.max(...out.map(t => t.y + t.h)), tiles: out }];
}
