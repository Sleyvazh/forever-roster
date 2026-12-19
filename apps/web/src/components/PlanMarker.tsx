import type { ReactNode } from "react";
import { N, t } from "../i18n";

/**
 * Plan de salle (Journal de raid) : les huit marqueurs de raid du jeu, dessinés en SVG dans l'ordre du jeu (1 étoile
 * jaune … 8 crâne blanc), et le fond du plan. Le fond est uni (couleur du panneau, le boss en pastille numérotée au
 * centre) tant que la carte de la salle n'existe pas : une tâche suivante y posera l'image (`GET /journal/maps`).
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
 * Fond du plan, carré : uni pour l'instant, le boss au centre. `children` : les marqueurs posés (coordonnées en
 * pourcentage du cadre, 0 à 1000 côté données).
 */
export function PlanBackground({ bossName, children }: { bossName: string; children?: ReactNode }) {
  return (
    <div className="bp-bg">
      <span className="bp-boss" title={bossName} aria-hidden>1</span>
      {children}
    </div>
  );
}
