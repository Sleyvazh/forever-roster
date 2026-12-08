import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, signedIn, type TestEnv } from "./helpers";

/**
 * Allègement (08/12/2026, « gestion de guilde avant tout ») : les quêtes de guilde, la Course au 60 et Roster (WoW
 * Retail) ne sont plus servis. La connexion Battle.net reste.
 */

let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });

async function guild() {
  const chef = await signedIn(env, "AllegeChef");
  const g = (await chef.c.post("/api/groups", { name: "Allégée" })).json().group as { id: string };
  return { chef, g };
}

describe("quêtes de guilde retirées", () => {
  it("plus de route des quêtes", async () => {
    const { chef, g } = await guild();
    expect((await chef.c.get(`/api/groups/${g.id}/quests`)).statusCode).toBe(404);
  });
});

describe("Course au 60 retirée", () => {
  it("plus de route de la course, plus de bloc course sur l'Accueil", async () => {
    const { chef, g } = await guild();
    expect((await chef.c.get(`/api/groups/${g.id}/guild/race`)).statusCode).toBe(404);
    const home = await chef.c.get(`/api/groups/${g.id}/home`);
    expect(home.statusCode).toBe(200);
    expect(home.json()).not.toHaveProperty("race");
  });
});
