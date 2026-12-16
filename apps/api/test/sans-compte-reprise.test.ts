import type { HealLine, RaidHeals } from "@forever/game-data";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditEvents, characters, groupCharacters, groupMembers, groups, guildPlayers, healTemplates, lootCorrections, outings, outingSignups, polls, pollVotes, raids,
  raidSignups, tavernBets, users,
} from "../src/db/schema";
import { buildInternalApp } from "../src/internal";
import { assignCharacter } from "../src/lib/group-characters";
import { frc, frl, HOUR as HOUR_S, m, NOW, paste, scene } from "./guild-helpers";
import { type Client, ORIGIN, setup, signedIn, type TestEnv } from "./helpers";

/**
 * Reprise automatique (16/12/2026) : le joueur lie à son vrai compte (Compte & sécurité) le Discord qu'un officier avait lié
 * à un compte sans connexion ; tout passe sur son compte. Et toute liaison de Discord rattache ses ✱. Noms inventés.
 */
let env: TestEnv;
let internal: FastifyInstance;
beforeAll(async () => { env = await setup(); internal = await buildInternalApp(env.app.ctx); await internal.ready(); });
afterAll(async () => { await internal.close(); await env.close(); });

const HOUR_MS = 3600e3;
const bot = (url: string, payload: object) =>
  internal.inject({ method: "POST", url, headers: { authorization: "Bearer secret-interne-de-test-assez-long-0123456789" }, payload });

function mockDiscord(id: string, username: string) {
  env.fetchMock.impl = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith("/api/oauth2/token")) return Response.json({ access_token: "at", token_type: "Bearer" });
    if (u.endsWith("/api/users/@me")) return Response.json({ id, username, global_name: username });
    return new Response("", { status: 404 });
  }) as typeof fetch;
}

/** Lie le compte Discord d'un joueur connecté (flux OAuth complet) ; rend l'adresse de retour. */
async function linkDiscord(c: Client, id: string, name: string) {
  mockDiscord(id, name);
  const start = await c.post("/api/auth/discord/link");
  const state = new URL(start.json().url).searchParams.get("state")!;
  const cb = await c.get(`/api/auth/discord/callback?code=abc&state=${state}`);
  return cb.headers.location as string;
}

let chan = 0;
/**
 * Une guilde liée à Discord et à sa liste du jeu : Gorrak (Guerrier 60) et son alt Gorrbank (Mage 12, même joueur de la
 * guilde) ; le Discord s'inscrit en ✱ Guerrier à un raid à venir, placé dans la compo.
 */
async function guildScene(name: string, discord: string, others: string[] = []) {
  const s = await scene(env, name, others);
  const db = env.app.ctx.db;
  const n = String(++chan).padStart(2, "0");
  await db.update(groups).set({ discordGuildId: `9300000000000000${n}`, discordChannelId: `9400000000000000${n}` }).where(eq(groups.id, s.g.id));
  const gorrak = m("Gorrak", 60), gorrbank = m("Gorrbank", 12, { cls: "MAGE" });
  await paste(s.owner, frl({ guild: name, at: NOW() - HOUR_S, members: [m("Kaeldra Brisevent", 60, { ri: 0 }), gorrak, gorrbank] }));
  const url = (p: string) => `/api/groups/${s.g.id}${p}`;
  const ok = (r: { statusCode: number; body: string }, code = 200) => expect(r.statusCode, r.body).toBe(code);
  ok(await s.owner.c.put(url("/guild/members/link"), { guids: [gorrak.guid, gorrbank.guid], to: "new" }));
  const newRaid = async (title: string) =>
    (await s.owner.c.post(url("/raids"), { name: title, scheduledAt: new Date(Date.now() + 48 * HOUR_MS).toISOString() })).json().raid as { id: string };
  const guest = async (raidId: string, cls = "Warrior", spec = "Protection") => {
    ok(await bot(`/internal/discord/raids/${raidId}/signup`, { discordUserId: discord, discordName: "Gorrak_77", status: "present", cls, spec }));
    return (await db.select().from(raidSignups).where(and(eq(raidSignups.raidId, raidId), eq(raidSignups.discordUserId, discord))))[0]!;
  };
  const raid = await newRaid("Molten Core");
  const signup = await guest(raid.id);
  await db.update(raids).set({ slots: [{ group: 1, pos: 1, signupId: signup.id }] }).where(eq(raids.id, raid.id));
  /** « 🔗 Lier… » par l'officier : Gorrak (main) et Gorrbank. */
  const link = () => s.owner.c.post(url(`/discord-guests/${discord}/link`), { guids: [gorrak.guid, gorrbank.guid] });
  return { s, db, url, ok, gorrak, gorrbank, raid, signup, newRaid, guest, link };
}

/** La même, puis un officier lie le ✱ à Gorrak et Gorrbank : compte sans connexion. */
async function claimScene(name: string, discord: string, others: string[] = []) {
  const x = await guildScene(name, discord, others);
  const r = await x.link();
  x.ok(r, 201);
  return { ...x, ph: r.json().user.id as string, fiches: r.json().characters as { id: string; name: string }[] };
}

const signupsOf = (raidId: string) => env.app.ctx.db.select().from(raidSignups).where(eq(raidSignups.raidId, raidId));
const slotsOf = async (raidId: string) => (await env.app.ctx.db.select({ s: raids.slots }).from(raids).where(eq(raids.id, raidId)))[0]!.s;
const withDiscord = (discord: string) => env.app.ctx.db.select().from(users).where(eq(users.discordId, discord));
const auditOf = (groupId: string, type: string) =>
  env.app.ctx.db.select().from(auditEvents).where(and(eq(auditEvents.groupId, groupId), eq(auditEvents.type, type)));

describe("reprise du compte sans connexion en liant son Discord", () => {
  it("les exclus d'un pari de la Taverne suivent la reprise, sans doublon", async () => {
    const D = "700000000000000031";
    const x = await claimScene("Reprise Pari", D, ["Joueur"]);
    const joueur = x.s.p.Joueur!;
    const jid = joueur.user.id, autre = x.s.owner.user.id;
    const bet = (excluded: string[]) => x.db.insert(tavernBets).values({
      groupId: x.s.g.id, question: "Qui tombe en premier ?", status: "open", closesAt: new Date(Date.now() + 5 * HOUR_MS), excluded,
    }).returning().then(r => r[0]!.id);
    const a = await bet([x.ph, autre]), b = await bet([x.ph, jid]), c = await bet([autre]);
    await linkDiscord(joueur.c, D, "Gorrak_31");
    const excl = async (id: string) => (await x.db.select({ e: tavernBets.excluded }).from(tavernBets).where(eq(tavernBets.id, id)))[0]!.e;
    expect(await excl(a)).toEqual([jid, autre]);
    expect(await excl(b)).toEqual([jid]);
    expect(await excl(c)).toEqual([autre]);
  });

  it("lier son Discord reprend le compte sans connexion : fiches, inscriptions, guilde", async () => {
    const D = "700000000000000004";
    const x = await claimScene("Reprise Un", D);
    const joueur = await signedIn(env, "Gorrakin");

    const loc = await linkDiscord(joueur.c, D, "Gorrak_77");
    expect(loc).toBe(`${ORIGIN}/account?discord=linked&fiches=Gorrak%2C+Gorrbank&inscriptions=1&guildes=Reprise+Un`);

    // Membre de la guilde, ses deux fiches (Gorrak son main)
    const ms = await x.db.select().from(groupMembers).where(and(eq(groupMembers.groupId, x.s.g.id), eq(groupMembers.userId, joueur.user.id)));
    expect(ms).toEqual([expect.objectContaining({ role: "member" })]);
    const mine = (await joueur.c.get("/api/characters")).json().characters as { id: string; name: string; group: { id: string; isMain: boolean } | null }[];
    expect(mine.map(c => [c.id, c.name, c.group?.id, c.group?.isMain])).toEqual([
      [x.fiches[0]!.id, "Gorrak", x.s.g.id, true], [x.fiches[1]!.id, "Gorrbank", x.s.g.id, false]]);

    // L'inscription porte son compte, avec Gorrak ; la compo garde sa place
    const [su] = await signupsOf(x.raid.id);
    expect(su).toMatchObject({ id: x.signup.id, userId: joueur.user.id, displayName: "Gorrakin", characterId: x.fiches[0]!.id, discordUserId: null });
    expect(await slotsOf(x.raid.id)).toEqual([{ group: 1, pos: 1, characterId: x.fiches[0]!.id }]);
    const raid = (await x.s.owner.c.get(x.url(`/raids/${x.raid.id}`))).json();
    expect(raid.signups[0]).toMatchObject({ userId: joueur.user.id, characterName: "Gorrak" });
    expect(raid.signups[0].placeholder ?? null).toBeNull();

    // Plus de compte sans connexion pour ce Discord : il est à lui
    expect(await withDiscord(D)).toEqual([expect.objectContaining({ id: joueur.user.id, placeholder: false, discordUsername: "Gorrak_77" })]);
    expect(await x.db.select().from(users).where(eq(users.id, x.ph))).toHaveLength(0);
    // Membres › Guilde : le joueur de la guilde est le sien
    const gp = await x.db.select().from(guildPlayers).where(eq(guildPlayers.groupId, x.s.g.id));
    expect(gp.map(p => p.userId)).toEqual([joueur.user.id]);
    const g = await x.s.guild();
    expect(g.players.find(p => p.main === x.gorrak.guid)).toMatchObject({ key: `u:${joueur.user.id}`, alts: [x.gorrbank.guid] });
    expect(JSON.stringify(g)).not.toContain(x.ph);
    // Journal de la guilde
    const [ev] = await auditOf(x.s.g.id, "placeholder_claimed");
    expect(ev).toMatchObject({ userId: joueur.user.id, meta: { fiches: ["Gorrak", "Gorrbank"], inscriptions: 1, guildes: ["Reprise Un"] } });
  });

  it("il avait déjà la fiche du même GUID", async () => {
    const D = "700000000000000005";
    const x = await claimScene("Reprise Deux", D);
    // Une correction du compte du butin sur la fiche reprise, avant la reprise
    x.ok(await x.s.owner.c.post(x.url("/loot-corrections"), { characterId: x.fiches[0]!.id, delta: 2, note: "Oubli du bilan" }), 201);
    // Son addon a déjà envoyé Gorrak (même GUID) sur son compte
    const joueur = await signedIn(env, "Gorrakdeux");
    const res = await paste(joueur, frc("Gorrak", "WARRIOR", "Orc", 60, x.gorrak.guid, "Gorrak"));
    expect(res.results[0]).toMatchObject({ status: "created" });
    const own = res.results[0]!.characterId!;
    // Plan des soins (raid et modèle) : Gorrbank décurse le tank Gorrak (la fiche reprise), Gorrak a sa ligne ; une ligne de sa
    // propre fiche (en double après la reprise) ; fiche de boss : Gorrak tank principal
    const gk = x.fiches[0]!.id, gb = x.fiches[1]!.id;
    const line = (characterId: string, cls: string, tanks: string[]): HealLine =>
      ({ characterId, guest: null, cls, tanks, groups: [], dispels: cls === "Mage" ? ["curse"] : [], note: "", dispelOnly: false });
    const heals: RaidHeals = {
      base: { lines: [line(gb, "Mage", [gk, own]), line(gk, "Warrior", []), line(own, "Warrior", [])], version: 5 },
      bosses: [{ name: "Ragnaros", plan: { lines: [line(gb, "Mage", [gk])], version: 6 } }], updatedAt: "2026-12-15T20:00:00.000Z",
    };
    const prep = { instance: null, consumables: [], bosses: [{ name: "Ragnaros", encounterId: null, npcIds: [], rows: [{ label: "Tank principal", characterIds: [gk], text: "" }] }] };
    await x.db.update(raids).set({ heals, prep }).where(eq(raids.id, x.raid.id));
    const [tpl] = await x.db.insert(healTemplates).values({ groupId: x.s.g.id, name: "Molten Core", heals }).returning();

    const loc = await linkDiscord(joueur.c, D, "Gorrak_77");
    expect(loc).toBe(`${ORIGIN}/account?discord=linked&fiches=Gorrak%2C+Gorrbank&inscriptions=1&guildes=Reprise+Deux`);

    // Le plan des soins garde la ligne et le tank, sur sa fiche (page du plan comprise) ; versions des plans gardées, celle
    // de l'ensemble a bougé (une page ouverte recharge)
    const [after] = await x.db.select({ heals: raids.heals, prep: raids.prep }).from(raids).where(eq(raids.id, x.raid.id));
    const want = [expect.objectContaining({ characterId: gb, tanks: [own] }), expect.objectContaining({ characterId: own, cls: "Warrior" })];
    expect(after!.heals.base).toEqual({ lines: want, version: 5 });
    expect(after!.heals.bosses).toEqual([{ name: "Ragnaros", plan: { lines: [expect.objectContaining({ characterId: gb, tanks: [own] })], version: 6 } }]);
    expect(after!.heals.updatedAt).not.toBe(heals.updatedAt);
    expect(after!.prep.bosses[0]!.rows[0]!.characterIds).toEqual([own]);
    const page = (await x.s.owner.c.get(x.url(`/raids/${x.raid.id}/heals`))).json();
    expect(page.heals.base.lines).toEqual(want);
    const [t] = await x.db.select({ heals: healTemplates.heals }).from(healTemplates).where(eq(healTemplates.id, tpl!.id));
    expect(t!.heals.base.lines).toEqual(want);
    expect(t!.heals.bosses[0]!.plan.lines[0]!.tanks).toEqual([own]);

    // Une seule fiche Gorrak : la sienne, rangée dans la guilde à la place de la fiche reprise, son main
    const gorraks = await x.db.select().from(characters).where(eq(characters.guid, x.gorrak.guid));
    expect(gorraks.map(c => [c.id, c.userId])).toEqual([[own, joueur.user.id]]);
    const ranged = await x.db.select().from(groupCharacters).where(eq(groupCharacters.userId, joueur.user.id));
    expect(ranged.map(r => [r.characterId, r.groupId, r.isMain]).sort()).toEqual([
      [own, x.s.g.id, true], [x.fiches[1]!.id, x.s.g.id, false]].sort());
    // L'inscription et la place de la compo pointent sur elle
    const [su] = await signupsOf(x.raid.id);
    expect(su).toMatchObject({ userId: joueur.user.id, characterId: own });
    expect(await slotsOf(x.raid.id)).toEqual([{ group: 1, pos: 1, characterId: own }]);
    // La correction du butin y est
    const lc = await x.db.select().from(lootCorrections).where(eq(lootCorrections.groupId, x.s.g.id));
    expect(lc).toEqual([expect.objectContaining({ characterId: own, delta: 2, note: "Oubli du bilan" })]);
    const counts = (await x.s.owner.c.get(x.url("/loot-counts"))).json();
    expect(counts.corrections).toEqual([expect.objectContaining({ characterId: own, userId: joueur.user.id })]);
    expect((await joueur.c.get("/api/characters")).json().characters.map((c: { name: string }) => c.name)).toEqual(["Gorrak", "Gorrbank"]);
  });

  it("il avait fait la fiche à la main (sans GUID) : la fiche reprise y est fondue et elle prend le GUID", async () => {
    const D = "700000000000000013";
    const x = await claimScene("Reprise Neuf", D);
    const joueur = await signedIn(env, "Gorrakneuf");
    // Gorrak fait à la main : sans GUID, même prénom (casse et nom de famille ignorés), Guerrier. Gorrbank fait à la main
    // mais Prêtre : pas le même perso
    const [own] = await x.db.insert(characters).values({ userId: joueur.user.id, name: "gorrak Hachesang", cls: "Warrior", level: 58 }).returning();
    const [priest] = await x.db.insert(characters).values({ userId: joueur.user.id, name: "Gorrbank", cls: "Priest", level: 12, sortOrder: 1 }).returning();
    x.ok(await x.s.owner.c.post(x.url("/loot-corrections"), { characterId: x.fiches[0]!.id, delta: 1, note: "Oubli du bilan" }), 201);

    const loc = await linkDiscord(joueur.c, D, "Gorrak_77");
    expect(loc).toBe(`${ORIGIN}/account?discord=linked&fiches=Gorrak%2C+Gorrbank&inscriptions=1&guildes=Reprise+Neuf`);

    // Un seul Gorrak : le sien, avec le GUID du perso, rangé dans la guilde (son main) ; la fiche reprise n'existe plus
    const mine = await x.db.select().from(characters).where(eq(characters.userId, joueur.user.id));
    expect(mine.map(c => [c.id, c.name, c.guid]).sort()).toEqual([
      [own!.id, "gorrak Hachesang", x.gorrak.guid], [priest!.id, "Gorrbank", null], [x.fiches[1]!.id, "Gorrbank", x.gorrbank.guid]].sort());
    expect(await x.db.select().from(characters).where(eq(characters.id, x.fiches[0]!.id))).toHaveLength(0);
    const ranged = await x.db.select().from(groupCharacters).where(eq(groupCharacters.userId, joueur.user.id));
    expect(ranged.map(r => [r.characterId, r.isMain]).sort()).toEqual([[own!.id, true], [x.fiches[1]!.id, false]].sort());
    // Son inscription, sa place dans la compo et la correction du butin sont sur sa fiche
    expect(await signupsOf(x.raid.id)).toEqual([expect.objectContaining({ userId: joueur.user.id, characterId: own!.id })]);
    expect(await slotsOf(x.raid.id)).toEqual([{ group: 1, pos: 1, characterId: own!.id }]);
    expect(await x.db.select().from(lootCorrections).where(eq(lootCorrections.groupId, x.s.g.id)))
      .toEqual([expect.objectContaining({ characterId: own!.id, delta: 1 })]);
  });

  it("deux fiches à la main du même prénom : aucune n'est choisie, la fiche reprise reste à part", async () => {
    const D = "700000000000000014";
    const x = await claimScene("Reprise Dix", D);
    const joueur = await signedIn(env, "Gorrakdix");
    // Deux Gorrak sans GUID et sans classe : impossible de savoir lequel
    const twins = await x.db.insert(characters).values([
      { userId: joueur.user.id, name: "Gorrak", level: 60 }, { userId: joueur.user.id, name: "Gorrak Hachesang", level: 40, sortOrder: 1 }]).returning();

    expect(await linkDiscord(joueur.c, D, "Gorrak_77")).toBe(`${ORIGIN}/account?discord=linked&fiches=Gorrak%2C+Gorrbank&inscriptions=1&guildes=Reprise+Dix`);
    const mine = await x.db.select().from(characters).where(eq(characters.userId, joueur.user.id));
    expect(mine.map(c => [c.id, c.guid]).sort()).toEqual([
      [twins[0]!.id, null], [twins[1]!.id, null], [x.fiches[0]!.id, x.gorrak.guid], [x.fiches[1]!.id, x.gorrbank.guid]].sort());
    expect(await signupsOf(x.raid.id)).toEqual([expect.objectContaining({ userId: joueur.user.id, characterId: x.fiches[0]!.id })]);
  });

  it("tous deux inscrits au même raid : la plus récente reste", async () => {
    const D = "700000000000000006";
    const x = await claimScene("Reprise Trois", D, ["Joueur"]);
    const joueur = x.s.p.Joueur!;
    const jid = joueur.user.id;
    // Molten Core : le compte sans connexion vient de s'inscrire ; lui s'était dit absent la veille → la sienne part
    await x.db.insert(raidSignups).values({ raidId: x.raid.id, userId: jid, displayName: "Joueur", cls: "Warrior", status: "absent", statusAt: new Date(Date.now() - 24 * HOUR_MS) });
    // Onyxia : le compte sans connexion inscrit la veille (placé dans la compo), lui ensuite, sans perso → la sienne reste
    const ony = await x.newRaid("Onyxia");
    await x.db.insert(raidSignups).values({ raidId: ony.id, userId: x.ph, displayName: "Gorrak", characterId: x.fiches[0]!.id, cls: "Warrior", spec: "Protection", status: "present", statusAt: new Date(Date.now() - 24 * HOUR_MS) });
    await x.db.insert(raidSignups).values({ raidId: ony.id, userId: jid, displayName: "Joueur", cls: "Priest", spec: "Holy", status: "tentative" });
    await x.db.update(raids).set({ slots: [{ group: 1, pos: 1, characterId: x.fiches[0]!.id }] }).where(eq(raids.id, ony.id));
    // Sortie : le compte sans connexion inscrit avant lui → la sienne reste ; sondage : le vote du compte sans connexion est
    // le plus récent → il reste, sous son compte
    const [o] = await x.db.insert(outings).values({
      groupId: x.s.g.id, dungeon: "stockade", title: "The Stockade", day: new Date().toISOString().slice(0, 10), expiresAt: new Date(Date.now() + 5 * HOUR_MS), creatorName: "Kaeldra",
    }).returning();
    await x.db.insert(outingSignups).values({ outingId: o!.id, userId: x.ph, displayName: "Gorrak", characterId: x.fiches[0]!.id, characterName: "Gorrak", cls: "Warrior", spec: "Protection", role: "Tank", createdAt: new Date(Date.now() - HOUR_MS) });
    await x.db.insert(outingSignups).values({ outingId: o!.id, userId: jid, displayName: "Joueur", cls: "Priest", spec: "Holy", role: "Heal" });
    const [p] = await x.db.insert(polls).values({ groupId: x.s.g.id, kind: "choice", question: "Quel soir ?", options: [{ label: "Mardi" }, { label: "Jeudi" }] as never, creatorName: "Kaeldra" }).returning();
    await x.db.insert(pollVotes).values({ pollId: p!.id, voterKey: `u:${x.ph}`, userId: x.ph, name: "Gorrak", yes: [1], maybe: [] });
    await x.db.insert(pollVotes).values({ pollId: p!.id, voterKey: `u:${jid}`, userId: jid, name: "Joueur", yes: [0], maybe: [], updatedAt: new Date(Date.now() - HOUR_MS) });
    // Conseil du butin de Molten Core : l'officier, le compte sans connexion et lui
    await x.db.update(raids).set({ council: [x.s.owner.user.id, x.ph, jid] }).where(eq(raids.id, x.raid.id));

    const loc = await linkDiscord(joueur.c, D, "Gorrak_77");
    expect(loc).toBe(`${ORIGIN}/account?discord=linked&fiches=Gorrak%2C+Gorrbank&inscriptions=3&guildes=Reprise+Trois`);
    expect(await x.db.select().from(outingSignups).where(eq(outingSignups.outingId, o!.id)))
      .toEqual([expect.objectContaining({ userId: jid, role: "Heal", characterId: null })]);
    expect(await x.db.select().from(pollVotes).where(eq(pollVotes.pollId, p!.id)))
      .toEqual([expect.objectContaining({ voterKey: `u:${jid}`, userId: jid, yes: [1] })]);
    // Le conseil le garde, une seule fois, à la place du compte sans connexion
    const [mcRow] = await x.db.select({ council: raids.council }).from(raids).where(eq(raids.id, x.raid.id));
    expect(mcRow!.council).toEqual([x.s.owner.user.id, jid]);

    const mc = await signupsOf(x.raid.id);
    expect(mc).toEqual([expect.objectContaining({ id: x.signup.id, userId: jid, status: "present", characterId: x.fiches[0]!.id })]);
    expect(await slotsOf(x.raid.id)).toEqual([{ group: 1, pos: 1, characterId: x.fiches[0]!.id }]);
    const os = await signupsOf(ony.id);
    expect(os).toEqual([expect.objectContaining({ userId: jid, status: "tentative", cls: "Priest", characterId: null })]);
    // L'inscription gardée n'a pas de perso : Gorrak sort de la compo (pas de changement de classe)
    expect(await slotsOf(ony.id)).toEqual([]);
    // Toujours membre une seule fois, son rôle gardé
    expect(await x.db.select().from(groupMembers).where(and(eq(groupMembers.groupId, x.s.g.id), eq(groupMembers.userId, jid))))
      .toEqual([expect.objectContaining({ role: "member" })]);
  });

  it("un vrai compte qui porte ce Discord : discord_taken, rien ne bouge", async () => {
    const D = "700000000000000007";
    const x = await guildScene("Reprise Quatre", D, ["Joueur"]);
    const autrui = await signedIn(env, "Autrui");
    expect(await linkDiscord(autrui.c, D, "Gorrak_77")).toBe(`${ORIGIN}/account?discord=linked`);

    expect(await linkDiscord(x.s.p.Joueur!.c, D, "Gorrak_77")).toBe(`${ORIGIN}/account?error=discord_taken`);
    expect(await withDiscord(D)).toEqual([expect.objectContaining({ id: autrui.user.id })]);
    const [me] = await x.db.select().from(users).where(eq(users.id, x.s.p.Joueur!.user.id));
    expect(me!.discordId).toBeNull();
    // Le ✱ reste libre, à sa place dans la compo
    expect(await signupsOf(x.raid.id)).toEqual([expect.objectContaining({ id: x.signup.id, userId: null, discordUserId: D })]);
    expect(await slotsOf(x.raid.id)).toEqual([{ group: 1, pos: 1, signupId: x.signup.id }]);
    expect(await auditOf(x.s.g.id, "guest_signups_adopted")).toHaveLength(0);
  });

  it("lier son Discord rattache ses ✱ dans ses guildes, sans compte sans connexion", async () => {
    const D = "700000000000000008";
    const x = await guildScene("Rattache Cinq", D, ["Joueur"]);
    const bwl = await x.newRaid("Blackwing Lair");
    await x.guest(bwl.id, "Mage", "Frost");
    // Une guilde dont il n'est pas membre : son ✱ y reste
    const y = await guildScene("Rattache Cinq Ailleurs", D);
    const joueur = x.s.p.Joueur!;

    expect(await linkDiscord(joueur.c, D, "Gorrak_77")).toBe(`${ORIGIN}/account?discord=linked&inscriptions=2`);
    for (const id of [x.raid.id, bwl.id]) {
      expect(await signupsOf(id)).toEqual([expect.objectContaining({ userId: joueur.user.id, discordUserId: null })]);
    }
    expect(await signupsOf(y.raid.id)).toEqual([expect.objectContaining({ userId: null, discordUserId: D })]);
    expect(await withDiscord(D)).toEqual([expect.objectContaining({ id: joueur.user.id, placeholder: false })]);
    const [ev] = await auditOf(x.s.g.id, "guest_signups_adopted");
    expect(ev).toMatchObject({ userId: joueur.user.id, meta: { converted: { raids: 2 } } });
    expect(await auditOf(x.s.g.id, "placeholder_claimed")).toHaveLength(0);

    // Lier de nouveau le même Discord : plus rien à rattacher
    expect(await linkDiscord(joueur.c, D, "Gorrak_77")).toBe(`${ORIGIN}/account?discord=linked`);
  });

  it("plus de 50 fiches : discord_merge_full, ni reprise ni lien", async () => {
    const D = "700000000000000009";
    const x = await claimScene("Reprise Six", D);
    const joueur = await signedIn(env, "Gorraksix");
    const rerolls = await x.db.insert(characters)
      .values(Array.from({ length: 49 }, (_, i) => ({ userId: joueur.user.id, name: `Reroll${i}`, cls: "Warrior", level: 10, sortOrder: i }))).returning({ id: characters.id });

    expect(await linkDiscord(joueur.c, D, "Gorrak_77")).toBe(`${ORIGIN}/account?error=discord_merge_full`);
    // Rien n'a bougé : le compte sans connexion, ses fiches, son inscription, sa guilde ; pas de Discord sur son compte
    expect(await withDiscord(D)).toEqual([expect.objectContaining({ id: x.ph, placeholder: true })]);
    expect(await x.db.select().from(characters).where(eq(characters.userId, x.ph))).toHaveLength(2);
    expect(await signupsOf(x.raid.id)).toEqual([expect.objectContaining({ userId: x.ph })]);
    expect(await x.db.select().from(groupMembers).where(eq(groupMembers.userId, joueur.user.id))).toHaveLength(0);
    const [me] = await x.db.select().from(users).where(eq(users.id, joueur.user.id));
    expect(me!.discordId).toBeNull();

    // 48 + 2 = 50 : la reprise passe
    await x.db.delete(characters).where(eq(characters.id, rerolls[0]!.id));
    expect(await linkDiscord(joueur.c, D, "Gorrak_77")).toBe(`${ORIGIN}/account?discord=linked&fiches=Gorrak%2C+Gorrbank&inscriptions=1&guildes=Reprise+Six`);
    expect(await x.db.select().from(characters).where(eq(characters.userId, joueur.user.id))).toHaveLength(50);
  });

  it("lié dans deux guildes : la reprise prend les deux, il garde son main là où il en a un", async () => {
    const D = "700000000000000011";
    const a = await claimScene("Reprise Huit", D);
    const b = await guildScene("Reprise Huit Bis", D, ["Joueur"]);
    const joueur = b.s.p.Joueur!;
    // Dans la 2e guilde, il joue déjà Brindor (son main)
    const [brindor] = await b.db.insert(characters).values({ userId: joueur.user.id, name: "Brindor", cls: "Priest", spec1: "Holy", level: 60 }).returning();
    await assignCharacter(b.db, b.s.g.id, brindor!.id, joueur.user.id);
    const rb = await b.link();
    b.ok(rb, 201);
    expect(rb.json().user.id).toBe(a.ph);

    const loc = await linkDiscord(joueur.c, D, "Gorrak_77");
    expect(loc).toBe(`${ORIGIN}/account?discord=linked&fiches=Gorrak%2C+Gorrbank%2C+Gorrak%2C+Gorrbank&inscriptions=2&guildes=Reprise+Huit%2C+Reprise+Huit+Bis`);
    const ranged = await a.db.select().from(groupCharacters).where(eq(groupCharacters.userId, joueur.user.id));
    const main = (g: string) => ranged.filter(r => r.groupId === g && r.isMain).map(r => r.characterId);
    expect(main(a.s.g.id)).toEqual([a.fiches[0]!.id]);
    expect(main(b.s.g.id)).toEqual([brindor!.id]);
    expect(ranged.filter(r => r.groupId === b.s.g.id)).toHaveLength(3);
    for (const x of [a, b]) {
      expect(await x.db.select().from(groupMembers).where(and(eq(groupMembers.groupId, x.s.g.id), eq(groupMembers.userId, joueur.user.id))))
        .toEqual([expect.objectContaining({ role: "member" })]);
      expect(await signupsOf(x.raid.id)).toEqual([expect.objectContaining({ userId: joueur.user.id })]);
      expect(await auditOf(x.s.g.id, "placeholder_claimed")).toEqual([expect.objectContaining({ meta: expect.objectContaining({ guildes: ["Reprise Huit", "Reprise Huit Bis"] }) })]);
    }
  });

  it("un officier lie le même Discord pendant la reprise : un seul compte, pas d'erreur", async () => {
    const D = "700000000000000010";
    const x = await claimScene("Reprise Sept", D);
    const y = await guildScene("Reprise Sept Bis", D);
    const joueur = await signedIn(env, "Gorraksept");
    mockDiscord(D, "Gorrak_77");
    const state = new URL((await joueur.c.post("/api/auth/discord/link")).json().url).searchParams.get("state")!;

    const [cb, officer] = await Promise.all([joueur.c.get(`/api/auth/discord/callback?code=abc&state=${state}`), y.link()]);
    expect([201, 409], officer.body).toContain(officer.statusCode);
    expect(cb.headers.location).toMatch(new RegExp(`^${ORIGIN}/account\\?discord=linked&fiches=Gorrak%2C\\+Gorrbank`));
    // Un seul compte porte ce Discord : le sien
    expect(await withDiscord(D)).toEqual([expect.objectContaining({ id: joueur.user.id, placeholder: false })]);
    expect(await x.db.select().from(users).where(eq(users.id, x.ph))).toHaveLength(0);
    if (officer.statusCode === 201) {
      // Le lien est passé avant : la reprise a pris les deux guildes
      expect(cb.headers.location).toContain("Reprise+Sept%2C+Reprise+Sept+Bis");
      expect(await x.db.select().from(groupMembers).where(and(eq(groupMembers.groupId, y.s.g.id), eq(groupMembers.userId, joueur.user.id)))).toHaveLength(1);
    } else {
      expect(officer.json().error).toBe("Ce Discord a un compte sur le site : invite-le dans la guilde.");
      expect(await signupsOf(y.raid.id)).toEqual([expect.objectContaining({ userId: null, discordUserId: D })]);
    }
  });
});
