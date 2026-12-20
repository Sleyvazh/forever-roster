/**
 * Cartes des raids du Journal : le jeu range chaque minicarte en tuiles (fichiers .blp, référencés par numéro, jamais
 * stockés dans Git). Une « feuille » pose ces tuiles les unes contre les autres, en pixels, NORD EN HAUT, pour que l'addon
 * et le site les dessinent d'un coup. Ce module porte les types, la lecture des noms de tuiles, la lecture des boîtes des
 * groupes d'une racine WMO et l'assemblage ; `scripts/journal-tiles.mjs` fait le relevé (liste des fichiers, fichiers du
 * jeu, aperçu). Les tuiles d'un raid arrivent dans `JOURNAL_SHEETS` quand Flo a validé l'aperçu (liste vide d'ici là ; Onyxia y est).
 * Le module n'importe rien : le script le transpile tel quel.
 *
 * Recette vérifiée sur les fichiers du jeu (relevé du 20/12/2026, Repaire d'Onyxia, 4 WMO de MD_BarrowDens, HyjalPast) :
 *
 * - Tuile WMO `<racine>_<groupe>_<a>_<b>.blp` : la racine est le fichier `<racine>.wmo` (`KL_OnyxiasLair_B` →
 *   `KL_OnyxiasLair_B.wmo` ; la lettre n'est pas un étage, c'est une autre racine), le groupe son numéro sur trois
 *   chiffres. Dans le repère local du WMO, `a` compte les pas de 256 px le long de X et `b` le long de Y ; l'image est
 *   à 2 px par yard, ancrée en bas à gauche (x de l'image = 2·(X − Xmin du groupe) − 256·a, y COMPTÉ DU BAS =
 *   2·(Y − Ymin du groupe) − 256·b). Une tuile fait au plus 256 px par côté ; la dernière d'un petit groupe est plus
 *   petite : la plus petite puissance de deux ≥ 2 × l'étendue, 256 au plus (128², 256 × 128, 64², jusqu'à 32²). La
 *   taille réelle se lit dans l'en-tête du BLP : l'assemblage la reçoit, il ne la devine pas.
 * - Monde = WMO tourné de 180° (carte « WMO seul », placement à rotation 0, vu sur Onyxia) : dans une image de tuile,
 *   le nord est à GAUCHE. Pour une feuille nord en haut, chaque image est tournée de 90° dans le sens horaire, et
 *   (origine = coin min des groupes qui ont des tuiles) : x = round(2·(Ymin_g − Ymin)) + 256·b,
 *   y = round(2·(Xmin_g − Xmin)) + 256·a, w = hauteur de l'image, h = largeur de l'image. Sur la feuille, le PREMIER
 *   nombre du nom donne donc y et le SECOND x.
 * - Tuile de terrain `<dossier de la carte>/map<col>_<row>.blp` (cartes extérieures, sans WMO) : posée telle quelle,
 *   x = (col − col0) · T, y = (row − row0) · T, T = taille d'une tuile (512 pour HyjalPast), sans rotation.
 *
 * Supposé (non vérifié) : la rotation 180° monde/WMO pour toute carte « WMO seul » (une seule carte vue) ; pour un WMO
 * posé dans un terrain, l'orientation dépend de son placement dans l'ADT ; le nord en haut de HyjalPast (usage des
 * cartes de terrain, pas comparé à un plan officiel) ; le rendu en jeu de la rotation (SetTexCoord non essayé).
 */

/**
 * Une tuile posée sur une feuille nord en haut. `x, y, w, h` : le rectangle (pixels de la feuille, coin haut-gauche,
 * y vers le bas) qu'occupe l'image UNE FOIS TOURNÉE. `rot` : degrés dans le sens horaire dont l'image est tournée
 * pour être dessinée dans ce rectangle.
 *
 * - `rot: 0` : l'image se dessine telle quelle ; sa largeur est `w`, sa hauteur `h` (tuiles de terrain).
 * - `rot: 90` : l'image d'origine fait `h` de large et `w` de haut. Coins : le coin HAUT-GAUCHE du rectangle montre le
 *   coin BAS-GAUCHE de l'image, haut-droit ← haut-gauche, bas-droit ← haut-droit, bas-gauche ← bas-droit. En
 *   coordonnées de texture (u vers la droite, v vers le bas de l'image) : haut-gauche (0,1), bas-gauche (1,1),
 *   haut-droit (0,0), bas-droit (1,0) ; en jeu `tex:SetTexCoord(0,1, 1,1, 0,0, 1,0)` (ordre UL, LL, UR, LR).
 *   En CSS : `left: x + w; top: y; width: h; height: w; transform-origin: 0 0; transform: rotate(90deg)`.
 */
export interface MapTile { file: number; x: number; y: number; w: number; h: number; rot: 0 | 90 }

/** Une feuille de carte : taille en pixels et tuiles posées dessus, dans l'ordre où les dessiner. */
export interface MapSheet { name: string; w: number; h: number; tiles: MapTile[] }

/**
 * Feuilles de carte par raid (clés de `JOURNAL_RAIDS`). Vide tant qu'aucune carte n'a été validée : l'addon sait
 * alors qu'il n'y a pas de carte pour ce raid.
 *
 * - `ony` : relevé du 20/12/2026 (racine `KL_OnyxiasLair_B`, fichiers 213045–213055), comparé au plan officiel du jeu.
 *   C'est la feuille attendue de `fixtures/journal-maps-ony.json` (même taille, mêmes tuiles, même ordre) ; un test
 *   le vérifie. Le nom est celui du raid dans le catalogue.
 * - `bd`, `hyjal` : relevés faits, cartes pas encore validées par Flo.
 */
export const JOURNAL_SHEETS: Record<string, MapSheet[]> = {
  bd: [],
  hyjal: [],
  ony: [{ name: "Onyxia's Lair", w: 771, h: 636, tiles: [
    { file: 213052, x: 259, y: 8, w: 256, h: 256, rot: 90 },
    { file: 213053, x: 515, y: 8, w: 256, h: 256, rot: 90 },
    { file: 213054, x: 259, y: 264, w: 256, h: 256, rot: 90 },
    { file: 213055, x: 515, y: 264, w: 256, h: 256, rot: 90 },
    { file: 213045, x: 213, y: 380, w: 256, h: 256, rot: 90 },
    { file: 213046, x: 469, y: 380, w: 256, h: 256, rot: 90 },
    { file: 213047, x: 153, y: 287, w: 256, h: 256, rot: 90 },
    { file: 213050, x: 129, y: 175, w: 128, h: 256, rot: 90 },
    { file: 213051, x: 145, y: 130, w: 64, h: 64, rot: 90 },
    { file: 213049, x: 73, y: 0, w: 256, h: 256, rot: 90 },
    { file: 213048, x: 0, y: 36, w: 128, h: 128, rot: 90 },
  ] }],
};

/** Nom de tuile lu : tuile WMO (racine, groupe, deux nombres bruts) ou tuile de terrain (carte, colonne, ligne). */
export type TileName =
  | { kind: "wmo"; root: string; group: string; a: number; b: number }
  | { kind: "terrain"; map: string; col: number; row: number };

/**
 * Lit un chemin de tuile de minicarte (casse et séparateur `/` ou `\` sans importance) :
 * - `…/<racine>_<groupe>_<a>_<b>.blp` (groupe : trois chiffres ; a, b : deux chiffres) → tuile WMO. `a` et `b` sont
 *   les deux nombres tels qu'écrits, sans sens de colonne ou de ligne : c'est `assembleWmoSheet` qui les place (a le
 *   long de X du WMO, b le long de Y). La racine est gardée : deux racines d'un même dossier ont les mêmes groupes
 *   (`BarrowDens_000_00_00` et `CorruptBarrowDens_000_00_00`).
 * - `…/<carte>/map<col>_<row>.blp` → tuile de terrain ; `carte` est le dossier qui la contient (sans dossier : null).
 * Tout le reste (`.blp.meta` compris) donne null.
 */
export function parseTileName(path: string): TileName | null {
  const parts = path.split(/[\\/]/);
  const file = parts[parts.length - 1] ?? "";
  const terrain = /^map(\d+)_(\d+)\.blp$/i.exec(file);
  if (terrain) {
    const map = parts.length >= 2 ? parts[parts.length - 2]! : "";
    if (!map) return null;
    return { kind: "terrain", map, col: Number(terrain[1]), row: Number(terrain[2]) };
  }
  const wmo = /^(.+)_(\d{3})_(\d{2})_(\d{2})\.blp$/i.exec(file);
  if (!wmo) return null;
  return { kind: "wmo", root: wmo[1]!, group: wmo[2]!, a: Number(wmo[3]), b: Number(wmo[4]) };
}

/** Boîte englobante d'un groupe WMO, repère local du WMO, en yards : [x, y, z]. */
export interface WmoGroupBox { min: [number, number, number]; max: [number, number, number] }

/**
 * Boîtes des groupes d'une racine WMO (fichier `<racine>.wmo` du jeu), par numéro de groupe sur trois chiffres.
 * Fichier = suite de blocs `[identifiant 4 octets, à l'envers][taille uint32][données]`. `MOHD` : nombre de groupes
 * (uint32 à l'octet 4). `MOGI` : 32 octets par groupe, `uint32 flags`, `float min[3]`, `float max[3]`, `int32` (nom).
 * Drapeau 0x8 : extérieur (pas de tuile) ; 0x2000 : intérieur. Lève une erreur si MOHD ou MOGI manque ou ne concorde pas.
 */
export function readWmoGroupBoxes(bytes: Uint8Array): Record<string, WmoGroupBox & { flags: number }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blocks = new Map<string, { at: number; size: number }>();
  for (let o = 0; o + 8 <= bytes.length;) {
    const id = String.fromCharCode(bytes[o + 3]!, bytes[o + 2]!, bytes[o + 1]!, bytes[o]!);
    const size = view.getUint32(o + 4, true);
    if (o + 8 + size > bytes.length) throw new Error(`Racine WMO tronquée (bloc ${id})`);
    if (!blocks.has(id)) blocks.set(id, { at: o + 8, size });
    o += 8 + size;
  }
  const mohd = blocks.get("MOHD"), mogi = blocks.get("MOGI");
  if (!mohd || mohd.size < 8) throw new Error("Racine WMO sans bloc MOHD");
  if (!mogi) throw new Error("Racine WMO sans bloc MOGI");
  const n = view.getUint32(mohd.at + 4, true);
  if (mogi.size !== 32 * n) throw new Error(`Bloc MOGI de ${mogi.size} octets pour ${n} groupes (32 attendus par groupe)`);
  const out: Record<string, WmoGroupBox & { flags: number }> = {};
  for (let i = 0; i < n; i++) {
    const at = mogi.at + 32 * i;
    const f = (k: number) => view.getFloat32(at + 4 + 4 * k, true);
    out[String(i).padStart(3, "0")] = { flags: view.getUint32(at, true), min: [f(0), f(1), f(2)], max: [f(3), f(4), f(5)] };
  }
  return out;
}

const finite = (v: unknown, what: string) => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} : nombre attendu, reçu ${String(v)}`);
};
const positiveInt = (v: unknown, what: string) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) throw new Error(`${what} : entier positif attendu, reçu ${String(v)}`);
};

/** Ramène les tuiles à 0,0 et calcule la taille de la feuille. */
function toSheet(name: string, placed: MapTile[]): MapSheet {
  const minX = Math.min(...placed.map(t => t.x));
  const minY = Math.min(...placed.map(t => t.y));
  const tiles = placed.map(t => ({ ...t, x: t.x - minX, y: t.y - minY }));
  return { name, w: Math.max(...tiles.map(t => t.x + t.w)), h: Math.max(...tiles.map(t => t.y + t.h)), tiles };
}

/**
 * Feuille nord en haut d'une racine WMO (recette en tête du fichier). `tiles` : une entrée par tuile de CETTE racine,
 * `a`/`b` tels que lus par `parseTileName`, `w`/`h` = largeur et hauteur de l'image du BLP (avant rotation). `groups` :
 * boîtes des groupes de la racine (`readWmoGroupBoxes`) ; seuls ceux qui ont des tuiles fixent l'origine. Toutes les
 * tuiles sortent en `rot: 90` ; la feuille est ramenée à 0,0. Ordre : du groupe le plus bas au plus haut (Z min de la
 * boîte, pour que les étages supérieurs se dessinent par-dessus), puis par numéro de fichier. Lève une erreur sur une
 * liste vide, un groupe sans boîte, un nombre non fini, une taille qui n'est pas un entier positif, un numéro répété.
 */
export function assembleWmoSheet(input: {
  name: string;
  tiles: { file: number; group: string; a: number; b: number; w: number; h: number }[];
  groups: Record<string, WmoGroupBox>;
}): MapSheet {
  const { name, tiles, groups } = input;
  if (tiles.length === 0) throw new Error("Aucune tuile à assembler");
  const seen = new Set<number>();
  for (const t of tiles) {
    positiveInt(t.file, "Numéro de fichier");
    if (seen.has(t.file)) throw new Error(`Tuile ${t.file} en double`);
    seen.add(t.file);
    for (const k of ["a", "b"] as const) {
      finite(t[k], `Tuile ${t.file}, ${k}`);
      if (!Number.isInteger(t[k]) || t[k] < 0) throw new Error(`Tuile ${t.file}, ${k} : entier ≥ 0 attendu`);
    }
    positiveInt(t.w, `Tuile ${t.file}, largeur`);
    positiveInt(t.h, `Tuile ${t.file}, hauteur`);
    const g = groups[t.group];
    if (!g) throw new Error(`Groupe ${t.group} sans boîte (tuile ${t.file})`);
    for (const v of [...g.min, ...g.max]) finite(v, `Boîte du groupe ${t.group}`);
    if (g.min.length !== 3 || g.max.length !== 3) throw new Error(`Boîte du groupe ${t.group} : trois nombres attendus`);
  }
  const used = [...new Set(tiles.map(t => t.group))];
  const xMin = Math.min(...used.map(k => groups[k]!.min[0]));
  const yMin = Math.min(...used.map(k => groups[k]!.min[1]));
  const ordered = [...tiles].sort((p, q) => groups[p.group]!.min[2] - groups[q.group]!.min[2] || p.file - q.file);
  const placed = ordered.map((t): MapTile => {
    const g = groups[t.group]!;
    return {
      file: t.file,
      x: Math.round(2 * (g.min[1] - yMin)) + 256 * t.b,
      y: Math.round(2 * (g.min[0] - xMin)) + 256 * t.a,
      w: t.h,
      h: t.w,
      rot: 90,
    };
  });
  return toSheet(name, placed);
}

/**
 * Feuille d'une carte de terrain : tuiles `map<col>_<row>.blp` de `size` pixels de côté, x = (col − col min) · size,
 * y = (row − row min) · size, `rot: 0`, triées par numéro de fichier. Mêmes refus que `assembleWmoSheet`.
 */
export function assembleTerrainSheet(input: { name: string; tiles: { file: number; col: number; row: number }[]; size: number }): MapSheet {
  const { name, tiles, size } = input;
  positiveInt(size, "Taille des tuiles");
  if (tiles.length === 0) throw new Error("Aucune tuile à assembler");
  const seen = new Set<number>();
  for (const t of tiles) {
    positiveInt(t.file, "Numéro de fichier");
    if (seen.has(t.file)) throw new Error(`Tuile ${t.file} en double`);
    seen.add(t.file);
    for (const k of ["col", "row"] as const) {
      finite(t[k], `Tuile ${t.file}, ${k}`);
      if (!Number.isInteger(t[k])) throw new Error(`Tuile ${t.file}, ${k} : entier attendu`);
    }
  }
  const placed = [...tiles].sort((p, q) => p.file - q.file)
    .map((t): MapTile => ({ file: t.file, x: t.col * size, y: t.row * size, w: size, h: size, rot: 0 }));
  return toSheet(name, placed);
}
