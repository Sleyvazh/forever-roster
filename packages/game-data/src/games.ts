import { CLASSES, CLASS_NAMES, MAX_LEVEL, isValidSpec, type ClassName } from "./core";
import { RAID_EFFECTS, type RaidEffect } from "./raid";
import type { Game, GameLang, GameLangPref } from "./site";

/**
 * Données du jeu du site : WoW Forever (noms en anglais). Les fonctions gardent leur paramètre `game` (Roster, WoW
 * Retail, retiré le 08/12/2026) pour ne pas changer leurs appels ; il vaut toujours « forever ».
 */

export const classesOf = (_game: Game): string[] => CLASS_NAMES;
export const isClassOf = (game: Game, cls: string) => classesOf(game).includes(cls);
export const specsOf = (_game: Game, cls: string): string[] => [...(CLASSES[cls as ClassName]?.specs ?? [])];
export const isValidSpecFor = (_game: Game, cls: string, spec: string) => isValidSpec(cls, spec);
export const maxLevelOf = (_game: Game) => MAX_LEVEL;
export const effectsOf = (_game: Game): RaidEffect[] => RAID_EFFECTS;

/** Couleur de classe. */
export const classColor = (cls: string, _game?: Game): string | undefined => CLASSES[cls as ClassName]?.color;
/** Nom de classe et de spé affichés : tels quels (données du jeu en anglais). */
export const classLabel = (_game: Game, cls: string, _lang: GameLang): string => cls;
export const specLabel = (_game: Game, _cls: string, spec: string, _lang: GameLang): string => spec;
/** Langue : le choix de la personne, sinon celle du navigateur (français ou anglais). */
export function resolveGameLang(pref: GameLangPref | null | undefined, browserLang?: string | null): GameLang {
  if (pref === "fr" || pref === "en") return pref;
  return (browserLang ?? "fr").toLowerCase().startsWith("fr") ? "fr" : "en";
}
