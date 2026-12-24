import type { EffectRating, EffectRatings } from "@forever/game-data";

/** Réponse de /api/bis/:profile/effects : mes avis, et combien de membres de la guilde jugent chaque effet utile. */
export interface EffectOpinions { me: EffectRatings; guild: Record<number, { useful: number; total: number }> }

/**
 * Mes avis après un clic, sans attendre le serveur : le total de la guilde suit (je compte dedans). `rating` null : avis
 * retiré. `inGuild` : la fiche est dans une guilde.
 */
export function withRating(d: EffectOpinions, itemId: number, rating: EffectRating | null, inGuild: boolean): EffectOpinions {
  const before = d.me[itemId];
  const { [itemId]: _old, ...others } = d.me;
  const me = rating === null ? others : { ...others, [itemId]: rating };
  if (!inGuild) return { ...d, me };
  const g = d.guild[itemId] ?? { useful: 0, total: 0 };
  const total = g.total - (before === undefined ? 0 : 1) + (rating === null ? 0 : 1);
  const useful = g.useful - (before ? 1 : 0) + (rating ? 1 : 0);
  const { [itemId]: _g, ...rest } = d.guild;
  return { me, guild: total > 0 ? { ...rest, [itemId]: { useful, total } } : rest };
}
