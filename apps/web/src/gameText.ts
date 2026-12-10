import { classColor, classLabel, specLabel, type GameLang, type RaidEffect } from "@forever/game-data";
import { useSite } from "./site";
import { useLang } from "./i18n";

/**
 * Noms du jeu : ceux de Forever, en anglais (données du jeu) ; les détails des effets de raid suivent la langue du site.
 * Les clés stockées (classe, spé) restent en anglais.
 */
export function useGameText() {
  const game = useSite().game;
  const lang: GameLang = useLang();
  return {
    game, lang,
    cls: (cls: string) => (cls ? classLabel(game, cls, lang) : ""),
    spec: (cls: string, spec: string) => (spec ? specLabel(game, cls, spec, lang) : ""),
    /** Spé sinon classe (cartes de la compo, inscriptions). */
    specOrClass: (cls: string, spec: string | null | undefined) => (spec ? specLabel(game, cls, spec, lang) : classLabel(game, cls, lang)),
    color: (cls: string) => classColor(cls, game),
    effect: (e: RaidEffect) => e.name,
  };
}
