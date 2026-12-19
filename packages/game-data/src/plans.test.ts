import { describe, expect, it } from "vitest";
import {
  copyPlan, EMPTY_PLANS, fillPlanFromCompo, PLAN_LIMITS, PLAN_ROLE_LETTER, PLAN_ROLES, sanitizePlans, stampPlanVersions,
  type BossPlan, type PlanPosition, type RaidPlans,
} from "./plans";

/** Position du plan (marqueur 1, rôle « tous » par défaut). */
const P = (marker: number, over: Partial<PlanPosition> = {}): PlanPosition =>
  ({ marker, name: `Position ${marker}`, role: "all", x: 500, y: 500, characterIds: [], ...over });
const plans = (bosses: BossPlan[]): RaidPlans => ({ bosses, updatedAt: null });

describe("plan de salle (modèle)", () => {
  it("constantes du design", () => {
    expect(PLAN_LIMITS).toEqual({ positions: 8, name: 24, characters: 10, templates: 20 });
    expect(PLAN_ROLES).toEqual(["tank", "melee", "ranged", "heal", "all"]);
    expect(PLAN_ROLE_LETTER).toEqual({ tank: "t", melee: "m", ranged: "r", heal: "h", all: "a" });
    expect(EMPTY_PLANS).toEqual({ bosses: [], updatedAt: null });
  });

  it("sanitizePlans : 8 positions au plus, un marqueur une seule fois, nom coupé à 24, 10 persos, x et y bornés à 0..1000", () => {
    const s = sanitizePlans(plans([{
      boss: "ony:onyxia", version: 3,
      positions: [
        P(1, { name: `  ${"é".repeat(30)}  `, x: -40, y: 1200.6, characterIds: Array.from({ length: 14 }, (_, i) => `c${i % 12}`) }),
        P(1, { name: "Doublon du marqueur 1" }),
        P(0), P(9), P(2.5),
        P(2, { role: "nimporte" as never, x: Number.NaN, y: 333.4 }),
        P(3), P(4), P(5), P(6), P(7), P(8),
      ],
    }]));
    const b = s.bosses[0]!;
    expect(b.version).toBe(3);
    expect(b.positions.map(p => p.marker)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(b.positions[0]!.name).toBe("é".repeat(24));
    expect(b.positions[0]).toMatchObject({ x: 0, y: 1000 });
    expect(b.positions[0]!.characterIds).toEqual(["c0", "c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9"]);
    // Rôle inconnu : « tous » ; coordonnée illisible : le centre
    expect(b.positions[1]).toMatchObject({ marker: 2, role: "all", x: 500, y: 333 });
    // Plus de 8 positions valides : les suivantes sont écartées
    const many = sanitizePlans(plans([{ boss: "ony:onyxia", version: 0, positions: [1, 2, 3, 4, 5, 6, 7, 8].map(m => P(m)) }]));
    expect(many.bosses[0]!.positions).toHaveLength(PLAN_LIMITS.positions);
  });

  it("sanitizePlans : un boss une seule fois, clé vide écartée", () => {
    const s = sanitizePlans(plans([
      { boss: " ony:onyxia ", version: 1, positions: [P(1)] },
      { boss: "ony:onyxia", version: 2, positions: [P(2)] },
      { boss: "  ", version: 0, positions: [P(3)] },
    ]));
    expect(s.bosses.map(b => [b.boss, b.positions[0]!.marker])).toEqual([["ony:onyxia", 1]]);
  });

  it("stampPlanVersions ne touche pas la version d'un plan inchangé", () => {
    const prev = plans([
      { boss: "ony:onyxia", version: 100, positions: [P(1, { characterIds: ["a"] })] },
      { boss: "bd:chillhowl", version: 200, positions: [P(2)] },
    ]);
    const next = plans([
      // Même contenu (clés dans un autre ordre, comme Postgres les rend)
      { boss: "ony:onyxia", version: 0, positions: [{ characterIds: ["a"], y: 500, x: 500, role: "all", name: "Position 1", marker: 1 }] },
      { boss: "bd:chillhowl", version: 0, positions: [P(2, { x: 10 })] },
      { boss: "bd:del lynar songwood", version: 0, positions: [P(3)] },
    ]);
    const s = stampPlanVersions(prev, next, 999);
    expect(s.bosses.map(b => [b.boss, b.version])).toEqual([["ony:onyxia", 100], ["bd:chillhowl", 999], ["bd:del lynar songwood", 999]]);
  });

  it("fillPlanFromCompo : un mage va en Distance, un guerrier DPS en Mêlée, sans position de son rôle → Tous", () => {
    const plan: BossPlan = { boss: "ony:onyxia", version: 5, positions: [
      P(1, { role: "tank", characterIds: ["ancien"] }), P(2, { role: "melee" }), P(3, { role: "ranged" }), P(4, { role: "all" }), P(5, { role: "all" }),
    ] };
    const out = fillPlanFromCompo(plan, [
      { characterId: "gorrak", role: "tank", dps: null },
      { characterId: "orvane", role: "dps", dps: "caster" },
      { characterId: "pikou", role: "dps", dps: "ranged" },
      { characterId: "brakka", role: "dps", dps: "melee" },
      { characterId: "ysalis", role: "heal", dps: null },
      { characterId: "inconnu", role: null, dps: null },
    ]);
    const ids = (m: number) => out.positions.find(p => p.marker === m)!.characterIds;
    expect(ids(1)).toEqual(["gorrak"]);
    expect(ids(2)).toEqual(["brakka"]);
    expect(ids(3)).toEqual(["orvane", "pikou"]);
    // Pas de position Soins : la première position « Tous »
    expect(ids(4)).toEqual(["ysalis", "inconnu"]);
    expect(ids(5)).toEqual([]);
    expect(out.version).toBe(5);
    // Sans position de son rôle ni « Tous » : personne n'est placé ailleurs
    const tanksOnly = fillPlanFromCompo({ boss: "x", version: 0, positions: [P(1, { role: "tank" })] }, [{ characterId: "brakka", role: "dps", dps: "melee" }]);
    expect(tanksOnly.positions[0]!.characterIds).toEqual([]);
  });

  it("fillPlanFromCompo : une position pleine (10 persos) passe à la suivante du même rôle", () => {
    const plan: BossPlan = { boss: "x", version: 0, positions: [P(1, { role: "ranged" }), P(2, { role: "ranged" })] };
    const people = Array.from({ length: 12 }, (_, i) => ({ characterId: `m${i}`, role: "dps" as const, dps: "caster" as const }));
    const out = fillPlanFromCompo(plan, people);
    expect(out.positions[0]!.characterIds).toHaveLength(10);
    expect(out.positions[1]!.characterIds).toEqual(["m10", "m11"]);
  });

  it("copyPlan : les positions et les joueurs recopiés sur d'autres boss, la version de la cible gardée, la source intacte", () => {
    const src = plans([
      { boss: "hyjal:bandalar", version: 10, positions: [P(1, { role: "tank", characterIds: ["gorrak"] }), P(4, { characterIds: ["orvane", "pikou"] })] },
      { boss: "hyjal:ancient of decay", version: 20, positions: [P(8)] },
    ]);
    const out = copyPlan(src, "hyjal:bandalar", ["hyjal:ancient of decay", "hyjal:nemesis", "hyjal:bandalar"]);
    const of = (k: string) => out.bosses.find(b => b.boss === k)!;
    expect(of("hyjal:ancient of decay")).toEqual({ boss: "hyjal:ancient of decay", version: 20, positions: src.bosses[0]!.positions });
    expect(of("hyjal:nemesis")).toEqual({ boss: "hyjal:nemesis", version: 0, positions: src.bosses[0]!.positions });
    expect(of("hyjal:bandalar")).toEqual(src.bosses[0]);
    expect(out.bosses).toHaveLength(3);
    // Copie profonde : changer la copie ne change pas la source
    of("hyjal:nemesis").positions[0]!.characterIds.push("vex");
    expect(src.bosses[0]!.positions[0]!.characterIds).toEqual(["gorrak"]);
    // Source sans plan : rien ne change
    expect(copyPlan(src, "hyjal:inconnu", ["hyjal:nemesis"])).toBe(src);
  });
});
