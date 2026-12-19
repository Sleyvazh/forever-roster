import { describe, expect, it } from "vitest";
import { parseCharacterExports } from "./charexport";
import { attendanceStatus, parseRaidLogs } from "./raidlog";
import { sealText } from "./seal";

const ID = "4a1e43ea-54e8-4b49-888f-5e19b5754f61";
const LOG = `FRB;1;${ID};1000;8200;Thalion;Molten Core
A;Thalwen;1000;8200;121
A;Sylvaë-Forever EU;2500;8200;95
L;16828;Thalwen;3000;Lucifron
L;17063;Grumdal;5000;
END;4`;

describe("bilan de raid (FRB)", () => {
  it("lit présence et butin, sans royaume", () => {
    const r = parseRaidLogs(sealText(LOG));
    expect(r.errors).toEqual([]);
    expect(r.data[0]).toMatchObject({ raidId: ID, start: 1000, end: 8200, recorder: "Thalion", raidName: "Molten Core" });
    expect(r.data[0]!.attendees.map(a => a.name)).toEqual(["Thalwen", "Sylvaë"]);
    expect(r.data[0]!.loot).toEqual([{ itemId: 16828, name: "Thalwen", at: 3000, boss: "Lucifron" }, { itemId: 17063, name: "Grumdal", at: 5000, boss: "" }]);
  });

  it("version 2 : instance et façon dont l'objet a été attribué", () => {
    const v2 = `FRB;2;${ID};1000;8200;Thalion;Molten Core;Molten Core
A;Thalwen;1000;8200;121
L;16828;Thalwen;3000;Lucifron;council;bis;3 votes
L;17063;Grumdal;5000;Garr;sr;;jet 87 + 10
L;18000;Bob;6000;Garr;inconnu;rien;
END;4`;
    const r = parseRaidLogs(sealText(v2));
    expect(r.errors).toEqual([]);
    expect(r.data[0]!.instance).toBe("Molten Core");
    expect(r.data[0]!.lead).toBeUndefined();
    // Lot K1 : 9e champ = relevé par le chef de raid
    expect(parseRaidLogs(sealText(v2.replace("Molten Core;Molten Core", "Molten Core;Molten Core;1"))).data[0]!.lead).toBe(true);
    expect(parseRaidLogs(sealText(v2.replace("Molten Core;Molten Core", "Molten Core;Molten Core;0"))).data[0]!.lead).toBeUndefined();
    expect(r.data[0]!.loot).toEqual([
      { itemId: 16828, name: "Thalwen", at: 3000, boss: "Lucifron", method: "council", response: "bis", detail: "3 votes" },
      { itemId: 17063, name: "Grumdal", at: 5000, boss: "Garr", method: "sr", detail: "jet 87 + 10" },
      { itemId: 18000, name: "Bob", at: 6000, boss: "Garr" },
    ]);
  });

  it("lit les boss vaincus d'un bilan", () => {
    const withKills = `FRB;2;${ID};1000;8200;Thalion;Onyxia's Lair;Onyxia's Lair
A;Thalwen;1000;8200;121
L;17068;Thalwen;3000;Onyxia
B;Onyxia;3000;2
B;Broken;pas-une-heure;1
B;;4000;1
END;2`;
    const r = parseRaidLogs(sealText(withKills));
    expect(r.errors).toEqual([]);
    expect(r.data[0]!.kills).toEqual([{ boss: "Onyxia", at: 3000, tries: 2 }]);
    expect(r.data[0]!.loot).toHaveLength(1);
  });

  it("un bilan sans ligne B se lit comme avant", () => {
    const r = parseRaidLogs(sealText(LOG));
    expect(r.errors).toEqual([]);
    expect(r.data[0]!.kills).toBeUndefined();
    expect(r.data[0]!.attendees).toHaveLength(2);
  });

  describe("états d'une ligne de butin (suivi jusqu'au receveur)", () => {
    const head = `FRB;2;${ID};1000;8200;Thalion;Molten Core;Molten Core\nA;Thalwen;1000;8200;121\n`;
    const read = (lines: string[]) => parseRaidLogs(sealText(`${head}${lines.join("\n")}\nEND;${lines.length + 1}`));

    it("lit les états d'une ligne de butin", () => {
      const r = read(["L;19865;Thalion;1000;Ragnaros;;;;wait;;", "L;17102;Thalion;1001;Ragnaros;council;bis;2 voix;hand;Pikou;", "L;16866;Vex;1002;Garr;roll;;MS 87;;;Thalion"]);
      expect(r.errors).toEqual([]);
      const loot = r.data[0]!.loot;
      expect(loot[0]).toEqual({ itemId: 19865, name: "Thalion", at: 1000, boss: "Ragnaros", state: "wait" });
      expect(loot[1]).toMatchObject({ method: "council", response: "bis", detail: "2 voix", state: "hand", want: "Pikou" });
      expect(loot[2]).toMatchObject({ name: "Vex", method: "roll", detail: "MS 87", from: "Thalion" });
      expect(loot[2]!.state).toBeUndefined();
      expect(loot[2]!.want).toBeUndefined();
    });

    it("une ligne v2 sans les nouveaux champs se lit comme avant", () => {
      const before = parseRaidLogs(sealText(`${head}L;16828;Thalwen;3000;Lucifron;council;bis;3 votes\nEND;2`)).data[0]!.loot;
      const after = parseRaidLogs(sealText(`${head}L;16828;Thalwen;3000;Lucifron;council;bis;3 votes;;;\nEND;2`)).data[0]!.loot;
      expect(after).toEqual(before);
      expect(after[0]).toEqual({ itemId: 16828, name: "Thalwen", at: 3000, boss: "Lucifron", method: "council", response: "bis", detail: "3 votes" });
    });

    it("un état inconnu est ignoré", () => {
      const l = read(["L;19865;Thalion;1000;Ragnaros;;;;zzz;;"]).data[0]!.loot[0]!;
      expect(l.state).toBeUndefined();
    });

    it("prénoms : le royaume est retiré du prévu pour et du donneur", () => {
      const l = read(["L;19865;Vex;1000;Garr;;;;;Pikou-Forever EU;Thalion-Forever EU"]).data[0]!.loot[0]!;
      expect(l).toMatchObject({ want: "Pikou", from: "Thalion" });
    });
  });

  it("refuse un bilan tronqué ou sans raid du site", () => {
    expect(parseRaidLogs(LOG.split("\n").slice(0, 3).join("\n")).errors[0]).toMatch(/incomplet/);
    expect(parseRaidLogs(sealText("FRB;1;pas-un-id;1;2;X;Y\nEND;0")).errors[0]).toMatch(/sans raid du site/);
  });

  it("se mêle aux persos sans gêner leur lecture", () => {
    const chars = `FRC;2;Thalwen;Forever EU;DRUID;Tauren;60;Horde;1000;0.8.0\nG;1:16866\nEND;1`;
    const both = sealText(`${chars}\n${LOG}`);
    const c = parseCharacterExports(both);
    expect(c.ok && c.data.map(d => d.name)).toEqual(["Thalwen"]);
    expect(parseRaidLogs(both).data).toHaveLength(1);
  });

  it("statut de présence", () => {
    const log = { start: 1000, end: 8200 };
    expect(attendanceStatus({ first: 1000, last: 8200 }, log, 1000, "present")).toBe("present");
    expect(attendanceStatus({ first: 2500, last: 8200 }, log, 1000, null)).toBe("late");
    expect(attendanceStatus({ first: 1000, last: 5000 }, log, 1000, "present")).toBe("left");
    expect(attendanceStatus(null, log, 1000, "present")).toBe("absent");
    expect(attendanceStatus(null, log, 1000, "tentative")).toBeNull();
    expect(attendanceStatus(null, log, 1000, "bench")).toBe("bench");
    // Relevé commencé en retard (le chef s'est connecté après l'heure) : arrivée au 1er relevé = à l'heure
    expect(attendanceStatus({ first: 4000, last: 8200 }, { start: 4000, end: 8200 }, 1000, null)).toBe("present");
  });
});
