/**
 * Paris de la Taverne (16/12/2026, premier essai) : prix des parts OUI / NON par un teneur de marché automatique (LMSR).
 * Une part gagnante vaut 1 jeton. Le site joue la contrepartie : le prix monte à chaque achat d'un côté, la revente se fait
 * au prix du moment, et la Taverne perd au plus b·ln 2 jetons par pari (cote de départ 50 %). Parts et jetons entiers :
 * un achat coûte le coût exact arrondi au-dessus, une revente rapporte le montant exact arrondi au-dessous.
 * Tout le calcul est ici, pour pouvoir le remplacer (pot commun) sans toucher au reste.
 */

/** Profondeur du marché : plus b est grand, moins un achat fait bouger le prix. */
export const BET_B = 100;
export const BET_LIMITS = { questionMin: 3, questionMax: 140, startMin: 5, startMax: 95, maxDays: 30, maxOpen: 20, maxProposals: 5 } as const;

export type BetSide = "yes" | "no";
/** Parts nettes vendues de chaque côté et cote de départ de OUI (en %). */
export interface BetBook { yes: number; no: number; startPct: number }

const EPS = 1e-9;
/** Décalage de OUI qui place la cote de départ. */
const offset = (startPct: number) => { const p = startPct / 100; return BET_B * Math.log(p / (1 - p)); };

/** Coût total du marché C(y, n) = b·ln(e^(y/b) + e^(n/b)), calculé sans dépassement. */
function marketCost(y: number, n: number) {
  const a = y / BET_B, c = n / BET_B, m = Math.max(a, c);
  return BET_B * (m + Math.log(Math.exp(a - m) + Math.exp(c - m)));
}
const qs = (b: BetBook) => [b.yes + offset(b.startPct), b.no] as const;

/** Prix d'une part OUI (entre 0 et 1) ; celui de NON est 1 − ce prix. */
export function betPrice(book: BetBook): number {
  const [y, n] = qs(book);
  return 1 / (1 + Math.exp((n - y) / BET_B));
}

/** Coût exact (non arrondi) de `shares` parts d'un côté : positif pour un achat, négatif pour une revente (shares < 0). */
export function betCost(book: BetBook, side: BetSide, shares: number): number {
  const [y, n] = qs(book);
  return side === "yes" ? marketCost(y + shares, n) - marketCost(y, n) : marketCost(y, n + shares) - marketCost(y, n);
}

const ceilCost = (book: BetBook, side: BetSide, shares: number) => Math.ceil(betCost(book, side, shares) - EPS);

/** Le plus grand nombre entier de parts dont le coût arrondi tient dans `budget` jetons ; null si pas même une part. */
export function betBuy(book: BetBook, side: BetSide, budget: number): { shares: number; cost: number } | null {
  if (!(budget >= 1) || ceilCost(book, side, 1) > budget) return null;
  // Une part coûte moins d'un jeton : jamais plus de budget / prix plancher ; on double puis on cherche par dichotomie
  let lo = 1, hi = 2;
  while (ceilCost(book, side, hi) <= budget) { lo = hi; hi *= 2; }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (ceilCost(book, side, mid) <= budget) lo = mid; else hi = mid;
  }
  return { shares: lo, cost: ceilCost(book, side, lo) };
}

/** Jetons reçus en revendant `shares` parts d'un côté (arrondi au-dessous, jamais négatif). */
export function betSell(book: BetBook, side: BetSide, shares: number): number {
  return Math.max(0, Math.floor(-betCost(book, side, -shares) + EPS));
}
