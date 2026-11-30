import { describe, expect, it } from "vitest";
import { parseReportCode, summarizeReport, type WclNormalized } from "./wcl";

const CODE = "aBcD1234eFgH5678";

describe("parseReportCode", () => {
  it("lit le code d'un lien de Warcraft Logs, quel que soit le sous-domaine", () => {
    expect(parseReportCode(`https://forever.warcraftlogs.com/reports/${CODE}`)).toBe(CODE);
    expect(parseReportCode(`https://fr.warcraftlogs.com/reports/${CODE}#fight=3&type=damage-done`)).toBe(CODE);
    expect(parseReportCode(`https://www.warcraftlogs.com/reports/${CODE}?translate=true`)).toBe(CODE);
    expect(parseReportCode(`  ${CODE}  `)).toBe(CODE);
  });
  it("refuse un autre site, un code mal formé, rien", () => {
    expect(parseReportCode(`https://evil.example.com/reports/${CODE}`)).toBeNull();
    expect(parseReportCode(`https://warcraftlogs.com.evil.com/reports/${CODE}`)).toBeNull();
    expect(parseReportCode(CODE.slice(1))).toBeNull();
    expect(parseReportCode(`${CODE}!`)).toBeNull();
    expect(parseReportCode("")).toBeNull();
  });
});

/**
 * Soirée d'exemple : 2 boss. Lucifron tombe au 2e essai (combats 1 et 2), Magmadar au 1er (combat 3).
 * Acteurs : 1 tank (Gorrak), 2 soigneur (Brindille), 3-5 DPS ; Tardif (6) n'arrive qu'à Magmadar.
 */
function sample(over: Partial<WclNormalized> = {}): WclNormalized {
  return {
    title: "MC jeudi", startTime: 1_000_000, endTime: 1_000_000 + 3 * 3_600_000, zone: "Molten Core",
    fights: [
      { id: 1, name: "Lucifron", kill: false, startTime: 1_100_000, endTime: 1_160_000, players: [1, 2, 3, 4, 5] },
      { id: 2, name: "Lucifron", kill: true, startTime: 1_300_000, endTime: 1_400_000, players: [1, 2, 3, 4, 5] },
      { id: 3, name: "Magmadar", kill: true, startTime: 2_000_000, endTime: 2_100_000, players: [1, 2, 3, 4, 5, 6] },
    ],
    actors: [
      { id: 1, name: "Gorrak", cls: "Warrior" }, { id: 2, name: "Brindille", cls: "Druid" }, { id: 3, name: "Thalwen", cls: "Rogue" },
      { id: 4, name: "Yara", cls: "Mage" }, { id: 5, name: "Pahpool", cls: "Shaman" }, { id: 6, name: "Tardif", cls: "Warlock" },
    ],
    roles: { 1: "tank", 2: "healer", 3: "dps", 4: "dps", 5: "dps", 6: "dps" },
    // Temps de boss : 60 + 100 + 100 = 260 s pour les présents partout ; 100 s pour Tardif
    damageDone: { 1: 900_000, 2: 10_000, 3: 260_000, 4: 312_000, 5: 130_000, 6: 200_000 },
    healing: { 2: 500_000, 5: 20_000 },
    damageTaken: { 1: 800_000, 3: 900_000 },
    interrupts: { 3: 4, 4: 1 },
    dispelsFriendly: { 2: 7 },
    dispelsEnemy: {},
    deaths: [{ id: 5, fight: 1 }, { id: 4, fight: 1 }],
    ...over,
  };
}

describe("summarizeReport", () => {
  it("compte les boss, les essais, la durée et les morts sans nom", () => {
    const s = summarizeReport(sample());
    expect(s.bosses).toEqual([{ name: "Lucifron", kill: true, tries: 2 }, { name: "Magmadar", kill: true, tries: 1 }]);
    expect(s.kills).toBe(2);
    expect(s.wipes).toBe(1);
    expect(s.durationMs).toBe(2_100_000 - 1_100_000);
    expect(s.deaths).toBe(2);
    expect(s.zone).toBe("Molten Core");
  });

  it("un boss jamais tombé reste dans la liste, non tué", () => {
    const s = summarizeReport(sample({ fights: [...sample().fights, { id: 4, name: "Gehennas", kill: false, startTime: 2_200_000, endTime: 2_250_000, players: [1, 2, 3, 4, 5] }] }));
    expect(s.bosses.at(-1)).toEqual({ name: "Gehennas", kill: false, tries: 1 });
    expect(s.kills).toBe(2);
    expect(s.wipes).toBe(2);
  });

  it("podium : DPS sur le temps de présence, DPS seulement", () => {
    const s = summarizeReport(sample());
    // Tardif : 200 000 / 100 s = 2 000 ; Yara 312 000 / 260 s = 1 200 ; Thalwen 1 000 ; Pahpool 500 ; Gorrak (tank) exclu
    expect(s.podium.map(p => [p.name, Math.round(p.dps)])).toEqual([["Tardif", 2000], ["Yara", 1200], ["Thalwen", 1000]]);
    expect(s.podium.some(p => p.name === "Gorrak" || p.name === "Brindille")).toBe(false);
  });

  it("ex æquo au DPS : le plus de dégâts passe devant", () => {
    // Thalwen : 260 000 en 260 s ; Tardif : 100 000 en 100 s ; tous deux à 1 000 DPS
    const s = summarizeReport(sample({ damageDone: { 3: 260_000, 4: 0, 5: 0, 6: 100_000 } }));
    expect(s.podium.map(p => p.name)).toEqual(["Thalwen", "Tardif"]);
  });

  it("prix : un gagnant chacun, absent à zéro", () => {
    const s = summarizeReport(sample());
    const prize = (k: string) => s.prizes.find(p => p.key === k);
    expect(prize("guardian")).toMatchObject({ names: [{ name: "Brindille", cls: "Druid" }], value: 500_000 });
    // Rempart : parmi les tanks seulement (Thalwen a encaissé plus mais n'est pas tank)
    expect(prize("bulwark")).toMatchObject({ names: [{ name: "Gorrak" }], value: 800_000 });
    expect(prize("silence")).toMatchObject({ names: [{ name: "Thalwen" }], value: 4 });
    expect(prize("antidote")).toMatchObject({ names: [{ name: "Brindille" }], value: 7 });
    expect(prize("purge")).toBeUndefined();
  });

  it("Toujours debout : présents au premier et au dernier boss, sans mourir", () => {
    const s = summarizeReport(sample());
    const standing = s.prizes.find(p => p.key === "standing");
    // Yara et Pahpool sont morts ; Tardif n'était pas au premier boss
    expect(standing?.names.map(n => n.name)).toEqual(["Brindille", "Gorrak", "Thalwen"]);
    expect(standing?.value).toBe(3);
    const all = summarizeReport(sample({ deaths: [1, 2, 3, 4, 5].map(id => ({ id, fight: 3 })) }));
    expect(all.prizes.find(p => p.key === "standing")).toBeUndefined();
  });

  it("garde les chiffres de chaque joueur (pour les hauts faits)", () => {
    const s = summarizeReport(sample());
    expect(s.players.find(p => p.name === "Yara")).toMatchObject({ cls: "Mage", role: "dps", damage: 312_000, deaths: 1, fights: 3, interrupts: 1 });
    expect(s.players.find(p => p.name === "Tardif")?.fights).toBe(1);
  });

  it("aucun combat de boss : erreur no-boss", () => {
    expect(() => summarizeReport(sample({ fights: [] }))).toThrow("no-boss");
  });
});
