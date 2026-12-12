import { describe, expect, it } from "vitest";
import {
  absentKeys, canDispel, coverage, DISPELS, fillFromCompo, lineKey, planFor, sanitizeHeals, stampVersions,
  type HealLine, type HealPerson, type RaidHeals,
} from "./heals";
import { healLines, MAX_HEAL_BYTES, type GroupExportHeals } from "./addon";

/** Ligne de plan pour le perso `key` (prêtre par défaut). */
const L = (key: string, over: Partial<HealLine> = {}): HealLine =>
  ({ characterId: key, guest: null, cls: "Priest", tanks: [], groups: [], dispels: [], note: "", dispelOnly: false, ...over });
/** Joueur de la compo (soigneur par défaut). */
const P = (key: string, cls: string, role: HealPerson["role"] = "Heal"): HealPerson =>
  ({ key, characterId: key, guest: null, name: key, cls, spec: "", role, group: null });

describe("plan des soins (modèle)", () => {
  it("dissipations par classe", () => {
    expect(canDispel("Priest", "disease")).toBe(true);
    expect(canDispel("Priest", "curse")).toBe(false);
    expect(canDispel("Mage", "curse")).toBe(true);
    expect(canDispel("Warrior", "magic")).toBe(false);
    expect(canDispel("Paladin", "poison")).toBe(true);
    expect(canDispel("Druid", "magic")).toBe(false);
    expect(canDispel("Shaman", "disease")).toBe(true);
  });

  it("clé d'une ligne : le perso, sinon l'invité", () => {
    expect(lineKey({ characterId: "c1", guest: null })).toBe("c1");
    expect(lineKey({ characterId: null, guest: "Bob" })).toBe("guest:Bob");
  });

  it("plan d'un boss : le sien, sinon la base", () => {
    const h: RaidHeals = { base: { lines: [L("a")], version: 1 }, bosses: [{ name: "Bandalar", plan: { lines: [L("b")], version: 2 } }], updatedAt: null };
    expect(planFor(h, "bandalar").own).toBe(true);
    expect(planFor(h, "Ancient of Decay")).toEqual({ plan: h.base, own: false });
    expect(planFor(h, null).own).toBe(false);
  });

  it("compte « Assignés » : présents seulement, absent signalé", () => {
    const plan = { version: 0, lines: [L("a", { tanks: ["t1"], groups: [2], dispels: ["magic"] }), L("x", { tanks: ["t1"], groups: [2] })] };
    const c = coverage(plan, new Set(["a", "t1"]), ["t1", "t2"], 4);
    expect(c.tanks.t1).toEqual({ n: 1, absent: true });
    expect(c.tanks.t2).toEqual({ n: 0, absent: false });
    expect(c.groups[2]).toEqual({ n: 1, absent: true });
    expect(c.groups[4]).toEqual({ n: 0, absent: false });
    expect(c.dispels.magic.n).toBe(1);
    expect(c.dispels.curse).toEqual({ n: 0, absent: false });
    expect(absentKeys(plan, new Set(["a"]))).toEqual(["x"]);
  });

  it("remplir d'après la compo : prêtres et paladins sur les tanks, druides et chamans sur les groupes, chaque dissipation couverte", () => {
    const lines = fillFromCompo([P("pr", "Priest"), P("pa", "Paladin"), P("dr", "Druid"), P("sh", "Shaman"), P("wa", "Warrior", "Tank")], ["wa"], 4);
    const by = (k: string) => lines.find(l => lineKey(l) === k)!;
    expect(by("pr").tanks).toEqual(["wa"]);
    expect(by("pa").tanks).toEqual(["wa"]);
    expect([...by("dr").groups, ...by("sh").groups].sort()).toEqual([1, 2, 3, 4]);
    for (const d of DISPELS) expect(lines.some(l => l.dispels.includes(d))).toBe(true);
    for (const l of lines) for (const d of l.dispels) expect(canDispel(l.cls, d)).toBe(true);
    expect(lines.find(l => lineKey(l) === "wa")).toBeUndefined();
    expect(by("pr")).toMatchObject({ note: "", dispelOnly: false });
  });

  it("remplir : plus de druides et chamans que de groupes, chacun en a un (le moins couvert)", () => {
    const lines = fillFromCompo(["a", "b", "c", "d", "e", "f"].map(k => P(k, "Druid")), [], 4);
    for (const l of lines) expect(l.groups.length).toBeGreaterThan(0);
    expect([...new Set(lines.flatMap(l => l.groups))].sort()).toEqual([1, 2, 3, 4]);
  });

  it("remplir : un invité Discord soigneur garde son nom d'inscription", () => {
    const guest: HealPerson = { key: "guest:Bob", characterId: null, guest: "Bob", name: "Bob", cls: "Druid", spec: "", role: "Heal", group: 2 };
    const lines = fillFromCompo([guest], [], 2);
    expect(lines[0]).toMatchObject({ characterId: null, guest: "Bob", cls: "Druid" });
  });

  it("bornes et nettoyage", () => {
    const s = sanitizeHeals({ base: { version: 0, lines: [L("m", { cls: "Mage", dispels: ["magic", "curse", "curse"], groups: [0, 3, 9, 3], note: "x".repeat(200) })] }, bosses: [], updatedAt: null });
    expect(s.base.lines[0]!).toMatchObject({ dispels: ["curse"], groups: [3] });
    expect(s.base.lines[0]!.note).toHaveLength(120);
    const many = sanitizeHeals({ base: { version: 0, lines: Array.from({ length: 30 }, (_, i) => L(`p${i}`)) },
      bosses: Array.from({ length: 35 }, (_, i) => ({ name: `Boss ${i}`, plan: { version: 0, lines: [L("a", { tanks: ["1", "2", "3", "4", "5", "6", "7"] })] } })), updatedAt: null });
    expect(many.base.lines).toHaveLength(24);
    expect(many.bosses).toHaveLength(30);
    expect(many.bosses[0]!.plan.lines[0]!.tanks).toHaveLength(6);
    // Deux lignes du même joueur dans un plan : la première reste ; deux plans du même boss : le premier reste
    const dup = sanitizeHeals({ base: { version: 0, lines: [L("a", { groups: [1] }), L("a", { groups: [2] })] },
      bosses: [{ name: "Bandalar", plan: { version: 0, lines: [] } }, { name: "bandalar", plan: { version: 0, lines: [] } }], updatedAt: null });
    expect(dup.base.lines).toEqual([L("a", { groups: [1] })]);
    expect(dup.bosses).toHaveLength(1);
  });

  it("versions : seuls les plans changés prennent l'heure", () => {
    const prev: RaidHeals = { base: { lines: [L("a")], version: 5 }, bosses: [{ name: "Bandalar", plan: { lines: [L("b")], version: 6 } }], updatedAt: null };
    const next = structuredClone(prev);
    next.bosses[0]!.plan.lines[0]!.groups = [1];
    next.bosses.push({ name: "Ancient of Decay", plan: { lines: [L("c")], version: 0 } });
    const out = stampVersions(prev, next, 99);
    expect(out.base.version).toBe(5);
    expect(out.bosses[0]!.plan.version).toBe(99);
    expect(out.bosses[1]!.plan.version).toBe(99);
    // Même contenu, clés dans un autre ordre (Postgres range les clés d'un jsonb à sa façon) : inchangé
    const reordered = structuredClone(prev);
    reordered.base.lines = reordered.base.lines.map(l => Object.fromEntries(Object.entries(l).reverse()) as HealLine);
    expect(stampVersions(prev, reordered, 99).base.version).toBe(5);
    // Version envoyée par le client ignorée : un plan inchangé garde celle du serveur
    const forged = structuredClone(prev);
    forged.base.version = 1000;
    expect(stampVersions(prev, forged, 99).base.version).toBe(5);
  });
});

const bytes = (l: string) => new TextEncoder().encode(l).length + 1; // octets UTF-8, saut de ligne compris

describe("plan des soins : lignes G et A du bloc FRG", () => {
  it("lignes G et A", () => {
    const lines = healLines([{ id: "R1", at: 10, heals: { plans: [{ n: 0, boss: "", encounterId: null, npcIds: [], version: 7, lines: [
      { name: "Nyssaël", tanks: ["Brakka Poutre"], groups: [1, 3], dispels: ["disease", "magic"], dispelOnly: false, note: "Bouclier; avant | le pull" },
      { name: "a;b|c", tanks: [], groups: [], dispels: ["curse"], dispelOnly: true, note: "" }] }] } }]);
    expect(lines).toEqual(["G;R1;0;;;;7", "A;R1;0;Nyssaël;Brakka;1,3;md;;Bouclier  avant   le pull", "A;R1;0;a;;;c;d;"]);
  });

  it("plan propre : boss, rencontre et PNJ ; tanks sans doublon dans l'ordre donné", () => {
    const lines = healLines([{ id: "R1", at: 10, heals: { plans: [{ n: 1, boss: "Ragnaros", encounterId: 672, npcIds: [11502, 12], version: 9, lines: [
      { name: "Lysia", tanks: ["Odran", "Brakka", "Odran"], groups: [], dispels: [], dispelOnly: false, note: "" }] }] } }]);
    expect(lines).toEqual(["G;R1;1;Ragnaros;672;11502,12;9", "A;R1;1;Lysia;Odran,Brakka;;;;"]);
  });

  it("sans plan : rien", () => {
    expect(healLines([{ id: "R1", at: 10 }, { id: "R2", at: 20, heals: { plans: [] } }])).toEqual([]);
  });

  it("budget : les raids les plus lointains perdent leur plan d'abord", () => {
    const big = (id: string, at: number): { id: string; at: number; heals: GroupExportHeals } => ({ id, at, heals: { plans: Array.from({ length: 14 }, (_, n) => ({ n, boss: n ? `Boss ${n}` : "", encounterId: null, npcIds: [], version: 1,
      lines: Array.from({ length: 24 }, (_, i) => ({ name: `Soigneur${i}`, tanks: ["Tank1", "Tank2"], groups: [1, 2], dispels: DISPELS.slice(), dispelOnly: false, note: "é".repeat(120) })) })) } });
    const small = (id: string, at: number) => ({ id, at, heals: { plans: [{ n: 0, boss: "", encounterId: null, npcIds: [], version: 1, lines: [] }] } });
    expect(MAX_HEAL_BYTES).toBe(12_000);
    const out = healLines([big("LOIN", 200), small("PETIT", 50), big("PROCHE", 100)]);
    expect(out.reduce((n, l) => n + bytes(l), 0)).toBeLessThanOrEqual(12_000);
    expect(out[0]).toBe("G;PETIT;0;;;;1");
    expect(out.some(l => l.startsWith("G;LOIN;"))).toBe(false);
    // Le raid le plus proche qui ne tient pas entier garde sa base et ses premiers plans propres
    expect(out).toContain("G;PROCHE;0;;;;1");
    expect(out.some(l => l.startsWith("G;PROCHE;13;"))).toBe(false);
  });
});
