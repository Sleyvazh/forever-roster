/**
 * Géométrie de la page « Cartes des raids » (composants/JournalMapsAdmin.tsx) : points et cadres sont en millièmes de la
 * feuille (entiers de 0 à 1000, comme le bloc FRJ), la vue (zoom et décalage) en pixels de la carte affichée.
 * Fonctions pures, vérifiées par e2e/journal-cartes.spec.ts (et planCrop par src/journalMap.test.ts).
 */

export const SIDE = 1000;
export interface Frame { x: number; y: number; w: number; h: number }
export interface View { z: number; tx: number; ty: number }
export const MIN_ZOOM = 1, MAX_ZOOM = 4;
/** Plus petit côté d'un cadre tracé : en dessous, c'est un clic, pas un cadre. */
export const MIN_FRAME = 10;

export const clamp = (n: number, lo = 0, hi = SIDE) => Math.min(hi, Math.max(lo, Math.round(n)));

/** Cadre passant par deux coins quelconques (le sens du glissé n'importe pas), ramené dans la carte ; null s'il est trop petit. */
export function frameFromCorners(a: { x: number; y: number }, b: { x: number; y: number }): Frame | null {
  const x = clamp(Math.min(a.x, b.x)), y = clamp(Math.min(a.y, b.y));
  const w = clamp(Math.max(a.x, b.x)) - x, h = clamp(Math.max(a.y, b.y)) - y;
  return w < MIN_FRAME || h < MIN_FRAME ? null : { x, y, w, h };
}

/** Cadre de même taille, déplacé de (dx, dy) sans sortir de la carte. */
export const moveFrame = (f: Frame, dx: number, dy: number): Frame => ({ ...f, x: clamp(f.x + dx, 0, SIDE - f.w), y: clamp(f.y + dy, 0, SIDE - f.h) });

/** Cadre dont le coin bas-droite est tiré en (x, y) : au moins MIN_FRAME de côté, dans la carte. */
export const resizeFrame = (f: Frame, x: number, y: number): Frame => ({
  ...f, w: clamp(x - f.x, Math.min(MIN_FRAME, SIDE - f.x), SIDE - f.x), h: clamp(y - f.y, Math.min(MIN_FRAME, SIDE - f.y), SIDE - f.y),
});

/** Cadre issu d'un des quatre champs : entiers de 0 à 1000, largeur et hauteur d'au moins 1, le tout dans la carte (x et y se limitent à la taille, w et h à la position). */
export function frameFromFields(f: Frame, key: keyof Frame, value: number): Frame {
  const v = clamp(Number.isFinite(value) ? value : 0);
  if (key === "x") return { ...f, x: clamp(v, 0, SIDE - f.w) };
  if (key === "y") return { ...f, y: clamp(v, 0, SIDE - f.h) };
  if (key === "w") return { ...f, w: clamp(v, 1, SIDE - f.x) };
  return { ...f, h: clamp(v, 1, SIDE - f.y) };
}

/** Vue ramenée sur la carte : le contenu zoomé couvre toujours tout le cadre d'affichage (width × height). */
export function clampView(v: View, width: number, height: number): View {
  const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.z));
  return { z, tx: Math.min(0, Math.max(width * (1 - z), v.tx)), ty: Math.min(0, Math.max(height * (1 - z), v.ty)) };
}

/** Zoom de facteur `factor` autour du point (px, py) du cadre d'affichage : le point sous le curseur ne bouge pas. */
export function zoomAt(v: View, factor: number, px: number, py: number, width: number, height: number): View {
  const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.z * factor));
  const k = z / v.z;
  return clampView({ z, tx: px - (px - v.tx) * k, ty: py - (py - v.ty) * k }, width, height);
}

/** Côté du carré d'un plan dans l'addon (JournalPlan.lua, MAX_SIDE) et marge du point du boss (la moitié de ses 22 px). */
export const PLAN_SIDE = 250, BOSS_MARGIN = 11;
export interface Rect { x: number; y: number; w: number; h: number }
export interface PlanCrop { image: Rect; sheet: Rect; boss: { x: number; y: number } }

/**
 * Fond d'un plan : la partie de la feuille (`sheet`, en pixels de la feuille) dans le cadre de la salle (`frame`, millièmes de la
 * feuille), posée dans un carré de `side` pixels, comme JM.Draw et JM.Point de l'addon (addon/ForeverRoster/JournalMap.lua) : une
 * seule échelle pour les deux axes, la plus grande qui fait tenir le cadre dans le carré, image centrée (bandes de fond uni sur les
 * deux autres côtés). `image` : la fenêtre du cadre dans le carré ; `sheet` : toute la feuille dans le carré (elle déborde, la
 * fenêtre la coupe) ; `boss` : le point du boss (millièmes de la feuille) dans le carré, tenu à `margin` pixels des bords comme
 * JP.DrawBackground. Aucun arrondi, comme l'addon (flottants des deux côtés). Mêmes vecteurs de test que addon/tests/wow_sim.lua.
 */
export function planCrop(sheet: { w: number; h: number }, frame: Frame, boss: { x: number; y: number }, side = PLAN_SIDE, margin = BOSS_MARGIN): PlanCrop {
  const vx = frame.x / SIDE * sheet.w, vy = frame.y / SIDE * sheet.h, vw = frame.w / SIDE * sheet.w, vh = frame.h / SIDE * sheet.h;
  const sc = Math.min(side / vw, side / vh);
  const ox = (side - vw * sc) / 2, oy = (side - vh * sc) / 2;
  const keep = (n: number) => Math.min(side - margin, Math.max(margin, n));
  return {
    image: { x: ox, y: oy, w: vw * sc, h: vh * sc },
    sheet: { x: ox - vx * sc, y: oy - vy * sc, w: sheet.w * sc, h: sheet.h * sc },
    boss: { x: keep(ox + (boss.x / SIDE * sheet.w - vx) * sc), y: keep(oy + (boss.y / SIDE * sheet.h - vy) * sc) },
  };
}

/**
 * Les tuiles de la feuille qui touchent la fenêtre du cadre (intersection d'aire non nulle), dans l'ordre de la feuille : seules
 * celles-ci sont posées, comme dans l'addon (render). Aucune : l'addon garde le fond uni et le boss au centre, le site aussi.
 */
export function tilesInFrame<T extends { x: number; y: number; w: number; h: number }>(sheet: { w: number; h: number; tiles: T[] }, frame: Frame): T[] {
  const vx = frame.x / SIDE * sheet.w, vy = frame.y / SIDE * sheet.h, vw = frame.w / SIDE * sheet.w, vh = frame.h / SIDE * sheet.h;
  return sheet.tiles.filter(t => Math.min(t.x + t.w, vx + vw) > Math.max(t.x, vx) && Math.min(t.y + t.h, vy + vh) > Math.max(t.y, vy));
}
