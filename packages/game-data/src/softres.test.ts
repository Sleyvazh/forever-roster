import { describe, expect, it } from "vitest";
import { parseSoftres, SOFTRES_MAX_ROWS } from "./softres";

const HEAD = "Item,ItemId,From,Name,Class,Spec,Note,Plus,Date";

describe("liste de Softres.it", () => {
  it("export CSV : une réservation par ligne, colonnes lues par leur nom", () => {
    const l = parseSoftres(`${HEAD}\r\n"Onslaught Girdle","19137","Ragnaros","Greta","Warrior","Protection","","0","2026-12-28 20:01:02"\r\n"Band of Accuria","19138","Ragnaros","Vex Dunmore","rogue","Combat","si ""Zog"", passe","0","2026-12-28"\r\n`);
    expect(l).toEqual({ duplicates: 0, dropped: 0, ignored: [], problem: null, rows: [
      { itemId: 19137, item: "Onslaught Girdle", name: "Greta", cls: "Warrior", spec: "Protection", note: "" },
      { itemId: 19138, item: "Band of Accuria", name: "Vex Dunmore", cls: "Rogue", spec: "Combat", note: 'si "Zog", passe' },
    ] });
  });

  it("noms affichés, autre ordre, autre séparateur, colonnes en moins", () => {
    expect(parseSoftres("\uFEFFRaider Name;Item ID\nGreta;19137").rows).toEqual([{ itemId: 19137, item: "", name: "Greta", cls: "", spec: "", note: "" }]);
    expect(parseSoftres("ItemId\tName\tClass\n19137\tGreta\tShaman").rows[0]).toMatchObject({ cls: "Shaman" });
  });

  it("doublons comptés une fois ; ligne sans joueur ou sans numéro ignorée", () => {
    const l = parseSoftres(`${HEAD}\na,19137,,Greta,,,,,\na,19137,,greta,,,,,\nb,,,Vex,,,,,\nc,19138,,,,,,,`);
    expect([l.rows.length, l.duplicates, l.ignored.length]).toEqual([1, 1, 2]);
  });

  it("rien qui casse l'export pour l'addon dans un nom ; nombre de lignes limité", () => {
    expect(parseSoftres(`${HEAD}\na,1,,"Gre;ta:9|x",,,,,`).rows[0]!.name).toBe("Gre ta 9 x");
    expect(parseSoftres(`${HEAD}\na,1,,Greta-Kelthuzad,,,,,`).rows[0]!.name).toBe("Greta");
    expect(parseSoftres([HEAD, ...Array.from({ length: 900 }, (_, i) => `a,${i + 1},,Greta,,,,,`)].join("\n"))).toMatchObject({ rows: { length: SOFTRES_MAX_ROWS }, dropped: 300 });
  });

  it("code pour Gargul, ou autre chose : dit pourquoi", () => {
    expect(parseSoftres("eNqVkE1qwzAQha8SZm2DZMd27F1KoYtAKW2zKl2M5YkjIktGkkNC".repeat(3)).problem).toBe("code");
    expect(parseSoftres("Greta réserve la ceinture").problem).toBe("format");
    expect(parseSoftres("  ")).toMatchObject({ rows: [], problem: null });
  });
});
