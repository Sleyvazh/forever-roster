import { describe, expect, it } from "vitest";
import { capOutings, chosenTitle, crossings, DEFAULT_REP_TITLES, progressOf, REP_GAINS, REP_TIERS, repTitle, tierOf, type RepGain } from "./reputation";

const g = (source: RepGain["source"], points: number, at: string): RepGain => ({ source, points, at: new Date(at), label: source, ref: at });

describe("barème de réputation", () => {
  it("garde les gains choisis par Flo", () => {
    expect(REP_GAINS).toEqual({ quest: 250, order: 250, questPaid: 100, raid: 150, outing: 50 });
    expect(REP_TIERS.map(t => [t.key, t.min])).toEqual([["neutral", 0], ["friendly", 1500], ["honored", 4500], ["revered", 10500], ["exalted", 21000]]);
  });

  it("tierOf : le palier du total", () => {
    expect(tierOf(0)).toBe("neutral");
    expect(tierOf(-200)).toBe("neutral");
    expect(tierOf(1499)).toBe("neutral");
    expect(tierOf(1500)).toBe("friendly");
    expect(tierOf(10499)).toBe("honored");
    expect(tierOf(25000)).toBe("exalted");
  });

  it("progressOf : barre dans le palier, palier gardé si le total recule", () => {
    expect(progressOf(6230)).toEqual({ tier: "honored", floor: 4500, next: 10500, inTier: 1730, span: 6000 });
    expect(progressOf(30000)).toEqual({ tier: "exalted", floor: 21000, next: null, inTier: 9000, span: 0 });
    // Correction négative sous le seuil d'Honoré déjà atteint : Honoré reste, barre à 0
    expect(progressOf(4000, "honored")).toEqual({ tier: "honored", floor: 4500, next: 10500, inTier: 0, span: 6000 });
    // Le palier atteint plus bas que le total ne compte pas
    expect(progressOf(5000, "friendly").tier).toBe("honored");
  });

  it("repTitle : titre perso, sinon par défaut, avec le nom de la guilde", () => {
    expect(repTitle("neutral", {}, "Pasta e Basta")).toBeNull();
    expect(repTitle("honored", {}, "Pasta e Basta")).toBe(DEFAULT_REP_TITLES.honored);
    expect(repTitle("exalted", {}, "Pasta e Basta")).toBe("Légende de Pasta e Basta");
    expect(repTitle("exalted", { exalted: "Gloire de {guilde}" }, "PeB")).toBe("Gloire de PeB");
    expect(repTitle("friendly", { friendly: "Copain" }, "PeB")).toBe("Copain");
  });

  it("capOutings : deux sorties par jour de Paris au plus, le reste passe", () => {
    const gains = [
      g("outing", 50, "2026-11-20T10:00:00Z"), g("outing", 50, "2026-11-20T15:00:00Z"), g("outing", 50, "2026-11-20T20:00:00Z"),
      // 23:30 UTC le 20 = 00:30 le 21 à Paris : autre jour
      g("outing", 50, "2026-11-20T23:30:00Z"),
      g("raid", 150, "2026-11-20T21:00:00Z"),
    ];
    const kept = capOutings(gains);
    expect(kept.filter(x => x.source === "outing").map(x => x.at.toISOString())).toEqual(["2026-11-20T10:00:00.000Z", "2026-11-20T15:00:00.000Z", "2026-11-20T23:30:00.000Z"]);
    expect(kept.some(x => x.source === "raid")).toBe(true);
  });

  it("crossings : date du passage de chaque palier pas encore atteint", () => {
    const gains = [g("quest", 1000, "2026-11-01T10:00:00Z"), g("quest", 600, "2026-11-02T10:00:00Z"), g("adjust", -300, "2026-11-03T10:00:00Z"), g("raid", 3500, "2026-11-04T10:00:00Z")];
    expect(crossings(gains, [])).toEqual([{ tier: "friendly", at: new Date("2026-11-02T10:00:00Z") }, { tier: "honored", at: new Date("2026-11-04T10:00:00Z") }]);
    expect(crossings(gains, ["friendly"])).toEqual([{ tier: "honored", at: new Date("2026-11-04T10:00:00Z") }]);
    // L'ordre d'entrée ne compte pas
    expect(crossings([...gains].reverse(), ["friendly", "honored"])).toEqual([]);
  });

  it("chosenTitle : le plus haut par défaut, aucun, ou un palier déjà atteint", () => {
    expect(chosenTitle(null, "revered", {}, "PeB")).toBe("l'Inébranlable");
    expect(chosenTitle("none", "revered", {}, "PeB")).toBeNull();
    expect(chosenTitle("friendly", "revered", {}, "PeB")).toBe("Ami de la guilde");
    // Un palier pas (ou plus) atteint : retour au plus haut
    expect(chosenTitle("exalted", "revered", {}, "PeB")).toBe("l'Inébranlable");
    expect(chosenTitle(null, "neutral", {}, "PeB")).toBeNull();
  });
});
