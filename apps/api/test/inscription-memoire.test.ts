import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildInternalApp } from "../src/internal";
import { assignCharacter } from "../src/lib/group-characters";
import { Client, signedIn, tokenFrom, setup, type TestEnv } from "./helpers";

/**
 * Le bot retient le dernier choix d'inscription (21/12/2026) : la route `choices` renvoie `last`, lu dans les
 * anciennes inscriptions du joueur (raid du même nom d'abord, sinon le plus récent de la guilde).
 */

let env: TestEnv;
let internal: FastifyInstance;
const SECRET = "secret-interne-de-test-assez-long-0123456789";
beforeAll(async () => { env = await setup(); internal = await buildInternalApp(env.app.ctx); await internal.ready(); });
afterAll(async () => { await internal.close(); await env.close(); });

const bot = (method: string, url: string, payload?: object) =>
  internal.inject({ method: method as "GET", url, headers: { authorization: `Bearer ${SECRET}` }, ...(payload ? { payload } : {}) });

async function linkDiscord(c: Client, id: string, name: string) {
  env.fetchMock.impl = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith("/api/oauth2/token")) return Response.json({ access_token: "at", token_type: "Bearer" });
    if (u.endsWith("/api/users/@me")) return Response.json({ id, username: name, global_name: name });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  const state = new URL((await c.post("/api/auth/discord/link")).json().url).searchParams.get("state")!;
  await c.get(`/api/auth/discord/callback?code=abc&state=${state}`);
}

let n = 0;
/** Une guilde liée à un salon, son officier, un membre au Discord lié avec un Druide et un Mage. */
async function world() {
  const k = ++n;
  const chef = `81000000000000${String(k).padStart(4, "0")}`, joueur = `82000000000000${String(k).padStart(4, "0")}`;
  const ids = { guildId: `91000000000000${String(k).padStart(4, "0")}`, channelId: `92000000000000${String(k).padStart(4, "0")}` };
  const gm = await signedIn(env, `ChefMemoire${k}`), p = await signedIn(env, `JoueurMemoire${k}`);
  const g = (await gm.c.post("/api/groups", { name: `Guilde mémoire ${k}` })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 5, expiresInHours: 24 })).json().invite;
  await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  await linkDiscord(gm.c, chef, "Chef");
  await linkDiscord(p.c, joueur, "Joueur");
  const druid = (await p.c.post("/api/characters", { name: `Tournicoti${k}`, race: "Tauren", cls: "Druid", spec1: "Feral Cat" })).json().character;
  const mage = (await p.c.post("/api/characters", { name: `Givrette${k}`, race: "Troll", cls: "Mage", spec1: "Frost" })).json().character;
  const { code } = (await gm.c.post(`/api/groups/${g.id}/discord/code`)).json();
  await bot("POST", "/internal/discord/bind", { code, ...ids, discordUserId: chef });
  /** Raid dans `days` jours (toujours à venir : le bot ferme les inscriptions 12 h après un raid). */
  const raid = async (name: string, days: number) =>
    (await bot("POST", "/internal/discord/raids", { ...ids, discordUserId: chef, name, scheduledAt: new Date(Date.now() + days * 86400e3).toISOString() })).json().raid.id as string;
  const signup = (raidId: string, body: object, who = joueur) => bot("POST", `/internal/discord/raids/${raidId}/signup`, { discordUserId: who, discordName: "Pseudo", ...body });
  const last = async (raidId: string, who = joueur) => {
    const res = await bot("GET", `/internal/discord/raids/${raidId}/choices?discordUserId=${who}`);
    if (res.statusCode !== 200) throw new Error(res.body);
    return res.json().last;
  };
  return { g, gm, p, druid, mage, raid, signup, last };
}

describe("dernier choix d'inscription (route choices)", () => {
  it("aucune inscription passée : last est nul", async () => {
    const w = await world();
    expect(await w.last(await w.raid("Hyjal Summit", 7))).toBeNull();
  });

  it("reprend le raid du même nom d'abord, sinon le plus récent de la guilde", async () => {
    const w = await world();
    expect((await w.signup(await w.raid("Hyjal Summit", 1), { status: "present", characterId: w.druid.id, spec: "Feral Bear" })).statusCode).toBe(200);
    expect((await w.signup(await w.raid("Onyxia", 2), { status: "late", characterId: w.mage.id, spec: "Frost" })).statusCode).toBe(200);
    // Le nom écrit autrement reste le même raid ; Onyxia, plus récent, ne l'emporte pas
    expect(await w.last(await w.raid("hyjal  summit", 7))).toEqual({ characterId: w.druid.id, cls: "Druid", spec: "Feral Bear" });
    // Aucun raid de ce nom : la dernière inscription de la guilde
    expect(await w.last(await w.raid("Barrow Deeps", 8))).toEqual({ characterId: w.mage.id, cls: "Mage", spec: "Frost" });
  });

  it("parmi les raids du même nom, le plus récent", async () => {
    const w = await world();
    await w.signup(await w.raid("Onyxia", 3), { status: "present", characterId: w.mage.id, spec: "Fire" });
    await w.signup(await w.raid("Onyxia", 2), { status: "present", characterId: w.mage.id, spec: "Frost" });
    expect((await w.last(await w.raid("Onyxia", 7))).spec).toBe("Fire");
  });

  it("un « Absent » sans perso ne compte pas", async () => {
    const w = await world();
    expect((await w.signup(await w.raid("Onyxia", 1), { status: "absent" })).statusCode).toBe(200);
    expect(await w.last(await w.raid("Onyxia", 7))).toBeNull();
  });

  it("perso rangé dans une autre guilde ou supprimé : le choix suivant, sinon rien", async () => {
    const w = await world();
    await w.signup(await w.raid("Hyjal Summit", 1), { status: "present", characterId: w.druid.id, spec: "Feral Bear" });
    await w.signup(await w.raid("Onyxia", 2), { status: "present", characterId: w.mage.id, spec: "Frost" });
    const next = await w.raid("Hyjal Summit", 7);
    // Le Druide part dans une autre guilde du joueur : il n'est plus proposé ici
    const other = (await w.p.c.post("/api/groups", { name: `Autre guilde ${n}` })).json().group;
    await assignCharacter(env.app.ctx.db, other.id, w.druid.id, w.p.user.id);
    expect(await w.last(next)).toEqual({ characterId: w.mage.id, cls: "Mage", spec: "Frost" });
    expect((await w.p.c.del(`/api/characters/${w.mage.id}`)).statusCode).toBe(200);
    expect(await w.last(next)).toBeNull();
  });

  it("déjà inscrit à ce raid : last est nul, le choix du raid suffit", async () => {
    const w = await world();
    await w.signup(await w.raid("Onyxia", 1), { status: "present", characterId: w.mage.id, spec: "Frost" });
    const next = await w.raid("Onyxia", 7);
    await w.signup(next, { status: "present", characterId: w.druid.id, spec: "Balance" });
    expect(await w.last(next)).toBeNull();
    // Absent sans perso sur ce raid : la mémoire reste proposée
    const third = await w.raid("Onyxia", 9);
    await w.signup(third, { status: "absent" });
    expect(await w.last(third)).toEqual({ characterId: w.druid.id, cls: "Druid", spec: "Balance" });
  });

  it("sans compte : la classe et la spé de sa dernière inscription libre, par Discord", async () => {
    const w = await world();
    const libre = "830000000000000001";
    expect((await w.signup(await w.raid("Onyxia", 1), { status: "present", cls: "Mage", spec: "Frost" }, libre)).statusCode).toBe(200);
    const next = await w.raid("Onyxia", 7);
    expect(await w.last(next, libre)).toEqual({ characterId: null, cls: "Mage", spec: "Frost" });
    expect(await w.last(next, "830000000000000002")).toBeNull();
    // L'inscription libre d'un autre ne devient pas la mémoire d'un membre
    expect(await w.last(next)).toBeNull();
  });
});
