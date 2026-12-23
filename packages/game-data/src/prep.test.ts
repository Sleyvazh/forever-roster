import { describe, expect, it } from "vitest";
import { groupAddonExport } from "./addon";
import { parseCharacterExport } from "./charexport";
import { catalogPlace, concerns, dpsType, instanceKeys, instanceOf, knownBosses, raidInstanceName, sheetHasContent, stampSheetVersions, type BossSheet } from "./prep";
import { parseRaidLogs } from "./raidlog";
import { sealText } from "./seal";

const RAID = "4a1e43ea-54e8-4b49-888f-5e19b5754f61";

describe("préparation du raid (lot G)", () => {
  it("reconnaît l'instance dans le nom du raid, en anglais, en français ou en abrégé", () => {
    expect(instanceOf("Molten Core")).toBe("mc");
    expect(instanceOf("MC semaine 3")).toBe("mc");
    expect(instanceOf("Cœur du Magma")).toBe("mc");
    expect(instanceOf("Repaire de l'Aile noire")).toBe("bwl");
    expect(instanceOf("AQ40 reroll")).toBe("aq40");
    expect(instanceOf("Raid à 10 · nouveau")).toBeNull();
    expect(knownBosses("mc").at(-1)).toMatchObject({ name: "Ragnaros", encounterId: 672, npcIds: [11502], rows: [] });
    expect(knownBosses(null)).toEqual([]);
  });

  it("type de DPS et lignes de consommables concernées", () => {
    expect(dpsType("Hunter", "Marksmanship")).toBe("ranged");
    expect(dpsType("Priest", "Shadow")).toBe("caster");
    expect(dpsType("Druid", "Feral Cat")).toBe("melee");
    expect(dpsType("Druid", "Feral Bear")).toBeNull();
    const rogue = { role: "DPS" as const, cls: "Rogue", spec: "Combat" }, tank = { role: "Tank" as const, cls: "Warrior", spec: "Protection" };
    expect(concerns({ for: "all" }, tank)).toBe(true);
    expect(concerns({ for: "melee" }, rogue)).toBe(true);
    expect(concerns({ for: "caster" }, rogue)).toBe(false);
    expect(concerns({ for: "tank" }, tank)).toBe(true);
    expect(concerns({ for: "heal" }, tank)).toBe(false);
  });

  it("FRG : consommables, fiches de boss et conseil, hors du compte de END", () => {
    const text = groupAddonExport({ id: "g", name: "Les Veilleurs" }, 1, [{
      id: RAID, name: "Molten Core", at: 2, status: null, character: null, lootMode: "council",
      consumables: [{ itemId: 13457, name: "Greater Fire Protection Potion", n: 5, for: "all" }],
      bosses: [{ name: "Ragnaros", encounterId: 672, npcIds: [11502], rows: [{ label: "Tank principal", names: ["Grumdal Coulé"], text: "" }, { label: "Fils; de la flamme", names: [], text: "Groupes 3 et 4" }] }],
      council: ["Thalwen", "Brunehilde"],
    }], []);
    const lines = text.split("\n");
    expect(lines).toContain(`C;${RAID};13457;5;all;Greater Fire Protection Potion`);
    expect(lines).toContain(`F;${RAID};1;672;11502;Ragnaros`);
    expect(lines).toContain(`T;${RAID};1;Tank principal;Grumdal;`);
    expect(lines).toContain(`T;${RAID};1;Fils  de la flamme;;Groupes 3 et 4`);
    expect(lines).toContain(`L;${RAID};Brunehilde,Thalwen`);
    expect(lines.at(-1)).toBe("END;1");
  });

  it("FRC : consommables comptés ; FRB : appel aux consommables", () => {
    const c = parseCharacterExport(sealText("FRC;2;Greta;Forever EU;DRUID;Tauren;60;Horde;1;1.0.0\nK;13457:6,13446:0,abc\nEND;1"));
    expect(c.ok && c.data.consumables).toEqual({ 13457: 6, 13446: 0 });
    const log = parseRaidLogs(sealText(`FRB;2;${RAID};1000;2000;Thalwen;Molten Core;Molten Core\nA;Thalwen;1000;2000;10\nQ;1500;Thalwen\nK;Thalwen;13457:5\nK;Tavish;-\nEND;1`));
    expect(log.errors).toEqual([]);
    expect(log.data[0]!.consumableCall).toEqual({ at: 1500, by: "Thalwen", counts: [{ name: "Thalwen", items: { 13457: 5 } }, { name: "Tavish", items: null }] });
  });
});

describe("nouveaux raids de Forever (butin des raids)", () => {
  it("reconnaît Hyjal Summit et Barrow Deeps dans le nom du raid", () => {
    expect(instanceOf("Hyjal jeudi")).toBe("hyjal");
    expect(instanceOf("HS 20")).toBe("hyjal");
    expect(instanceOf("Mount Hyjal")).toBe("hyjal");
    expect(instanceOf("Barrow 10")).toBe("bd");
  });
  it("propose leurs boss dans l'ordre des hauts faits (le boss caché en dernier), sans rencontre inventée", () => {
    expect(knownBosses("bd").map(b => b.name)).toEqual(["Chillhowl", "Elder Tangleclaw", "Khalith the Dreadspinner", "Well of Sorrow", "Amethrax", "Del'lynar Songwood", "Ravus and Darlissa", "Sonya Darkhallow", "Umbrinoth"]);
    expect(knownBosses("hyjal")).toHaveLength(13);
    expect(knownBosses("hyjal")[0]!.name).toBe("Bandalar");
    expect(knownBosses("hyjal").at(-1)!.name).toBe("The Wild King");
    // Identifiants inconnus : vides (la Préparation refuse 0), l'addon compare le nom et apprend le PNJ
    expect(knownBosses("bd")[0]).toMatchObject({ encounterId: null, npcIds: [] });
  });
  it("donne le nom du raid à partir d'une clé de catalogue ou d'un alias", () => {
    expect(raidInstanceName("mount hyjal")).toBe("Hyjal Summit");
    expect(raidInstanceName("hyjal summit")).toBe("Hyjal Summit");
    expect(raidInstanceName("barrow deeps")).toBe("Barrow Deeps");
    expect(raidInstanceName("onyxia s lair")).toBe("Onyxia's Lair");
    expect(raidInstanceName("some new raid")).toBe("Some New Raid");
    // Bilan sans instance : le catalogue garde le nom du raid
    expect(raidInstanceName("hyjal jeudi")).toBe("Hyjal Summit");
  });
  it("lieu d'une ligne du catalogue : raid connu seulement, boss connu seulement (texte libre jamais affiché)", () => {
    expect(catalogPlace("hyjal summit", "Ancient of Decay")).toEqual({ where: "Hyjal Summit", npc: "Ancient of Decay" });
    expect(catalogPlace("hyjal jeudi", "ancient of decay")).toEqual({ where: "Hyjal Summit", npc: "Ancient of Decay" });
    expect(catalogPlace("hyjal summit", "Ask Bob on Discord")).toEqual({ where: "Hyjal Summit" });
    expect(catalogPlace("hyjal summit", "")).toEqual({ where: "Hyjal Summit" });
    expect(catalogPlace("ma ferme du dimanche", "Ragnaros")).toBeNull();
  });
  it("clés du catalogue pour un nom de raid : le nom tapé, et l'instance reconnue avec ses alias", () => {
    expect(instanceKeys("Hyjal jeudi")).toEqual(expect.arrayContaining(["hyjal jeudi", "hyjal summit", "mount hyjal", "hyjal"]));
    expect(instanceKeys("Ma ferme")).toEqual(["ma ferme"]);
  });
});

describe("notes de strat : version des fiches (addon 1.9.0)", () => {
  const sheet = (over: Partial<BossSheet> = {}): BossSheet => ({ name: "Ragnaros", encounterId: 672, npcIds: [11502],
    rows: [{ label: "Kick", characterIds: ["a", "b"], text: "", ordered: true }], strat: ["Fils à la submersion"], ...over });
  it("garde la version d'une fiche inchangée, prend l'heure pour une fiche nouvelle ou changée", () => {
    const prev = [sheet({ version: 100 }), sheet({ name: "Garr", version: 50 })];
    const next = stampSheetVersions(prev, [sheet(), sheet({ name: "Garr", strat: ["Bannir"] }), sheet({ name: "Lucifron" })], 999);
    expect(next.map(b => b.version)).toEqual([100, 999, 999]);
  });
  it("une case « dans l'ordre » ou l'ordre des persos changé change la version", () => {
    const prev = [sheet({ version: 100 })];
    expect(stampSheetVersions(prev, [sheet({ rows: [{ label: "Kick", characterIds: ["a", "b"], text: "" }] })], 999)[0]!.version).toBe(999);
    expect(stampSheetVersions(prev, [sheet({ rows: [{ label: "Kick", characterIds: ["b", "a"], text: "", ordered: true }] })], 999)[0]!.version).toBe(999);
  });
  it("rapproche les fiches par le nom du boss, sans casse ni accents", () => {
    expect(stampSheetVersions([sheet({ name: "Ragnaros", version: 100 })], [sheet({ name: "ragnarös" })], 999)[0]!.version).toBe(100);
  });
  it("une fiche sans version reste sans version tant qu'elle ne change pas", () => {
    expect(stampSheetVersions([sheet()], [sheet()], 999)[0]!.version).toBeUndefined();
  });
  it("contenu : une ligne ou une ligne de rappel non vide", () => {
    expect(sheetHasContent({ rows: [], strat: ["", " "] })).toBe(false);
    expect(sheetHasContent({ rows: [], strat: ["Bannir"] })).toBe(true);
    expect(sheetHasContent({ rows: [{}] })).toBe(true);
  });
});
