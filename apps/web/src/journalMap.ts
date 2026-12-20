/**
 * Géométrie de la page « Cartes des raids » (composants/JournalMapsAdmin.tsx) : points et cadres sont en millièmes de la
 * feuille (entiers de 0 à 1000, comme le bloc FRJ), la vue (zoom et décalage) en pixels de la carte affichée.
 * Fonctions pures, vérifiées par e2e/journal-cartes.spec.ts.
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
