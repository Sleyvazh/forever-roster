import { describe, expect, it } from "vitest";
import { bisLines, groupAddonExport, type GroupExportBisList, type GroupExportQuest, type GroupExportSource } from "./addon";
import { canonicalGroupBlock, groupBlockSignature, type GroupBlockSigner } from "./share";
import { testSigner, verifyWithTestKey } from "./test-signer";

/**
 * BiS et quêtes de guilde en jeu (addon 1.7.8) : lignes W (liste BiS d'un perso), V (provenance d'un objet visé),
 * J (quête ouverte) et K (preneur), signées, hors du compte de END, après les Y et avant M. Noms fictifs.
 */

const G = { id: "4f1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1b", name: "Les Lanternes" };
const R1 = "6b3a4f5e-d6c7-48b9-ac9d-8e7f6a5b4c3d";
const AT = 1_794_000_000;

const THALWEN: GroupExportBisList = {
  name: "Thalwen Brumeval", main: true, spec: "Feral Cat",
  slots: [
    { slot: "Head", bisId: 8345, curId: 8345, got: false },
    { slot: "Back", bisId: 13340, curId: 15138, got: false },
    { slot: "Trinket 2", bisId: 13965, curId: null, got: true },
  ],
};
const SOURCES: GroupExportSource[] = [
  { itemId: 13340, kind: "drop", where: "Stratholme", npc: "Baron Rivendare", mapId: 329 },
  { itemId: 8345, kind: "craft", profession: "Leatherworking" },
];
const QUEST: GroupExportQuest = {
  id: "0c1d2e3f-0000-4000-8000-000000000001", type: "collect", title: "20 Cuir épais; pour la guilde\nvite", giver: "Brisa Fendlune",
  reward: "5 po", dueAt: AT + 86400, free: 1, places: 2, itemId: 8169, qty: 20, objective: "", minLevel: null,
  takers: [{ names: ["Gorrak", "Gorrik"], state: "taken" }],
};

const frg = (extras: Parameters<typeof groupAddonExport>[10], sign?: GroupBlockSigner) =>
  groupAddonExport(G, AT, [{ id: R1, name: "Molten Core", at: AT + 86400, status: null, character: null, signups: [{ name: "Gorrak", status: "present", at: AT - 60 }] }],
    [], [{ itemId: 13340, characters: ["Thalwen"] }], ["Offa"], undefined, { members: ["Thalwen", "Gorrak"], sign }, [], undefined, extras);
const lines = (text: string) => text.split("\n");

describe("lignes W, V, J, K", () => {
  it("W, V, J, K après les Y et avant M, hors du compte de END", () => {
    const text = frg({ bisLists: [THALWEN], sources: SOURCES, quests: [QUEST] });
    const ls = lines(text);
    const idx = (p: string) => ls.findIndex(l => l.startsWith(p));
    expect(ls[idx("W;")]).toBe("W;Thalwen;m;Feral Cat;0:8345:8345:0,3:13340:15138:0,13:13965:0:1");
    expect(ls.filter(l => l.startsWith("V;"))).toEqual(["V;8345;craft;0;;;Leatherworking", "V;13340;drop;329;Stratholme;Baron Rivendare;"]);
    expect(ls[idx("J;")]).toBe(`J;${QUEST.id};collect;20 Cuir épais  pour la guilde vite;Brisa;5 po;${AT + 86400};1;2;8169;20;;0`);
    expect(ls[idx("K;")]).toBe(`K;${QUEST.id};taken;Gorrak,Gorrik`);
    expect(idx("Y;")).toBeLessThan(idx("W;"));
    expect(idx("K;")).toBeLessThan(idx("M;"));
    // Le compte de END ne compte que R, P et B
    const end = ls.find(l => l.startsWith("END;"))!;
    expect(end).toBe("END;2");
  });

  it("sans extras, le bloc ne change pas", () => {
    expect(frg(undefined)).toBe(frg({}));
    expect(lines(frg(undefined)).some(l => /^[WVJK];/.test(l))).toBe(false);
  });

  it("le bloc reste signé, et une liste ou une quête changée en route ne l'est plus", async () => {
    const { sign } = await testSigner();
    const text = frg({ bisLists: [THALWEN], sources: SOURCES, quests: [QUEST] }, sign);
    const sig = groupBlockSignature(text)!;
    expect(await verifyWithTestKey(canonicalGroupBlock(text, "FRG"), sig.signature)).toBe(true);
    for (const forged of [text.replace("3:13340:15138:0", "3:13340:13340:1"), text.replace(";5 po;", ";500 po;"), text.replace("K;" + QUEST.id + ";taken", "K;" + QUEST.id + ";paid")]) {
      expect(forged).not.toBe(text);
      expect(await verifyWithTestKey(canonicalGroupBlock(forged, "FRG"), sig.signature)).toBe(false);
    }
  });
});

describe("bisLines : budget", () => {
  const list = (n: number, main: boolean): GroupExportBisList => ({
    name: `${main ? "Main" : "Alt"}${String(n).padStart(2, "0")}`, main, spec: "Feral Cat",
    slots: Array.from({ length: 17 }, (_, i) => ({ slot: "Head" as const, bisId: 20_000 + n * 100 + i, curId: 10_000 + i, got: false })).map((s, i) => ({ ...s, slot: (["Head", "Neck", "Shoulder", "Back", "Chest", "Wrist", "Hands", "Waist", "Legs", "Feet", "Finger 1", "Finger 2", "Trinket 1", "Trinket 2", "Main Hand", "Off Hand", "Ranged / Relic"] as const)[i]! })),
  });

  it("les mains d'abord quand le budget déborde", () => {
    const lists = [...Array.from({ length: 40 }, (_, i) => list(i, false)), ...Array.from({ length: 40 }, (_, i) => list(i, true))];
    const sources = lists.flatMap(l => l.slots.map(s => ({ itemId: s.bisId, kind: "drop" as const, where: "Stratholme", npc: "Baron Rivendare", mapId: 329 })));
    const out = bisLines(lists, sources, 6_000);
    const w = out.filter(l => l.startsWith("W;"));
    const v = out.filter(l => l.startsWith("V;"));
    expect(out.join("\n").length).toBeLessThanOrEqual(6_000);
    expect(w.length).toBeGreaterThan(0);
    // Aucun alt tant qu'un main manque
    const mains = w.filter(l => l.split(";")[2] === "m").length;
    if (w.some(l => l.split(";")[2] === "a")) expect(mains).toBe(40);
    expect(w.every(l => l.split(";")[2] === "m")).toBe(true);
    // V ne garde que les objets des W écrits
    const kept = new Set(w.flatMap(l => l.split(";")[4]!.split(",").map(x => x.split(":")[1])));
    expect(v.every(l => kept.has(l.split(";")[1]))).toBe(true);
    expect(v.length).toBe(kept.size);
  });

  it("une provenance sans objet listé n'est pas écrite ; un perso sans emplacement non plus", () => {
    const out = bisLines([{ ...THALWEN, slots: [] }], SOURCES);
    expect(out).toEqual([]);
  });
});
