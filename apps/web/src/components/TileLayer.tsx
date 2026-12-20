import type { Frame } from "../journalMap";

/** Une tuile de la minicarte du jeu, en pixels de sa feuille ; `rot: 90` : image tournée d'un quart de tour horaire. */
export interface Tile { file: number; x: number; y: number; w: number; h: number; rot?: 0 | 90 }
/** Une feuille de la carte d'un raid ; `present` : combien de ses tuiles sont sur le serveur. */
export interface Sheet { name: string; w: number; h: number; tiles: Tile[]; present: number }
export interface Place { boss: string; sheet: number; x: number; y: number; frame: Frame | null }
export interface MapRaid { key: string; name: string; sheets: Sheet[]; bosses: { key: string; name: string; place: Place | null }[] }
/** Réponse de GET /journal/maps. */
export interface MapsData { raids: MapRaid[] }

/**
 * Une tuile à sa place sur la feuille, en pourcentages de la feuille (donc exacts à tout zoom). `x, y, w, h` : le rectangle
 * qu'occupe l'image une fois tournée ; `rot: 90` : l'image (h de large, w de haut) est tournée d'un quart de tour dans le
 * sens horaire autour de son coin haut-gauche, posé au coin haut-DROIT du rectangle (left = x + w). Image absente : un fond
 * neutre qui occupe le rectangle (jamais la boîte tournée). Sert à la page « Cartes des raids » et au fond des plans.
 */
export function TileLayer({ tile, sheet, missing, onMissing }: { tile: Tile; sheet: Sheet; missing: boolean; onMissing: () => void }) {
  const px = (v: number) => `${(v / sheet.w) * 100}%`, py = (v: number) => `${(v / sheet.h) * 100}%`;
  if (missing) return <span className="jm-tile missing" style={{ left: px(tile.x), top: py(tile.y), width: px(tile.w), height: py(tile.h) }} aria-hidden />;
  const turned = tile.rot === 90;
  const style = turned
    ? { left: px(tile.x + tile.w), top: py(tile.y), width: px(tile.h), height: py(tile.w), transformOrigin: "0 0", transform: "rotate(90deg)" }
    : { left: px(tile.x), top: py(tile.y), width: px(tile.w), height: py(tile.h) };
  return <img className="jm-tile" style={style} src={`/api/journal/tiles/${tile.file}.png`} alt="" draggable={false} loading="lazy" onError={onMissing} />;
}
