import { describe, expect, it } from "vitest";
import { JOURNAL_RAIDS, journalLua, sheetsLua } from "./journal";
import { assembleTerrainSheet, assembleWmoSheet, JOURNAL_SHEETS, parseTileName, readWmoGroupBoxes, type WmoGroupBox } from "./journal-maps";
import ony from "./fixtures/journal-maps-ony.json";
import hyjal from "./fixtures/journal-maps-hyjal.json";
import names from "./fixtures/journal-tile-names.json";

/** Feuilles de carte des raids : tuiles du jeu (référencées par numéro de fichier) posées sur une feuille, nord en haut. */

const box = (g: { min: number[]; max: number[] }): WmoGroupBox => ({ min: g.min as WmoGroupBox["min"], max: g.max as WmoGroupBox["max"] });
const onyGroups = Object.fromEntries(Object.entries(ony.groups).map(([k, g]) => [k, box(g)]));

describe("feuilles de carte des raids", () => {
  it("chaque raid du Journal a sa clé ; les raids dont la carte n'est pas validée ont une liste vide", () => {
    expect(Object.keys(JOURNAL_SHEETS).sort()).toEqual([...JOURNAL_RAIDS].sort());
    for (const raid of JOURNAL_RAIDS) expect(Array.isArray(JOURNAL_SHEETS[raid])).toBe(true);
    expect(JOURNAL_SHEETS.bd).toEqual([]);
    expect(JOURNAL_SHEETS.hyjal).toEqual([]);
  });

  it("Onyxia porte la feuille du relevé (attendu de la fixture), sous le nom du raid dans le catalogue", () => {
    expect(JOURNAL_SHEETS.ony).toEqual([{ ...ony.expected, name: "Onyxia's Lair" }]);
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

  it("la rotation de chaque tuile vaut 0 ou 90", () => {
    for (const sheets of Object.values(JOURNAL_SHEETS)) {
      for (const sheet of sheets) for (const t of sheet.tiles) expect([0, 90]).toContain(t.rot);
    }
  });
});

describe("nom d'une tuile", () => {
  it("lit les 26 tuiles d'Onyxia (vrais noms) et sépare les trois racines ; les 26 .meta sont refusés", () => {
    const blp = names.ony.filter(([, p]) => /\.blp$/i.test(p as string));
    const meta = names.ony.filter(([, p]) => /\.meta$/i.test(p as string));
    expect(blp).toHaveLength(26);
    expect(meta).toHaveLength(26);
    for (const [, p] of meta) expect(parseTileName(p as string)).toBeNull();
    const parsed = blp.map(([file, p]) => ({ file: file as number, n: parseTileName(p as string) }));
    for (const { n } of parsed) expect(n?.kind).toBe("wmo");
    const byRoot = new Map<string, number[]>();
    for (const { file, n } of parsed) if (n?.kind === "wmo") byRoot.set(n.root, [...(byRoot.get(n.root) ?? []), file]);
    expect([...byRoot.keys()].sort()).toEqual(["KL_OnyxiasLair", "KL_OnyxiasLair_A", "KL_OnyxiasLair_B"]);
    expect(byRoot.get("KL_OnyxiasLair")).toHaveLength(11);
    expect(byRoot.get("KL_OnyxiasLair_A")).toHaveLength(4);
    // La racine de l'instance (WDT de la carte, relevé du 20/12/2026) : 213045–213055
    expect(byRoot.get("KL_OnyxiasLair_B")).toEqual([213045, 213046, 213047, 213048, 213049, 213050, 213051, 213052, 213053, 213054, 213055]);
  });

  it("garde les deux nombres sans leur donner de sens (premier = a, second = b)", () => {
    const dir = "World/Minimaps/WMO/Dungeon/KL_OnyxiasLair/";
    expect(parseTileName(`${dir}KL_OnyxiasLair_B_007_01_00.blp`)).toEqual({ kind: "wmo", root: "KL_OnyxiasLair_B", group: "007", a: 1, b: 0 });
    expect(parseTileName(`${dir}KL_OnyxiasLair_B_001_00_01.blp`)).toEqual({ kind: "wmo", root: "KL_OnyxiasLair_B", group: "001", a: 0, b: 1 });
    expect(parseTileName(`${dir}KL_OnyxiasLair_A_004_00_00.blp`)).toEqual({ kind: "wmo", root: "KL_OnyxiasLair_A", group: "004", a: 0, b: 0 });
    expect(parseTileName(`${dir}KL_OnyxiasLair_000_01_01.blp`)).toEqual({ kind: "wmo", root: "KL_OnyxiasLair", group: "000", a: 1, b: 1 });
    // Casse et séparateur Windows sans importance
    expect(parseTileName("World\\Minimaps\\kl_onyxiaslair_b_007_01_00.BLP")).toEqual({ kind: "wmo", root: "kl_onyxiaslair_b", group: "007", a: 1, b: 0 });
  });

  it("Barrow Dens : 31 collisions avec l'ancienne lecture (sans racine), aucune avec la racine (104 tuiles, 4 racines)", () => {
    const blp = names.barrowDens.filter(([, p]) => /\.blp$/i.test(p as string));
    expect(blp).toHaveLength(104);
    // Ancienne lecture (avant le relevé) : groupe à lettre facultative, nom de base perdu
    const oldKey = (p: string) => /_((?:[a-z]_)?\d{3})_(\d{2})_(\d{2})\.blp$/i.exec(p)!.slice(1).join("_");
    const old = new Set<string>();
    let collisions = 0;
    for (const [, p] of blp) { const k = oldKey(p as string); if (old.has(k)) collisions++; else old.add(k); }
    expect(collisions).toBe(31);
    const parsed = blp.map(([, p]) => parseTileName(p as string));
    const full = new Set<string>();
    for (const n of parsed) {
      if (n?.kind !== "wmo") throw new Error("tuile WMO attendue");
      full.add(`${n.root}/${n.group}_${n.a}_${n.b}`);
    }
    expect(full.size).toBe(104);
    expect(parseTileName("World/Minimaps/WMO/Dungeon/MD_BarrowDens/BarrowDens_000_00_00.blp")).toMatchObject({ root: "BarrowDens", group: "000" });
    expect(parseTileName("World/Minimaps/WMO/Dungeon/MD_BarrowDens/CorruptBarrowDens_000_00_00.blp")).toMatchObject({ root: "CorruptBarrowDens", group: "000" });
    expect(new Set(parsed.map(n => n?.kind === "wmo" ? n.root : "")).size).toBe(4);
  });

  it("lit les 30 tuiles de terrain de HyjalPast (map<col>_<row>.blp)", () => {
    expect(names.hyjalPast).toHaveLength(30);
    for (const [, p] of names.hyjalPast) expect(parseTileName(p as string)).toMatchObject({ kind: "terrain", map: "HyjalPast" });
    expect(parseTileName("World/Minimaps/HyjalPast/map34_20.blp")).toEqual({ kind: "terrain", map: "HyjalPast", col: 34, row: 20 });
    expect(parseTileName("World/Minimaps/Hyjal Instance/map37_22.blp")).toEqual({ kind: "terrain", map: "Hyjal Instance", col: 37, row: 22 });
  });

  it("refuse ce qui n'est pas une tuile", () => {
    for (const p of [
      "World/Minimaps/WMO/DUNGEON/KL_ONYXIASLAIR/KL_OnyxiasLair_000_00_00.blp.meta",
      "World/Minimaps/WMO/Dungeon/KL_OnyxiasLair/KL_OnyxiasLair_000.blp",
      "World/Minimaps/WMO/Dungeon/KL_OnyxiasLair/KL_OnyxiasLair_000_00_00.png",
      "World/Minimaps/HyjalPast/map34_20.blp.meta",
      "map34_20.blp", // terrain sans dossier : la carte est inconnue
      "World/Minimaps/HyjalPast/mapx_20.blp",
      "",
    ]) expect(parseTileName(p), p).toBeNull();
  });
});

describe("assemblage d'une feuille WMO (recette du relevé)", () => {
  it("Onyxia : reproduit exactement la feuille relevée (771 × 636, 11 tuiles, rot 90)", () => {
    const sheet = assembleWmoSheet({ name: ony.name, tiles: ony.tiles, groups: onyGroups });
    expect(sheet).toEqual(ony.expected);
  });

  it("ne dépend pas de l'ordre d'entrée ; les groupes sans tuile (extérieur 000) ne décalent rien", () => {
    const shuffled = [...ony.tiles].reverse();
    expect(assembleWmoSheet({ name: ony.name, tiles: shuffled, groups: onyGroups })).toEqual(ony.expected);
    const { ["000"]: _exterior, ...withoutExterior } = onyGroups;
    expect(assembleWmoSheet({ name: ony.name, tiles: ony.tiles, groups: withoutExterior })).toEqual(ony.expected);
  });

  it("pose a le long de y et b le long de x, taille réelle tournée (w = hauteur de l'image, h = largeur)", () => {
    const groups = { "001": { min: [10, 20, 0], max: [200, 300, 5] } as WmoGroupBox, "002": { min: [5, 40, -1], max: [30, 50, 0] } as WmoGroupBox };
    const sheet = assembleWmoSheet({
      name: "Essai",
      tiles: [
        { file: 3, group: "001", a: 1, b: 0, w: 256, h: 256 },
        { file: 1, group: "001", a: 0, b: 0, w: 256, h: 256 },
        { file: 2, group: "001", a: 0, b: 1, w: 256, h: 128 },
        { file: 9, group: "002", a: 0, b: 0, w: 64, h: 32 },
      ],
      groups,
    });
    // Origine : Xmin = 5, Ymin = 20 ; groupe 001 en (x, y) = (2·(20 − 20), 2·(10 − 5)) = (0, 10), groupe 002 en (40, 0)
    // Groupe 002 plus bas (Z min −1) : dessiné d'abord ; puis le groupe 001 par numéro de fichier
    expect(sheet.tiles).toEqual([
      { file: 9, x: 40, y: 0, w: 32, h: 64, rot: 90 },
      { file: 1, x: 0, y: 10, w: 256, h: 256, rot: 90 },
      { file: 2, x: 256, y: 10, w: 128, h: 256, rot: 90 },
      { file: 3, x: 0, y: 266, w: 256, h: 256, rot: 90 },
    ]);
    expect([sheet.w, sheet.h]).toEqual([384, 522]);
  });

  it("refuse un groupe sans boîte, un nombre qui n'en est pas un, une taille nulle, un numéro en double", () => {
    const t = { file: 1, group: "001", a: 0, b: 0, w: 256, h: 256 };
    const groups = { "001": { min: [0, 0, 0], max: [10, 10, 10] } as WmoGroupBox };
    expect(() => assembleWmoSheet({ name: "x", tiles: [{ ...t, group: "002" }], groups })).toThrow(/002/);
    expect(() => assembleWmoSheet({ name: "x", tiles: [{ ...t, a: Number.NaN }], groups })).toThrow();
    expect(() => assembleWmoSheet({ name: "x", tiles: [{ ...t, w: 0 }], groups })).toThrow();
    expect(() => assembleWmoSheet({ name: "x", tiles: [t], groups: { "001": { min: [0, Infinity, 0], max: [1, 1, 1] } } })).toThrow(/001/);
    expect(() => assembleWmoSheet({ name: "x", tiles: [t, t], groups })).toThrow(/1/);
    expect(() => assembleWmoSheet({ name: "x", tiles: [], groups })).toThrow();
  });
});

describe("assemblage d'une feuille de terrain", () => {
  it("HyjalPast : reproduit les places relevées (col → x, row → y, 512 px, rot 0)", () => {
    expect(assembleTerrainSheet({ name: hyjal.name, tiles: hyjal.tiles, size: hyjal.size })).toEqual(hyjal.expected);
    expect(assembleTerrainSheet({ name: hyjal.name, tiles: [...hyjal.tiles].reverse(), size: hyjal.size })).toEqual(hyjal.expected);
  });

  it("refuse une taille ou un numéro invalides", () => {
    expect(() => assembleTerrainSheet({ name: "x", tiles: [{ file: 1, col: 0, row: 0 }], size: 0 })).toThrow();
    expect(() => assembleTerrainSheet({ name: "x", tiles: [{ file: 1, col: Number.NaN, row: 0 }], size: 512 })).toThrow();
    expect(() => assembleTerrainSheet({ name: "x", tiles: [], size: 512 })).toThrow();
  });
});

describe("boîtes des groupes d'une racine WMO (blocs MOHD et MOGI)", () => {
  /** Racine minimale : MVER, MOHD (64 octets, nGroups à l'octet 4), MOGI (32 octets par groupe). */
  const root = (boxes: { flags: number; min: number[]; max: number[] }[]) => {
    const chunk = (id: string, data: Uint8Array) => {
      const out = new Uint8Array(8 + data.length);
      out.set([...id].reverse().map(c => c.charCodeAt(0)), 0);
      new DataView(out.buffer).setUint32(4, data.length, true);
      out.set(data, 8);
      return out;
    };
    const mver = new Uint8Array(4); new DataView(mver.buffer).setUint32(0, 17, true);
    const mohd = new Uint8Array(64); new DataView(mohd.buffer).setUint32(4, boxes.length, true);
    const mogi = new Uint8Array(32 * boxes.length);
    const v = new DataView(mogi.buffer);
    boxes.forEach((b, i) => {
      v.setUint32(32 * i, b.flags, true);
      [...b.min, ...b.max].forEach((f, k) => v.setFloat32(32 * i + 4 + 4 * k, f, true));
      v.setInt32(32 * i + 28, -1, true);
    });
    const parts = [chunk("MVER", mver), chunk("MOHD", mohd), chunk("MOGN", new Uint8Array(4)), chunk("MOGI", mogi)];
    const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
    return all;
  };

  it("lit drapeaux et boîtes, groupe par groupe (numéro sur trois chiffres)", () => {
    const groups = readWmoGroupBoxes(root([
      { flags: 0x8, min: [-41.25, -26, -11.5], max: [25.75, 42.5, 49.5] },
      { flags: 0x2000, min: [126.5, 119, -70.75], max: [218.75, 248.5, -9] },
    ]));
    expect(groups).toEqual({
      "000": { flags: 0x8, min: [-41.25, -26, -11.5], max: [25.75, 42.5, 49.5] },
      "001": { flags: 0x2000, min: [126.5, 119, -70.75], max: [218.75, 248.5, -9] },
    });
  });

  it("refuse un fichier sans MOGI ou dont MOGI ne fait pas 32 octets par groupe", () => {
    expect(() => readWmoGroupBoxes(new Uint8Array([1, 2, 3]))).toThrow();
    const r = root([{ flags: 0, min: [0, 0, 0], max: [1, 1, 1] }]);
    new DataView(r.buffer).setUint32(12 + 8 + 4, 2, true); // MOHD annonce 2 groupes
    expect(() => readWmoGroupBoxes(r)).toThrow(/MOGI/);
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

  it("un raid sans feuille écrit `sheets = {}`, un raid avec feuille l'écrit en tables Lua, rotation comprise", () => {
    eachRaidHasItsSheets();
    expect(sheetsLua([])).toBe("{}");
    const avant = JOURNAL_SHEETS.ony;
    try {
      JOURNAL_SHEETS.ony = [{ name: "Repaire", w: 384, h: 256, tiles: [
        { file: 7, x: 0, y: 0, w: 128, h: 256, rot: 90 },
        { file: 8, x: 128, y: 0, w: 256, h: 256, rot: 0 },
      ] }];
      expect(journalLua()).toContain('sheets = { { name = "Repaire", w = 384, h = 256, tiles = { { file = 7, x = 0, y = 0, w = 128, h = 256, rot = 90 }, { file = 8, x = 128, y = 0, w = 256, h = 256, rot = 0 } } } }');
      // Une feuille relevée pour un raid ne casse pas l'attendu des autres
      eachRaidHasItsSheets();
    } finally {
      JOURNAL_SHEETS.ony = avant!;
    }
  });
});
