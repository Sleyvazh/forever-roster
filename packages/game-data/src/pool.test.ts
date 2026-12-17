import { describe, expect, test } from "vitest";
import { GOLD, poolEstimate, poolOdds, poolPayouts, poolTotals, type PoolStake } from "./pool";

const po = (n: number) => n * GOLD.copperPerGold;
// Pot de la maquette : 210 po sur OUI, 130 po sur NON
const stakes: PoolStake[] = [
  { userId: "francis", side: "yes", amount: po(60) },
  { userId: "tournicoti", side: "yes", amount: po(50) },
  { userId: "korhion", side: "yes", amount: po(100) },
  { userId: "george", side: "no", amount: po(40) },
  { userId: "pahpool", side: "no", amount: po(25) },
  { userId: "semoule", side: "no", amount: po(65) },
];

describe("pot commun", () => {
  test("totaux et cotes", () => {
    const t = poolTotals(stakes);
    expect(t).toEqual({ yes: po(210), no: po(130), pot: po(340) });
    const o = poolOdds(t);
    expect(o.yes).toBeCloseTo(340 / 210, 9);
    expect(o.no).toBeCloseTo(340 / 130, 9);
  });

  test("côté vide : pas de cote", () => {
    expect(poolOdds(poolTotals([{ userId: "a", side: "yes", amount: po(10) }]))).toEqual({ yes: 1, no: null });
    expect(poolOdds(poolTotals([]))).toEqual({ yes: null, no: null });
  });

  test("estimation d'une mise : gain si ce côté gagne et cote après", () => {
    const e = poolEstimate(stakes, "yes", po(25));
    expect(e.gain).toBe(388_297); // floor(250 000 × 3 650 000 / 2 350 000) : 38 po 82 pa 97 pc
    expect(e.oddsAfter).toBeCloseTo(365 / 235, 9);
    // Côté vide : la mise récupère tout le pot
    expect(poolEstimate([{ userId: "a", side: "no", amount: po(10) }], "yes", po(5)).gain).toBe(po(15));
  });

  test("OUI gagne : chacun reçoit sa part du pot, arrondie au cuivre inférieur", () => {
    const r = poolPayouts(stakes, "yes");
    expect(r.refunded).toBe(false);
    expect(r.payouts.get("francis")).toBe(971_428); // floor(600 000 × 3 400 000 / 2 100 000)
    expect(r.payouts.has("george")).toBe(false);
    const paid = [...r.payouts.values()].reduce((a, b) => a + b, 0);
    expect(paid + r.kept).toBe(po(340));
    expect(r.kept).toBeGreaterThanOrEqual(0);
    expect(r.kept).toBeLessThan(3);
  });

  test("personne du côté gagnant : tout le monde récupère ses mises", () => {
    const r = poolPayouts(stakes.filter(s => s.side === "no"), "yes");
    expect(r.refunded).toBe(true);
    expect(r.kept).toBe(0);
    expect(r.payouts.get("george")).toBe(po(40));
    expect(r.payouts.get("semoule")).toBe(po(65));
  });

  test("plusieurs mises d'un joueur, des deux côtés : seul son côté gagnant compte", () => {
    const s: PoolStake[] = [
      { userId: "a", side: "yes", amount: po(10) }, { userId: "a", side: "yes", amount: po(20) },
      { userId: "a", side: "no", amount: po(5) }, { userId: "b", side: "no", amount: po(65) },
    ];
    const r = poolPayouts(s, "yes");
    expect(r.payouts.get("a")).toBe(po(100)); // seul à OUI : tout le pot
    expect(r.payouts.has("b")).toBe(false);
    expect(r.kept).toBe(0);
  });

  test("pas de pot : rien à payer", () => {
    expect(poolPayouts([], "no")).toEqual({ payouts: new Map(), kept: 0, refunded: true });
  });

  test("gros montants : calcul exact", () => {
    const big: PoolStake[] = [{ userId: "a", side: "yes", amount: 999_999_999 }, { userId: "b", side: "no", amount: 999_999_997 }, { userId: "c", side: "yes", amount: 3 }];
    const r = poolPayouts(big, "yes");
    const pot = 999_999_999 + 999_999_997 + 3;
    expect(r.payouts.get("a")).toBe(Number(999_999_999n * BigInt(pot) / 1_000_000_002n));
    expect([...r.payouts.values()].reduce((x, y) => x + y, 0) + r.kept).toBe(pot);
  });
});
