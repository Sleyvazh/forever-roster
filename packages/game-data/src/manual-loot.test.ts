import { describe, expect, it } from "vitest";
import { lootCategory, lootSkipReason } from "./loot";
import { closestName, howToLoot, LOOT_HOWS, parseLootLines } from "./manual-loot";

describe("butin saisi à la main : façon de donner", () => {
  it("mêmes règles de compte que l'addon", () => {
    const at = (h: (typeof LOOT_HOWS)[number]) => [lootSkipReason(howToLoot(h)), lootCategory(howToLoot(h))];
    expect(at("bis")).toEqual([null, "bis"]);
    expect(at("upgrade")).toEqual([null, "upgrade"]);
    expect(at("ms")).toEqual([null, "ms"]);
    expect(at("sr")).toEqual([null, null]);
    expect(at("none")).toEqual([null, null]);
    expect(at("os")[0]).toBe("jet OS");
    expect(at("off")[0]).toBe("Off-Spec");
    expect(at("transmo")[0]).toBe("Transmo");
    expect(howToLoot("none")).toEqual({});
  });
});

describe("liste de butin collée", () => {
  const one = (s: string) => parseLootLines(s)[0];
  it("perso - objet - façon", () => {
    expect(one("Greta - Onslaught Girdle - BiS")).toEqual({ line: "Greta - Onslaught Girdle - BiS", a: "Greta", b: "Onslaught Girdle", itemId: null, how: "bis", rest: "" });
    expect(one("Greta: Onslaught Girdle - BiS")).toMatchObject({ a: "Greta", b: "Onslaught Girdle", how: "bis" });
    expect(one("Vex - Band of Accuria - Off-Spec 45")).toMatchObject({ how: "off" });
    expect(one("Vex - Band of Accuria - OS roll")).toMatchObject({ how: "os" });
    expect(one("Vex\tBand of Accuria\tMS 87")).toMatchObject({ a: "Vex", b: "Band of Accuria", how: "ms" });
    expect(one("Vex → Band of Accuria (OS)")).toMatchObject({ a: "Vex", b: "Band of Accuria", how: "os" });
    expect(one("- Pikou : Cloak of the Shrouded Mists")).toMatchObject({ a: "Pikou", b: "Cloak of the Shrouded Mists", how: "none" });
  });
  it("noms d'objet avec virgule, tiret, deux-points", () => {
    expect(one("Greta - Thunderfury, Blessed Blade of the Windseeker")).toMatchObject({ a: "Greta", b: "Thunderfury, Blessed Blade of the Windseeker" });
    expect(one("Greta - Plans: Dark Iron Reaver")).toMatchObject({ a: "Greta", b: "Plans: Dark Iron Reaver" });
    expect(one("Greta: Pattern: Core Felcloth Robe")).toMatchObject({ a: "Greta", b: "Pattern: Core Felcloth Robe" });
    expect(one("Greta - Zin'rokh, Destroyer-of Worlds - SR")).toMatchObject({ b: "Zin'rokh, Destroyer-of Worlds", how: "sr" });
  });
  it("lien Wowhead ou lien du jeu", () => {
    expect(one("Greta - https://www.wowhead.com/forever/item=19137/onslaught-girdle - Upgrade")).toMatchObject({ a: "Greta", itemId: 19137, how: "upgrade" });
    expect(one("Greta |cffa335ee|Hitem:19137::::::::60:::::|h[Onslaught Girdle]|h|r")).toMatchObject({ a: "Greta", itemId: 19137, how: "none" });
    expect(one("https://www.wowhead.com/forever/item=19137 - Greta")).toMatchObject({ b: "Greta", itemId: 19137 });
  });
  it("texte en trop après un lien : signalé, jamais ignoré", () => {
    const l = "https://www.wowhead.com/forever/item=19137/onslaught-girdle";
    expect(one(`Greta - ${l} - Off-Spec 45`)).toMatchObject({ a: "Greta", itemId: 19137, how: "off", rest: "" });
    expect(one(`Greta - ${l} - désenchanté`)).toMatchObject({ a: "Greta", itemId: 19137, how: "none", rest: "désenchanté" });
    expect(one(`Greta - ${l}, https://www.wowhead.com/forever/item=19138`)!.rest).toContain("19138");
  });
  it("lignes vides sautées, ligne sans séparateur gardée comme incomprise", () => {
    expect(parseLootLines("\n  \nGreta - A\r\nn'importe quoi\n")).toHaveLength(2);
    expect(one("n'importe quoi")).toMatchObject({ a: "n'importe quoi", b: "", itemId: null });
  });
  it("200 lignes au plus", () => { expect(parseLootLines("A - B\n".repeat(300))).toHaveLength(200); });
});

describe("nom le plus proche", () => {
  const names = ["Cloak of the Shrouded Mists", "Band of Accuria", "Band of Sulfuras"];
  it("casse, ponctuation, petite faute, début du nom", () => {
    expect(closestName("cloak of the shrouded mist", names)).toEqual({ index: 0, exact: false });
    expect(closestName("BAND OF ACCURIA", names)).toEqual({ index: 1, exact: true });
    expect(closestName("Band of Sulf", names)).toEqual({ index: 2, exact: false });
  });
  it("ambigu ou trop loin : rien", () => {
    expect(closestName("Band of", names)).toBeNull();
    expect(closestName("Choker", names)).toBeNull();
    expect(closestName("", names)).toBeNull();
  });
});
