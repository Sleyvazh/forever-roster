import { JOURNAL_SHEETS } from "@forever/game-data";
import { describe, expect, it } from "vitest";
import { BOSS_MARGIN, PLAN_SIDE, planCrop, tilesInFrame } from "./journalMap";

/**
 * Le fond d'un plan sur le site est le même recadrage que dans l'addon. Vecteurs partagés : mêmes entrées et mêmes nombres que
 * addon/tests/wow_sim.lua (section « 0b. Vecteurs partagés avec le site », contre JM.Draw / JM.Point / JP.DrawBackground). La vraie
 * feuille d'Onyxia (771 × 636), le carré de 250 px du plan, trois cadres : large, haut, collé aux bords de la feuille.
 * `image` : la fenêtre du cadre dans le carré ; `sheet` : toute la feuille dans le carré ; `boss` : sa place, tenue à 11 px des bords.
 * Rien n'est arrondi d'un côté ni de l'autre : égalité à 0,001 px près.
 */
const ONYXIA = { w: 771, h: 636 };
const SHARED = [
  { name: "large", frame: { x: 100, y: 300, w: 600, h: 200 }, boss: { x: 250, y: 350 },
    image: [0, 90.6291, 250, 68.7419], sheet: [-41.6667, -12.4838, 416.6667, 343.7095], at: [62.5, 107.8146] },
  { name: "haut", frame: { x: 500, y: 100, w: 349, h: 572 }, boss: { x: 650, y: 380 },
    image: [32.5437, 0, 184.9127, 250], sheet: [-232.3742, -43.7063, 529.8357, 437.0629], at: [112.019, 122.3776] },
  { name: "bord", frame: { x: 700, y: 700, w: 300, h: 300 }, boss: { x: 1000, y: 1000 },
    image: [0, 21.8872, 250, 206.2257], sheet: [-583.3333, -459.3061, 833.3333, 687.4189], at: [239, 228.1128] },
];
const close = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThan(0.001);

describe("planCrop : le recadrage du fond d'un plan, comme l'addon", () => {
  it("carré de 250 px, marge du boss de 11 px (ceux de l'addon)", () => {
    expect(PLAN_SIDE).toBe(250);
    expect(BOSS_MARGIN).toBe(11);
  });
  for (const v of SHARED) {
    it(`vecteur partagé « ${v.name} »`, () => {
      const c = planCrop(ONYXIA, v.frame, v.boss);
      [c.image.x, c.image.y, c.image.w, c.image.h].forEach((n, i) => close(n, v.image[i]!));
      [c.sheet.x, c.sheet.y, c.sheet.w, c.sheet.h].forEach((n, i) => close(n, v.sheet[i]!));
      close(c.boss.x, v.at[0]!);
      close(c.boss.y, v.at[1]!);
    });
  }
  it("un autre côté : tout suit à l'échelle, la marge reste en pixels", () => {
    const c = planCrop(ONYXIA, SHARED[2]!.frame, SHARED[2]!.boss, 500);
    close(c.image.h, 2 * 206.2257);
    close(c.boss.x, 500 - BOSS_MARGIN);
  });
});

describe("tilesInFrame : les tuiles qui touchent la fenêtre d'un cadre, comme l'addon", () => {
  const ony = JOURNAL_SHEETS.ony![0]!;
  it("cadre « large » sur la vraie feuille d'Onyxia : des tuiles, toutes dans la fenêtre", () => {
    const got = tilesInFrame(ony, SHARED[0]!.frame);
    expect(got.length).toBeGreaterThan(0);
    expect(got.every(t => ony.tiles.includes(t))).toBe(true);
  });
  it("cadre sur une partie vide de la feuille (bas gauche d'Onyxia) : aucune tuile, donc fond uni et boss au centre", () => {
    expect(tilesInFrame(ony, { x: 0, y: 420, w: 150, h: 580 })).toEqual([]); // 0–116 × 267–636 px : sous 213048 et 213049, à gauche de 213047
  });
  it("un cadre qui ne fait que toucher le bord d'une tuile ne la prend pas (intersection d'aire nulle)", () => {
    const sheet = { w: 512, h: 256, tiles: [{ file: 1, x: 0, y: 0, w: 256, h: 256 }, { file: 2, x: 256, y: 0, w: 256, h: 256 }] };
    expect(tilesInFrame(sheet, { x: 500, y: 0, w: 500, h: 1000 }).map(t => t.file)).toEqual([2]);
  });
});
