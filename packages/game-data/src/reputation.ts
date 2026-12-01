/**
 * Réputation envers la guilde (Forever, 01/12/2026, spec claude/reputation.md) : par joueur et par guilde, mains et
 * alts ensemble, calculée à la lecture sur ce qui est déjà en base (quêtes, commandes, raids, sorties) plus les
 * corrections des officiers. Paliers façon WoW, de Neutre à Exalté. Partagé par l'API (calcul) et le site (affichage).
 */
import { dayKeyOf } from "./outings";
import { GAME_TIMEZONE } from "./time";

/** Gains (choix de Flo, 01/12). */
export const REP_GAINS = { quest: 250, order: 250, questPaid: 100, raid: 150, outing: 50 } as const;
/** Sorties comptées par jour (heure de Paris). */
export const REP_OUTINGS_PER_DAY = 2;
/** Correction d'un officier : de −5 000 à +5 000, motif obligatoire. */
export const REP_ADJUST_MAX = 5000;
export const REP_REASON = { min: 3, max: 200 } as const;
export const REP_TITLE_MAX = 40;

export const REP_TIER_KEYS = ["neutral", "friendly", "honored", "revered", "exalted"] as const;
export type RepTier = (typeof REP_TIER_KEYS)[number];
export type RepTitledTier = Exclude<RepTier, "neutral">;
export const REP_TIERS: readonly { key: RepTier; min: number }[] = [
  { key: "neutral", min: 0 }, { key: "friendly", min: 1500 }, { key: "honored", min: 4500 }, { key: "revered", min: 10500 }, { key: "exalted", min: 21000 },
];
export const tierRank = (t: RepTier) => REP_TIER_KEYS.indexOf(t);

/** Titres par défaut ({guilde} = nom de la guilde) ; les officiers peuvent les renommer. */
export const DEFAULT_REP_TITLES: Record<RepTitledTier, string> = {
  friendly: "Ami de la guilde", honored: "Pilier de la guilde", revered: "l'Inébranlable", exalted: "Légende de {guilde}",
};
export type RepTitles = Partial<Record<RepTitledTier, string>>;

export type RepSource = "quest" | "order" | "questPaid" | "raid" | "outing" | "adjust";
/** Un gain : source, points, date, libellé (titre de la quête, du raid…) et référence (pour dédoublonner). */
export interface RepGain { source: RepSource; points: number; at: Date; label: string; ref: string }

export function tierOf(total: number): RepTier {
  let tier: RepTier = "neutral";
  for (const t of REP_TIERS) if (total >= t.min) tier = t.key;
  return tier;
}

/** Barre dans le palier : le palier affiché est le plus haut entre le total et celui déjà atteint (jamais rendu). */
export function progressOf(total: number, reached: RepTier = "neutral") {
  const own = tierOf(total);
  const tier = tierRank(reached) > tierRank(own) ? reached : own;
  const i = tierRank(tier);
  const floor = REP_TIERS[i]!.min;
  const next = REP_TIERS[i + 1]?.min ?? null;
  return { tier, floor, next, inTier: Math.max(0, total - floor), span: next == null ? 0 : next - floor };
}

export function repTitle(tier: RepTier, custom: RepTitles, guildName: string, defaults: Record<RepTitledTier, string> = DEFAULT_REP_TITLES): string | null {
  if (tier === "neutral") return null;
  return (custom[tier] || defaults[tier]).replaceAll("{guilde}", guildName);
}

/** Garde au plus `perDay` sorties par jour de Paris (les premières du jour) ; les autres gains passent tels quels. */
export function capOutings(gains: readonly RepGain[], perDay = REP_OUTINGS_PER_DAY, timeZone = GAME_TIMEZONE): RepGain[] {
  const seen = new Map<string, number>();
  const keep = new Set<RepGain>();
  for (const x of [...gains].filter(x => x.source === "outing").sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const day = dayKeyOf(x.at, timeZone);
    const n = seen.get(day) ?? 0;
    if (n < perDay) { keep.add(x); seen.set(day, n + 1); }
  }
  return gains.filter(x => x.source !== "outing" || keep.has(x));
}

/** Date où chaque palier pas encore atteint a été franchi (total cumulé dans l'ordre des dates). */
export function crossings(gains: readonly RepGain[], reached: readonly RepTier[]): { tier: RepTier; at: Date }[] {
  const out: { tier: RepTier; at: Date }[] = [];
  let total = 0;
  for (const x of [...gains].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    total += x.points;
    for (const t of REP_TIERS) {
      if (t.key === "neutral" || total < t.min || reached.includes(t.key) || out.some(o => o.tier === t.key)) continue;
      out.push({ tier: t.key, at: x.at });
    }
  }
  return out;
}

/** Choix du joueur : null = titre du plus haut palier, « none » = aucun, ou un palier déjà atteint (sinon le plus haut). */
export type RepTitleChoice = RepTier | "none" | null;
export function chosenTitle(choice: RepTitleChoice, tier: RepTier, custom: RepTitles, guildName: string, defaults?: Record<RepTitledTier, string>): string | null {
  if (choice === "none") return null;
  const pick = choice && choice !== "neutral" && tierRank(choice) <= tierRank(tier) ? choice : tier;
  return repTitle(pick, custom, guildName, defaults);
}

/* ----- Réponses de l'API ----- */

/** Membre dans Membres › Par joueur : palier et titre (pas le total : pas de classement). */
export interface RepMember { userId: string; tier: RepTier; title: string | null }
export interface ReputationResponse {
  members: RepMember[];
  /** Titres en vigueur ({guilde} remplacé) et ceux renommés par les officiers (bruts). */
  titles: Record<RepTitledTier, string>;
  custom: RepTitles;
}
export interface RepRecentGain { source: RepSource; points: number; at: string; label: string }
/** Fiche du joueur : total, palier et barre, titre, détail par source et derniers gains. */
export interface RepDetail {
  userId: string; total: number; tier: RepTier; floor: number; next: number | null; inTier: number; span: number;
  title: string | null; choice: RepTitleChoice;
  /** Paliers atteints qu'il peut choisir comme titre. */
  reached: RepTitledTier[];
  bySource: Partial<Record<RepSource, number>>;
  recent: RepRecentGain[];
}
export interface RepMilestoneView { userId: string; name: string; cls: string | null; tier: RepTier; title: string | null; at: string }
/** Carte de l'Accueil : ma réputation et les paliers de la guilde des 7 derniers jours. */
export interface RepRecentResponse { me: RepDetail | null; milestones: RepMilestoneView[] }
