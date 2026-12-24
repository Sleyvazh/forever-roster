import { describe, expect, it } from "vitest";
import { withRating } from "./effectRatings";

const start = { me: {}, guild: { 7: { useful: 2, total: 3 } } };

describe("avis sur un effet, affiché avant la réponse du serveur", () => {
  it("premier avis, changement puis retrait : le total de la guilde suit", () => {
    const one = withRating(start, 7, 1, true);
    expect(one).toEqual({ me: { 7: 1 }, guild: { 7: { useful: 3, total: 4 } } });
    const ignore = withRating(one, 7, 0, true);
    expect(ignore).toEqual({ me: { 7: 0 }, guild: { 7: { useful: 2, total: 4 } } });
    expect(withRating(ignore, 7, null, true)).toEqual(start);
  });
  it("premier avis de la guilde, et perso sans guilde", () => {
    expect(withRating({ me: {}, guild: {} }, 9, 2, true)).toEqual({ me: { 9: 2 }, guild: { 9: { useful: 1, total: 1 } } });
    expect(withRating({ me: { 9: 2 }, guild: { 9: { useful: 1, total: 1 } } }, 9, null, true)).toEqual({ me: {}, guild: {} });
    expect(withRating({ me: {}, guild: {} }, 9, 2, false)).toEqual({ me: { 9: 2 }, guild: {} });
  });
});
