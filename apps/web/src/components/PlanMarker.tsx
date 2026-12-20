import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { get } from "../api";
import { N, t } from "../i18n";
import { PLAN_SIDE, planCrop, SIDE } from "../journalMap";
import { TileLayer, type MapsData } from "./TileLayer";

/**
 * Plan de salle (Journal de raid) : les huit marqueurs de raid du jeu, dessinés en SVG dans l'ordre du jeu (1 étoile
 * jaune … 8 crâne blanc), et le fond du plan. Le fond est celui que l'addon montre en jeu : la partie de la carte du raid
 * dans le cadre de la salle du boss (`GET /journal/maps`, recadrage de planCrop), le boss à sa place ; sans place, sans
 * cadre ou sans tuiles, un fond uni, le boss en pastille numérotée au centre.
 */

export const MARKERS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const MARKER_NAME: Record<number, string> = {
  1: N("Étoile"), 2: N("Cercle"), 3: N("Losange"), 4: N("Triangle"), 5: N("Lune"), 6: N("Carré"), 7: N("Croix"), 8: N("Crâne"),
};
export const markerName = (m: number) => t(MARKER_NAME[m] ?? MARKER_NAME[1]!);

/** Dessins des marqueurs (viewBox 24 × 24), repris de la maquette validée. */
const SHAPES: Record<number, ReactNode> = {
  1: <path d="M12 1.5l3.1 6.9 7.4.8-5.5 5 1.6 7.3L12 17.7l-6.6 3.8 1.6-7.3-5.5-5 7.4-.8z" fill="#ffe14a" stroke="#7a5a00" strokeWidth="1" />,
  2: <><circle cx="12" cy="12" r="9.5" fill="#ff8a1e" stroke="#7a3500" strokeWidth="1" /><circle cx="12" cy="12" r="4.5" fill="#ffc27a" /></>,
  3: <><path d="M12 1.5l8 10.5-8 10.5L4 12z" fill="#c85cff" stroke="#4d1470" strokeWidth="1" /><path d="M12 5l4.6 7H7.4z" fill="#e7b3ff" /></>,
  4: <path d="M12 2.5l10 18H2z" fill="#39d24a" stroke="#0f5a18" strokeWidth="1" />,
  5: <path d="M15.5 2.5a10 10 0 1 0 6 16.5A8.5 8.5 0 0 1 15.5 2.5z" fill="#dfe7f5" stroke="#55607a" strokeWidth="1" />,
  6: <><rect x="3" y="3" width="18" height="18" rx="2" fill="#3aa0ff" stroke="#0b3f7a" strokeWidth="1" /><rect x="7" y="7" width="10" height="10" fill="#9fd0ff" /></>,
  7: <path d="M5 2.5l7 6 7-6 2.5 2.5-6 7 6 7-2.5 2.5-7-6-7 6L2.5 19l6-7-6-7z" fill="#f2412f" stroke="#6b0f08" strokeWidth="1" />,
  8: <><path d="M12 2.5c-5 0-8.5 3.4-8.5 7.8 0 2.7 1.3 4.7 3 5.9v3.3h11v-3.3c1.7-1.2 3-3.2 3-5.9 0-4.4-3.5-7.8-8.5-7.8z" fill="#f4f1e8" stroke="#555" strokeWidth="1" />
    <circle cx="8.6" cy="10.5" r="2.1" fill="#222" /><circle cx="15.4" cy="10.5" r="2.1" fill="#222" /><path d="M11 15h2l-1-2.5z" fill="#222" /></>,
};

/** Un marqueur de raid ; décoratif (le bouton qui le porte dit son nom). */
export function MarkerIcon({ marker, size = 22 }: { marker: number; size?: number }) {
  return <svg className="bp-mk" width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false">{SHAPES[marker]}</svg>;
}

/**
 * Fond du plan, carré. Le boss `bossKey` placé avec le cadre de sa salle, et toutes les tuiles de sa feuille sur le serveur : le
 * même recadrage que l'addon (planCrop, JournalMap.lua) — fenêtre du cadre centrée dans le carré, bandes unies autour, tuiles
 * tournées comme sur « Cartes des raids », boss à sa place. Sinon (pas de place, pas de cadre, tuiles absentes, une tuile qui
 * ne se charge pas, cartes illisibles) : fond uni, boss au centre, comme l'addon. Les nombres de planCrop sont en pixels d'un
 * carré de PLAN_SIDE (celui de l'addon) et posés ici en pourcentages du carré affiché. `children` : les marqueurs posés
 * (coordonnées en pourcentage du cadre, 0 à 1000 côté données), toujours en millièmes du CARRÉ.
 */
export function PlanBackground({ bossKey, bossName, children }: { bossKey: string; bossName: string; children?: ReactNode }) {
  const q = useQuery({ queryKey: ["journal-maps"], queryFn: () => get<MapsData>("/journal/maps") });
  const [failed, setFailed] = useState<string | null>(null);
  const raid = q.data?.raids.find(r => r.bosses.some(b => b.key === bossKey));
  const place = raid?.bosses.find(b => b.key === bossKey)?.place ?? null;
  const sheet = place?.frame ? raid?.sheets[place.sheet - 1] : undefined;
  const key = place && JSON.stringify(place);
  if (!place?.frame || !sheet || sheet.tiles.length === 0 || sheet.present < sheet.tiles.length || failed === key) {
    return (
      <div className="bp-bg">
        <span className="bp-boss" title={bossName} aria-hidden>1</span>
        {children}
      </div>
    );
  }
  const f = place.frame;
  const c = planCrop(sheet, f, place);
  // Seules les tuiles qui touchent la fenêtre du cadre (comme l'addon : une tuile hors fenêtre n'est pas chargée)
  const vx = f.x / SIDE * sheet.w, vy = f.y / SIDE * sheet.h, vw = f.w / SIDE * sheet.w, vh = f.h / SIDE * sheet.h;
  const tiles = sheet.tiles.filter(tl => Math.min(tl.x + tl.w, vx + vw) > Math.max(tl.x, vx) && Math.min(tl.y + tl.h, vy + vh) > Math.max(tl.y, vy));
  const pct = (n: number, of = PLAN_SIDE) => `${(n / of) * 100}%`;
  return (
    <div className="bp-bg map">
      <div className="bp-crop" style={{ left: pct(c.image.x), top: pct(c.image.y), width: pct(c.image.w), height: pct(c.image.h) }} aria-hidden>
        <div className="bp-sheet" style={{
          left: pct(c.sheet.x - c.image.x, c.image.w), top: pct(c.sheet.y - c.image.y, c.image.h), width: pct(c.sheet.w, c.image.w), height: pct(c.sheet.h, c.image.h),
        }}>
          {tiles.map(tl => <TileLayer key={tl.file} tile={tl} sheet={sheet} missing={false} onMissing={() => setFailed(key)} />)}
        </div>
      </div>
      <span className="bp-boss" style={{ left: pct(c.boss.x), top: pct(c.boss.y) }} title={bossName} aria-hidden>1</span>
      {children}
    </div>
  );
}
