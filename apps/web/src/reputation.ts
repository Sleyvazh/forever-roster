import { DEFAULT_REP_TITLES, type RepSource, type RepTier, type RepTitledTier } from "@forever/game-data";
import { N, t } from "./i18n";

/** Réputation envers la guilde (01/12/2026) : noms et couleurs des paliers, comme en jeu. */
export const REP_TIER_LABEL: Record<RepTier, string> = {
  neutral: N("Neutre"), friendly: N("Amical"), honored: N("Honoré"), revered: N("Révéré"), exalted: N("Exalté"),
};
export const repTierLabel = (tier: RepTier) => t(REP_TIER_LABEL[tier]);
/** Couleurs de la barre de réputation du jeu (Neutre jaune, Amical à Exalté en verts puis turquoise). */
export const REP_TIER_COLOR: Record<RepTier, string> = {
  neutral: "#e6c84f", friendly: "#6fc35a", honored: "#3fae5a", revered: "#2d9e7a", exalted: "#2fc5c0",
};
export const REP_SOURCE_LABEL: Record<RepSource, string> = {
  quest: N("Quêtes faites"), order: N("Commandes réalisées"), questPaid: N("Quêtes données et payées"), raid: N("Raids"), outing: N("Sorties"), adjust: N("Corrections des officiers"),
};
/** Titres par défaut, traduits (les titres renommés par les officiers restent tels quels). */
export const defaultRepTitles = (): Record<RepTitledTier, string> => ({
  friendly: t(DEFAULT_REP_TITLES.friendly), honored: t(DEFAULT_REP_TITLES.honored), revered: t(DEFAULT_REP_TITLES.revered), exalted: t(DEFAULT_REP_TITLES.exalted),
});
