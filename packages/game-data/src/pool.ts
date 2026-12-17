import type { BetSide } from "./bets";

/**
 * Paris en or de la Taverne (17/12/2026, conception 2026-12-17-paris-or-design.md) : pot commun. Les gagnants se
 * partagent toutes les mises au prorata de la leur ; la caisse ne perd jamais rien. Tout en pièces de cuivre (entiers) ;
 * un gain est arrondi au cuivre inférieur, et les quelques pièces de reste restent dans la caisse (« arrondi gardé »).
 */

export const GOLD = {
  copperPerGold: 10_000,
  /** Plafonds par défaut : 100 po de mise par joueur et par pari, 500 po de solde par joueur. */
  defaultMaxStake: 1_000_000,
  defaultMaxBalance: 5_000_000,
  /** Plafonds réglables par le caissier : de 1 à 10 000 po. */
  settingMin: 10_000,
  settingMax: 100_000_000,
  /** Montants du ticket Discord, en po. */
  presetsGold: [10, 25, 50, 100],
} as const;

export interface PoolStake { userId: string; side: BetSide; amount: number }
export interface PoolTotals { yes: number; no: number; pot: number }

export function poolTotals(stakes: readonly (Pick<PoolStake, "side" | "amount"> & { userId?: string })[]): PoolTotals {
  let yes = 0, no = 0;
  for (const s of stakes) if (s.side === "yes") yes += s.amount; else no += s.amount;
  return { yes, no, pot: yes + no };
}

/** Ce que rapporte une mise de 1 si ce côté gagne (pot / mises de ce côté) ; côté vide : null. */
export function poolOdds(t: PoolTotals): { yes: number | null; no: number | null } {
  return { yes: t.yes > 0 ? t.pot / t.yes : null, no: t.no > 0 ? t.pot / t.no : null };
}

/** floor(a × b / c) exact, quels que soient les montants. */
const mulDiv = (a: number, b: number, c: number) => Number(BigInt(a) * BigInt(b) / BigInt(c));

/** Gain (mise comprise) si ce côté gagnait avec cette mise en plus, et la cote de ce côté après elle. */
export function poolEstimate(stakes: readonly PoolStake[], side: BetSide, amount: number): { gain: number; oddsAfter: number } {
  const t = poolTotals(stakes);
  const sideAfter = t[side] + amount, potAfter = t.pot + amount;
  return { gain: mulDiv(amount, potAfter, sideAfter), oddsAfter: potAfter / sideAfter };
}

/**
 * Le pari est tranché : ce que reçoit chaque joueur (mise comprise). Personne du côté gagnant : chacun récupère toutes
 * ses mises (`refunded`). `kept` : les pièces d'arrondi qui restent dans la caisse.
 */
export function poolPayouts(stakes: readonly PoolStake[], outcome: BetSide): { payouts: Map<string, number>; kept: number; refunded: boolean } {
  const t = poolTotals(stakes);
  const payouts = new Map<string, number>();
  if (t[outcome] === 0) {
    for (const s of stakes) payouts.set(s.userId, (payouts.get(s.userId) ?? 0) + s.amount);
    return { payouts, kept: 0, refunded: true };
  }
  const won = new Map<string, number>();
  for (const s of stakes) if (s.side === outcome) won.set(s.userId, (won.get(s.userId) ?? 0) + s.amount);
  let paid = 0;
  for (const [u, a] of won) { const g = mulDiv(a, t.pot, t[outcome]); payouts.set(u, g); paid += g; }
  return { payouts, kept: t.pot - paid, refunded: false };
}
