import { describe, expect, it } from "vitest";
import { JOURNAL_RAIDS, journalLua, sheetsLua } from "./journal";
import { assembleSheets, JOURNAL_SHEETS, parseTileName } from "./journal-maps";

/** Feuilles de carte des raids : tuiles du jeu (référencées par numéro de fichier) posées sur une feuille. */

describe("feuilles de carte des raids", () => {
  it("un raid sans tuiles a une liste vide, et chaque raid du Journal a sa clé", () => {
    expect(Object.keys(JOURNAL_SHEETS).sort()).toEqual([...JOURNAL_RAIDS].sort());
    for (const raid of JOURNAL_RAIDS) expect(Array.isArray(JOURNAL_SHEETS[raid])).toBe(true);
  });

  it("chaque tuile tient dans sa feuille", () => {
    for (const sheets of Object.values(JOURNAL_SHEETS)) {
      for (const sheet of sheets) {
        expect(sheet.w).toBeGreaterThan(0);
        expect(sheet.h).toBeGreaterThan(0);
        for (const t of sheet.tiles) {
          expect(t.x).toBeGreaterThanOrEqual(0);
          expect(t.y).toBeGreaterThanOrEqual(0);
          expect(t.x + t.w).toBeLessThanOrEqual(sheet.w);
          expect(t.y + t.h).toBeLessThanOrEqual(sheet.h);
        }
      }
    }
  });

  it("aucun numéro de fichier en double dans une feuille", () => {
    for (const sheets of Object.values(JOURNAL_SHEETS)) {
      for (const sheet of sheets) {
        const files = sheet.tiles.map(t => t.file);
        expect(new Set(files).size).toBe(files.length);
      }
    }
  });
});

describe("nom d'une tuile", () => {
  it("lit groupe, colonne et ligne dans les vrais noms d'Onyxia", () => {
    const dir = "World/Minimaps/WMO/Dungeon/KL_OnyxiasLair/";
    expect(parseTileName(`${dir}KL_OnyxiasLair_000_00_00.blp`)).toEqual({ group: "000", col: 0, row: 0 });
    expect(parseTileName(`${dir}KL_OnyxiasLair_000_01_00.blp`)).toEqual({ group: "000", col: 1, row: 0 });
    expect(parseTileName(`${dir}KL_OnyxiasLair_002_00_01.blp`)).toEqual({ group: "002", col: 0, row: 1 });
    expect(parseTileName(`${dir}KL_OnyxiasLair_A_004_00_00.blp`)).toEqual({ group: "A_004", col: 0, row: 0 });
    expect(parseTileName(`${dir}KL_OnyxiasLair_B_007_01_01.blp`)).toEqual({ group: "B_007", col: 1, row: 1 });
  });

  it("ne dépend ni du dossier ni de la casse, et refuse ce qui n'est pas une tuile", () => {
    expect(parseTileName("kl_onyxiaslair_b_007_01_00.BLP")).toEqual({ group: "b_007", col: 1, row: 0 });
    expect(parseTileName("World/Minimaps/WMO/DUNGEON/KL_ONYXIASLAIR/KL_OnyxiasLair_000_00_00.blp.meta")).toBeNull();
    expect(parseTileName("World/Minimaps/WMO/Dungeon/KL_OnyxiasLair/KL_OnyxiasLair_000.blp")).toBeNull();
    expect(parseTileName("")).toBeNull();
  });
});

describe("assemblage d'une feuille", () => {
  const tiles = [
    { file: 10, group: "000", col: 0, row: 0 },
    { file: 11, group: "000", col: 1, row: 0 },
    { file: 12, group: "000", col: 0, row: 1 },
    { file: 20, group: "A_001", col: 0, row: 0 },
    { file: 21, group: "A_001", col: 0, row: 1 },
  ];
  const groups = { "000": { x: 100, y: 50 }, "A_001": { x: 356, y: 0 } };

  it("pose chaque tuile à l'origine de son groupe + (col, ligne) × taille, feuille ramenée à 0,0", () => {
    const [sheet] = assembleSheets(tiles, groups, 256, "Salle");
    expect(sheet!.name).toBe("Salle");
    // origine la plus haute-gauche : x = 100, y = 0 → décalage (-100, 0)
    const at = (f: number) => sheet!.tiles.find(t => t.file === f)!;
    expect(at(10)).toEqual({ file: 10, x: 0, y: 50, w: 256, h: 256 });
    expect(at(11)).toEqual({ file: 11, x: 256, y: 50, w: 256, h: 256 });
    expect(at(12)).toEqual({ file: 12, x: 0, y: 306, w: 256, h: 256 });
    expect(at(20)).toEqual({ file: 20, x: 256, y: 0, w: 256, h: 256 });
    expect(at(21)).toEqual({ file: 21, x: 256, y: 256, w: 256, h: 256 });
    expect(sheet!.w).toBe(512);
    expect(sheet!.h).toBe(562);
  });

  it("chaque tuile tient dans la feuille, aucun numéro en double", () => {
    const [sheet] = assembleSheets(tiles, groups, 256);
    for (const t of sheet!.tiles) {
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.y).toBeGreaterThanOrEqual(0);
      expect(t.x + t.w).toBeLessThanOrEqual(sheet!.w);
      expect(t.y + t.h).toBeLessThanOrEqual(sheet!.h);
    }
    expect(new Set(sheet!.tiles.map(t => t.file)).size).toBe(sheet!.tiles.length);
  });

  it("un numéro de fichier répété n'est gardé qu'une fois ; un groupe sans origine est refusé", () => {
    const [sheet] = assembleSheets([...tiles, { file: 10, group: "000", col: 0, row: 0 }], groups, 256);
    expect(sheet!.tiles).toHaveLength(5);
    expect(() => assembleSheets(tiles, { "000": { x: 0, y: 0 } }, 256)).toThrow(/A_001/);
  });

  it("sans tuile, aucune feuille", () => {
    expect(assembleSheets([], groups, 256)).toEqual([]);
  });
});

describe("feuilles dans le fichier Lua de l'addon", () => {
  /** Chaque raid du Lua produit porte la table que `sheetsLua` donne pour sa liste de JOURNAL_SHEETS (vide ou relevée). */
  const eachRaidHasItsSheets = () => {
    const lua = journalLua().split("\n");
    for (const raid of JOURNAL_RAIDS) {
      const start = lua.findIndex(l => l.startsWith(`  { key = "${raid}",`));
      const end = lua.findIndex((l, i) => i > start && l.startsWith("  }, sheets = "));
      expect(start, raid).toBeGreaterThanOrEqual(0);
      expect(lua[end], raid).toBe(`  }, sheets = ${sheetsLua(JOURNAL_SHEETS[raid] ?? [])} },`);
    }
  };

  it("un raid sans feuille écrit `sheets = {}`, un raid avec feuille l'écrit en tables Lua", () => {
    eachRaidHasItsSheets();
    expect(sheetsLua([])).toBe("{}");
    const avant = JOURNAL_SHEETS.ony;
    try {
      JOURNAL_SHEETS.ony = assembleSheets([{ file: 7, group: "000", col: 1, row: 0 }], { "000": { x: 0, y: 0 } }, 256, "Repaire");
      expect(journalLua()).toContain('sheets = { { name = "Repaire", w = 256, h = 256, tiles = { { file = 7, x = 0, y = 0, w = 256, h = 256 } } } }');
      // Une feuille relevée pour un raid ne casse pas l'attendu des autres
      eachRaidHasItsSheets();
    } finally {
      JOURNAL_SHEETS.ony = avant!;
    }
  });
});
