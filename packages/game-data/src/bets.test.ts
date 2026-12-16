import { describe, expect, test } from "vitest";
import { BET_B, betBuy, betCost, betPrice, betSell, type BetBook } from "./bets";

const book0: BetBook = { yes: 0, no: 0, startPct: 50 };
const add = (b: BetBook, side: "yes" | "no", n: number): BetBook => ({ ...b, [side]: b[side] + n });

describe("prix", () => {
  test("cote de départ", () => {
    expect(betPrice(book0)).toBeCloseTo(0.5, 9);
    expect(betPrice({ yes: 0, no: 0, startPct: 80 })).toBeCloseTo(0.8, 9);
    expect(betPrice({ yes: 0, no: 0, startPct: 5 })).toBeCloseTo(0.05, 9);
  });
  test("acheter OUI fait monter OUI", () => {
    const r = betBuy(book0, "yes", 66)!;
    expect(r.shares).toBeGreaterThan(0);
    expect(betPrice(add(book0, "yes", r.shares))).toBeGreaterThan(0.5);
  });
  test("un coût exact est symétrique entre achat et revente", () => {
    const up = betCost(book0, "no", 40);
    expect(betCost(add(book0, "no", 40), "no", -40)).toBeCloseTo(-up, 9);
  });
});

describe("achat pour un budget", () => {
  test("budget trop petit : rien", () => {
    expect(betBuy(book0, "yes", 0)).toBeNull();
  });
  test("le plus grand nombre de parts dans le budget, coût arrondi au-dessus", () => {
    for (const budget of [1, 7, 66, 100, 999]) {
      const r = betBuy(book0, "yes", budget)!;
      expect(r.cost).toBe(Math.ceil(betCost(book0, "yes", r.shares) - 1e-9));
      expect(r.cost).toBeLessThanOrEqual(budget);
      expect(Math.ceil(betCost(book0, "yes", r.shares + 1) - 1e-9)).toBeGreaterThan(budget);
    }
  });
  test("revendre tout de suite rend au plus ce qu'on a payé", () => {
    const r = betBuy(book0, "yes", 150)!;
    const back = betSell(add(book0, "yes", r.shares), "yes", r.shares);
    expect(back).toBeLessThanOrEqual(r.cost);
    expect(back).toBeGreaterThanOrEqual(r.cost - 1);
  });
});

describe("la maison", () => {
  test("100 parts de chaque côté : le pot paie les 100 parts gagnantes", () => {
    const yes = Math.ceil(betCost(book0, "yes", 100));
    const no = Math.ceil(betCost(add(book0, "yes", 100), "no", 100));
    expect(yes + no).toBeGreaterThanOrEqual(100);
  });
  test("perte au plus b·ln 2 à 50 %", () => {
    // Tout le monde achète OUI et OUI gagne : la maison paie les parts moins ce qu'elle a reçu
    for (const n of [10, 100, 1000, 10_000]) {
      const paid = Math.ceil(betCost(book0, "yes", n));
      expect(n - paid).toBeLessThanOrEqual(BET_B * Math.LN2 + 1);
    }
  });
});
