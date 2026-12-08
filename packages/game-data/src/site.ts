/**
 * Le site (06/10, deux adresses jusqu'au 08/12/2026) : Forever Roster, pour WoW Forever. Roster (WoW Retail), la seconde
 * adresse, est retirée avec l'allègement du 08/12/2026 ; les colonnes `game` des groupes et des persos restent, toujours
 * « forever ».
 */
export const GAMES = ["forever"] as const;
export type Game = (typeof GAMES)[number];
export const isGame = (v: unknown): v is Game => v === "forever";

export interface SiteInfo {
  game: Game;
  name: string;
  /** Pied des e-mails, après le nom. */
  tagline: string;
  /** Le site est ouvert. */
  open: boolean;
}
export const SITE_INFO: Record<Game, SiteInfo> = {
  forever: { game: "forever", name: "Forever Roster", tagline: "gestion de personnages et de raids pour WoW Forever", open: true },
};

/** Langue du site et des e-mails (et choix gardé dans le compte : auto = celle du navigateur). */
export type GameLang = "fr" | "en";
export const GAME_LANGS = ["auto", "fr", "en"] as const;
export type GameLangPref = (typeof GAME_LANGS)[number];
