import { describe, expect, it } from "vitest";
import { groupAddonExport, MAX_SHARED_BYTES, MAX_STRAT_BYTES, type GroupExportRaid } from "./addon";

const RAID = "4a1e43ea-54e8-4b49-888f-5e19b5754f61";
const raid = (bosses: GroupExportRaid["bosses"], extra: Partial<GroupExportRaid> = {}): GroupExportRaid =>
  ({ id: RAID, name: "Molten Core", at: 2, status: null, character: null, bosses, ...extra });
const linesOf = (raids: GroupExportRaid[]) => groupAddonExport({ id: "g", name: "Les Veilleurs" }, 1, raids, []).split("\n");

describe("notes de strat : fiches de boss dans le bloc FRG (addon 1.9.0)", () => {
  it("rotation et rappel : version sur F, o sur T, lignes D après les T de la fiche", () => {
    const lines = linesOf([raid([{ name: "Ragnaros", encounterId: 672, npcIds: [11502], version: 1765000000,
      rows: [{ label: "Kick", names: ["Vesper", "Gorrak"], text: "", ordered: true }], strat: ["Fils à la submersion"] }])]);
    const f = lines.indexOf(`F;${RAID};1;672;11502;Ragnaros;1765000000`);
    expect(f).toBeGreaterThan(-1);
    // Une ligne dans l'ordre garde l'ordre donné (pas le tri alphabétique des autres lignes)
    expect(lines[f + 1]).toBe(`T;${RAID};1;Kick;Vesper,Gorrak;;o`);
    expect(lines[f + 2]).toBe(`D;${RAID};1;Fils à la submersion`);
  });

  it("rappel seul : la fiche part sans ligne de tâche", () => {
    const lines = linesOf([raid([{ name: "Garr", encounterId: 666, npcIds: [12057], rows: [], strat: ["Bannir les adds", "", "Tank chaque add"] }])]);
    expect(lines).toContain(`F;${RAID};1;666;12057;Garr`);
    expect(lines.filter(l => l.startsWith("D;"))).toEqual([`D;${RAID};1;Bannir les adds`, `D;${RAID};1;Tank chaque add`]);
  });

  it("boss vides : envoyés (F seule) avec keepEmptySheets, sinon rien", () => {
    const empty = [{ name: "Lucifron", encounterId: 663, npcIds: [12118], rows: [] }];
    expect(linesOf([raid(empty, { keepEmptySheets: true })])).toContain(`F;${RAID};1;663;12118;Lucifron`);
    expect(linesOf([raid(empty)]).some(l => l.startsWith("F;"))).toBe(false);
  });

  it("ancien format : sans version ni ordre, les lignes d'avant", () => {
    const lines = linesOf([raid([{ name: "Ragnaros", encounterId: 672, npcIds: [11502], rows: [{ label: "Tank principal", names: ["Grumdal Coulé"], text: "" }] }])]);
    expect(lines).toContain(`F;${RAID};1;672;11502;Ragnaros`);
    expect(lines).toContain(`T;${RAID};1;Tank principal;Grumdal;`);
  });

  it("texte du rappel nettoyé et coupé à 100 caractères", () => {
    const lines = linesOf([raid([{ name: "Garr", encounterId: 666, npcIds: [], rows: [], strat: ["a;b|c\nd " + "x".repeat(150)] }])]);
    const d = lines.find(l => l.startsWith("D;"))!;
    expect(d.slice(`D;${RAID};1;`.length)).toHaveLength(100);
    expect(d).toContain("a b c d ");
  });

  it("soirée chargée : rappels plafonnés, bloc sous MAX_SHARED_BYTES (le raid le plus proche d'abord)", () => {
    const sheets = Array.from({ length: 30 }, (_, i) => ({ name: `Boss ${i + 1}`, encounterId: 1000 + i, npcIds: [2000 + i],
      rows: [{ label: "Kick", names: ["Gorrak", "Vesper", "Kaelis"], text: "Interrompre le sort", ordered: true }, { label: "Tank", names: ["Brakka"], text: "" }],
      strat: ["r".repeat(100), "s".repeat(100), "t".repeat(100)] }));
    const raids = [0, 1, 2].map(k => raid(sheets, { id: `raid-${k}`, at: 1 + k * 3600, keepEmptySheets: true }));
    const text = groupAddonExport({ id: "g", name: "Les Veilleurs" }, 1, raids, []);
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(MAX_SHARED_BYTES);
    const d = text.split("\n").filter(l => l.startsWith("D;"));
    expect(d.reduce((n, l) => n + new TextEncoder().encode(l).length + 1, 0)).toBeLessThanOrEqual(MAX_STRAT_BYTES);
    // Le raid le plus proche de maintenant (raid-0) a tous ses rappels de la première fiche
    expect(d.filter(l => l.startsWith("D;raid-0;1;"))).toHaveLength(3);
    expect(d.some(l => l.startsWith("D;raid-2;"))).toBe(false);
  });
});
