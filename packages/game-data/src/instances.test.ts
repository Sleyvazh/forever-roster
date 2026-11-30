import { describe, expect, it } from "vitest";
import { BIS_SOURCE_SEED } from "./bis-sources";
import { BIS_SOURCE_BY_NAME } from "./bis-sources-web";
import { instanceMapId } from "./instances";

/** Lieu d'une provenance (nom anglais des sources) → identifiant de carte que le jeu donne à l'entrée de l'instance. */
describe("instanceMapId", () => {
  it("connaît les donjons et raids de Classic", () => {
    expect(instanceMapId("Stratholme")).toBe(329);
    expect(instanceMapId("Upper Blackrock Spire")).toBe(229);
    expect(instanceMapId("Blackrock Spire")).toBe(229);
    expect(instanceMapId("Dire Maul West")).toBe(429);
    expect(instanceMapId("Molten Core")).toBe(409);
  });

  it("ne devine pas : une ville ou un lieu inconnu donne null", () => {
    expect(instanceMapId("Booty Bay")).toBeNull();
    expect(instanceMapId("Blackmaw Hold")).toBeNull();
    expect(instanceMapId("")).toBeNull();
  });

  it("chaque butin de donjon de Classic des provenances de départ a son identifiant", () => {
    const missing = [...Object.values(BIS_SOURCE_SEED), ...Object.values(BIS_SOURCE_BY_NAME)]
      .filter(s => s.kind === "drop" && s.where && !["Blackmaw Hold", "Shaper's Terrace", "Alcaz Prison", "The Drowned City"].includes(s.where) && instanceMapId(s.where) === null)
      .map(s => s.where);
    expect(missing).toEqual([]);
  });
});
