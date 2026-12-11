import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { gameItems } from "../src/db/schema";
import { setup, signedIn, type TestEnv } from "./helpers";

/**
 * Stats « à confirmer » dans la route du module BiS : la table `RAID_ITEMS_WEB` (vide dans le code tant que la tâche du
 * lundi ne l'a pas remplie) est remplacée ici par deux casques : l'un qu'aucune base n'a, l'autre déjà dans `game_items`.
 */
const { REF, helm } = vi.hoisted(() => {
  const REF = "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot";
  const helm = (id: number, name: string) => ({
    id, name, quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 1, details: { stats: [[3, 30]] }, site: "CoachCarry", ref: REF,
  });
  return { REF, helm };
});
vi.mock("@forever/game-data", async orig => ({
  ...(await orig<typeof import("@forever/game-data")>()),
  RAID_ITEMS_WEB: [helm(990301, "Web Only Helm"), helm(990302, "Already Known Helm"), { ...helm(990303, "Web Plate Helm"), subclassId: 4 }],
}));

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
  await env.app.ctx.db.insert(gameItems).values({
    id: 990302, name: "Already Known Helm", quality: 4, itemLevel: 70, reqLevel: 60, kind: "", origin: "forever", classId: 4, subclassId: 2, inventoryType: 1, details: { stats: [[3, 25]] },
  });
});
afterAll(async () => { await env.close(); });

describe("stats externes à confirmer, dans la route", () => {
  it("ajoutées seulement si aucune base n'a l'objet ; la base l'emporte", async () => {
    const { c } = await signedIn(env, "Confirmeur");
    const items = (await c.get("/api/bis/druid-feral-cat/items")).json().items as { id: number; web?: unknown; seen: boolean; details: { stats?: unknown } }[];
    expect(items.find(i => i.id === 990301)).toMatchObject({ seen: false, web: { site: "CoachCarry", ref: REF } });
    const known = items.filter(i => i.id === 990302);
    expect(known).toHaveLength(1);
    expect(known[0]!.web).toBeUndefined();
    expect(known[0]!.details.stats).toEqual([[3, 25]]);
    // Plaques : le druide ne les porte pas
    expect(items.some(i => i.id === 990303)).toBe(false);
  });
});
