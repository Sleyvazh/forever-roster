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

describe("Roster (WoW Retail) retiré", () => {
  it("un seul site : pas d'autre adresse, même avec RETAIL_ORIGIN encore dans le .env", async () => {
    const r = await env.app.inject({ method: "GET", url: "/api/site", headers: { host: "app.test" } });
    expect(r.json()).toMatchObject({ game: "forever", name: "Forever Roster" });
    expect(r.json()).not.toHaveProperty("other");
  });
  it("plus d'import des persos par Battle.net ; la connexion Battle.net reste", async () => {
    const s = await signedIn(env, "AllegeBnet");
    expect((await s.c.post("/api/auth/battlenet/import", {})).statusCode).toBe(404);
    expect((await s.c.get("/api/battlenet/import")).statusCode).toBe(404);
    const start = await env.app.inject({ method: "GET", url: "/api/auth/battlenet/start" });
    expect(start.statusCode).toBe(302);
    expect(start.headers.location).toContain("https://oauth.bnet.test/authorize");
    expect(start.headers.location).toContain("scope=openid&");
  });
});
