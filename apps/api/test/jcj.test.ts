import { sealText } from "@forever/game-data";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { characterPvp, characterPvpGames, characters, groupCharacters, groupMembers } from "../src/db/schema";
import { applyPvp, PVP_KEEP_GAMES } from "../src/lib/pvp";
import { purgeOldData } from "../src/lib/purges";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/**
 * Suivi JcJ de la Taverne (01/01/2027) : un officier l'ouvre, chaque joueur l'active pour lui. Rien n'est gardé sans ces deux
 * accords ; privé d'office ; arrêter efface tout. Noms fictifs.
 */
let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });
const db = () => env.app.ctx.db;

const PROFS = { prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 };
const T = 1798900000;
const PR = "PR;1;5;5850;14;14;750,1650,2700,3900,5250,6750,8400,10200,12150,14250,16600,19100,21750,24750";
const SUMMARY = [PR, `PU;1;5:${T}:12`, "PB;1;1;489:20:10:0,529:4:7:1,999:1:0:0", "PM;999;Combe des Vents"];
const game = (at: number, r = "w", points: number | "" = 100) => `PG;${at};1;489;${r};840;300;${points};412;3;1;42000;0;0`;
const frc = (name: string, cls: string, lines: string[]) =>
  sealText([`FRC;2;${name};Forever EU;${cls};Undead;60;Horde;1790000000;1.14.0`, ...lines, `END;${lines.length}`].join("\n"));

type Client = Awaited<ReturnType<typeof signedIn>>["c"];
/** Guilde à la Taverne allumée : un officier (Greta, mage) et un membre (Pikou, voleur). */
async function guild(name: string) {
  const gm = await signedIn(env, `${name}Chef`), p = await signedIn(env, `${name}Membre`);
  const g = (await gm.c.post("/api/groups", { name })).json().group as { id: string };
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 3, expiresInHours: 24 })).json().invite;
  await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const make = async (c: Client, n: string, cls: string) => {
    const ch = (await c.post("/api/characters", { name: n, race: "Undead", cls, spec1: cls === "Mage" ? "Frost" : "Combat", professions: PROFS })).json().character as { id: string; name: string };
    await c.put(`/api/groups/${g.id}/characters/${ch.id}`, { assigned: true, main: true });
    return ch;
  };
  const greta = await make(gm.c, `Greta${name}`, "Mage"), pikou = await make(p.c, `Pikou${name}`, "Rogue");
  await gm.c.put(`/api/groups/${g.id}/tavern`, { enabled: true });
  return { gm, p, g, greta, pikou, url: `/api/groups/${g.id}/pvp` };
}
const sync = (c: Client, ch: { name: string }, lines: string[]) =>
  c.post("/api/addon/import", { text: frc(ch.name, ch.name.startsWith("Greta") ? "MAGE" : "ROGUE", lines) });
const stored = async (id: string) => ({
  seasons: (await db().select().from(characterPvp).where(eq(characterPvp.characterId, id))).length,
  games: (await db().select().from(characterPvpGames).where(eq(characterPvpGames.characterId, id))).length,
});
const pv = async (c: Client, groupId: string) => ((await c.get(`/api/groups/${groupId}/addon-export`)).json().text as string).split("\n").find(l => l.startsWith("PV;")) ?? null;

describe("ouvrir, activer, arrêter", () => {
  it("fermé d'office ; un officier l'ouvre, Taverne allumée ; un joueur ne peut l'activer qu'une fois ouvert", async () => {
    const { gm, p, g, url } = await guild("Ouverture");
    expect((await p.c.get(url)).json()).toEqual({ tavern: true, open: false, canManage: false, me: { on: false, visible: false, lastSync: null }, characters: [] });
    expect((await p.c.put(url, { open: true })).statusCode).toBe(403);
    expect((await p.c.put(`${url}/me`, { on: true })).statusCode).toBe(409);
    await gm.c.put(`/api/groups/${g.id}/tavern`, { enabled: false });
    expect((await gm.c.put(url, { open: true })).statusCode).toBe(409);
    await gm.c.put(`/api/groups/${g.id}/tavern`, { enabled: true });
    expect((await gm.c.put(url, { open: true })).json()).toMatchObject({ open: true, canManage: true });
    expect((await p.c.put(`${url}/me`, { on: true })).json().me).toEqual({ on: true, visible: false, lastSync: null });
    // Journal : l'ouverture dans celui de la guilde ; l'activation dans celui du compte seulement
    const types = async (c: Client, path: string) => ((await c.get(path)).json().events as { type: string }[]).map(e => e.type);
    expect(await types(gm.c, `/api/groups/${g.id}/audit`)).toContain("group_pvp");
    expect(await types(gm.c, `/api/groups/${g.id}/audit`)).not.toContain("pvp_tracking");
    expect(await types(p.c, "/api/account/audit")).toContain("pvp_tracking");
    const out = await signedIn(env, "EtrangerJcj");
    expect((await out.c.get(url)).statusCode).toBe(404);
    expect((await out.c.put(`${url}/me`, { on: true })).statusCode).toBe(404);
  });

  it("rien n'est gardé sans l'accord du joueur ; ensuite résumé et parties, sans doublon", async () => {
    const { gm, p, pikou, greta, url } = await guild("Accord");
    await gm.c.put(url, { open: true });
    await sync(p.c, pikou, [...SUMMARY, game(T)]);
    expect(await stored(pikou.id)).toEqual({ seasons: 0, games: 0 });
    await p.c.put(`${url}/me`, { on: true });
    const res = (await sync(p.c, pikou, [...SUMMARY, game(T), game(T + 900, "l", 25)])).json().results[0];
    expect(res.message).toContain("2 parties JcJ");
    await sync(p.c, pikou, [PR.replace("5850", "5950"), game(T + 900, "l", 25), game(T + 1800, "q", "")]);
    expect(await stored(pikou.id)).toEqual({ seasons: 1, games: 3 });
    const v = (await p.c.get(`/api/characters/${pikou.id}/pvp`)).json();
    expect(v).toMatchObject({ open: true, on: true, visible: false, summary: { season: 1, level: 5, total: 5950, cap: 14, ups: [], maps: {} } });
    expect(v.games.map((x: { at: number; result: string; points: number | null }) => [x.at, x.result, x.points])).toEqual([[T + 1800, "q", null], [T + 900, "l", 25], [T, "w", 100]]);
    expect(v.games[0]).not.toHaveProperty("characterId");
    expect((await p.c.get(url)).json().me.lastSync).toBeTruthy();
    // L'officier n'a rien activé : rien pour Greta
    await sync(gm.c, greta, [...SUMMARY, game(T)]);
    expect(await stored(greta.id)).toEqual({ seasons: 0, games: 0 });
  });

  it("privé d'office : la guilde ne voit le perso qu'une fois la case cochée ; arrêter efface tout et cache à nouveau", async () => {
    const { gm, p, g, pikou, greta, url } = await guild("Prive");
    await gm.c.put(url, { open: true });
    await p.c.put(`${url}/me`, { on: true });
    await gm.c.put(`${url}/me`, { on: true, visible: true });
    await sync(p.c, pikou, [...SUMMARY, game(T)]);
    await sync(gm.c, greta, [PR.replace("PR;1;5;5850", "PR;1;3;3000"), "PB;1;0;489:2:1:0"]);
    const seen = async () => (await gm.c.get(url)).json().characters.map((c: { name: string }) => c.name);
    expect(await seen()).toEqual([greta.name]);
    const hidden = (await gm.c.get(`/api/characters/${pikou.id}/pvp`)).json();
    expect(hidden).toEqual({ group: null, open: false, on: false, visible: false, lastSync: null, summary: null, games: [] });
    await p.c.put(`${url}/me`, { visible: true });
    // Du plus haut rang au plus bas
    expect(await seen()).toEqual([pikou.name, greta.name]);
    expect((await gm.c.get(url)).json().characters[0]).toMatchObject({ level: 5, total: 5850, wins: 25, losses: 17, mine: false });
    expect((await gm.c.get(`/api/characters/${pikou.id}/pvp`)).json()).toMatchObject({ on: true, group: null, summary: { names: { 999: "Combe des Vents" }, left: 1 }, games: [{ at: T }] });
    const out = await signedIn(env, "EtrangerPrive");
    expect((await out.c.get(`/api/characters/${pikou.id}/pvp`)).statusCode).toBe(404);
    // Taverne coupée : plus rien à voir, mais rien n'est effacé
    await gm.c.put(`/api/groups/${g.id}/tavern`, { enabled: false });
    expect((await gm.c.get(`/api/characters/${pikou.id}/pvp`)).json().summary).toBeNull();
    expect(await stored(pikou.id)).toEqual({ seasons: 1, games: 1 });
    await gm.c.put(`/api/groups/${g.id}/tavern`, { enabled: true });
    expect((await p.c.put(`${url}/me`, { on: false })).json().me).toEqual({ on: false, visible: false, lastSync: null });
    expect(await stored(pikou.id)).toEqual({ seasons: 0, games: 0 });
    expect((await p.c.put(`${url}/me`, { on: true })).json().me.visible).toBe(false);
  });

  it("fermer pour la guilde retire les activations et efface les parties ; redire l'état ne change rien", async () => {
    const { gm, p, g, pikou, url } = await guild("Fermer");
    await gm.c.put(url, { open: true });
    await p.c.put(`${url}/me`, { on: true });
    await sync(p.c, pikou, [...SUMMARY, game(T)]);
    const since = async () => (await db().select({ s: groupMembers.pvpSince }).from(groupMembers).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, p.user.id))))[0]!.s;
    const before = await since();
    await gm.c.put(url, { open: true });
    await p.c.put(`${url}/me`, { on: true });
    expect(await since()).toEqual(before);
    await gm.c.put(url, { open: false });
    expect(await since()).toBeNull();
    expect(await stored(pikou.id)).toEqual({ seasons: 0, games: 0 });
  });
});

describe("échanges avec l'addon", () => {
  it("ligne PV : absente tant que c'est fermé ou la Taverne coupée, vide sans joueur, avec l'heure d'activation ensuite", async () => {
    const { gm, p, g, pikou, url } = await guild("Ligne");
    expect(await pv(p.c, g.id)).toBeNull();
    await gm.c.put(url, { open: true });
    expect(await pv(p.c, g.id)).toBe("PV;");
    await p.c.put(`${url}/me`, { on: true });
    expect(await pv(gm.c, g.id)).toMatch(new RegExp(`^PV;${pikou.name}:\\d{10}$`));
    await gm.c.put(`/api/groups/${g.id}/tavern`, { enabled: false });
    expect(await pv(p.c, g.id)).toBeNull();
  });

  it("au plus 2 000 parties par perso : les plus anciennes s'en vont", async () => {
    const { gm, p, pikou, url } = await guild("Limite");
    await gm.c.put(url, { open: true });
    await p.c.put(`${url}/me`, { on: true });
    const games = Array.from({ length: PVP_KEEP_GAMES + 5 }, (_, i) => ({ at: T + i, season: 1, map: 489, result: "w" as const, duration: null, wait: null, points: null, honor: null, kills: null, deaths: null, damage: null, healing: null, cap: false }));
    await applyPvp(db(), pikou.id, { summary: null, games });
    const kept = (await db().select({ at: characterPvpGames.at }).from(characterPvpGames).where(eq(characterPvpGames.characterId, pikou.id))).map(r => r.at);
    expect(kept.length).toBe(PVP_KEEP_GAMES);
    expect(Math.min(...kept)).toBe(T + 5);
  });
});

describe("perso qui n'est plus suivi", () => {
  it("retiré de la guilde : effacé à la purge ; les autres restent", async () => {
    const { gm, p, pikou, greta, url } = await guild("Purge");
    await gm.c.put(url, { open: true });
    for (const c of [gm.c, p.c]) await c.put(`${url}/me`, { on: true });
    await sync(p.c, pikou, [...SUMMARY, game(T)]);
    await sync(gm.c, greta, [...SUMMARY, game(T)]);
    await db().delete(groupCharacters).where(eq(groupCharacters.characterId, pikou.id));
    expect((await p.c.get(`/api/characters/${pikou.id}/pvp`)).json()).toMatchObject({ on: false, summary: null });
    expect((await purgeOldData(db())).pvp).toBe(1);
    expect(await stored(pikou.id)).toEqual({ seasons: 0, games: 0 });
    expect(await stored(greta.id)).toEqual({ seasons: 1, games: 1 });
  });

  it("fiche donnée à un autre joueur : les parties du donneur ne suivent pas", async () => {
    const { gm, p, g, pikou, url } = await guild("Don");
    await gm.c.put(url, { open: true });
    for (const c of [gm.c, p.c]) await c.put(`${url}/me`, { on: true });
    await sync(p.c, pikou, [...SUMMARY, game(T)]);
    const { giveFiche } = await import("../src/lib/fiche-transfer");
    await giveFiche(db(), g.id, pikou.id, gm.user.id, { id: p.user.id, displayName: "x" }, { origin: "http://localhost" });
    expect((await db().select({ u: characters.userId }).from(characters).where(eq(characters.id, pikou.id)))[0]!.u).toBe(gm.user.id);
    expect(await stored(pikou.id)).toEqual({ seasons: 0, games: 0 });
  });
});
