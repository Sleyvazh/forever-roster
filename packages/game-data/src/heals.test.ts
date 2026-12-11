import { describe, expect, it } from "vitest";
import {
  absentKeys, canDispel, coverage, DISPELS, fillFromCompo, groupsForSize, lineKey, planFor, sanitizeHeals, stampVersions,
  type HealLine, type HealPerson, type RaidHeals,
} from "./heals";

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

  it("nombre de groupes selon le format", () => {
    expect(groupsForSize(10)).toBe(2);
    expect(groupsForSize(20)).toBe(4);
    expect(groupsForSize(40)).toBe(8);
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
    // Version envoyée par le client ignorée : un plan inchangé garde celle du serveur
    const forged = structuredClone(prev);
    forged.base.version = 1000;
    expect(stampVersions(prev, forged, 99).base.version).toBe(5);
  });
});
