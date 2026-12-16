import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEvents, characters, groupCharacters, groupMembers, groups, guildPlayers, outings, outingSignups, polls, pollVotes, raids, raidSignups, users } from "../src/db/schema";
import { buildInternalApp } from "../src/internal";
import { assignCharacter } from "../src/lib/group-characters";
import { MERGE_PLAN } from "../src/lib/placeholder-merge";
import { lockFiche } from "../src/lib/guild-links";
import { adoptGuestSignups } from "../src/lib/placeholders";
import { frl, HOUR as HOUR_S, m, type M, NOW, paste, scene, type Signed } from "./guild-helpers";
import { setup, signedIn, type TestEnv } from "./helpers";

/** Compte sans connexion (16/12/2026) : colonnes, garde-fous de rôle et inventaire des références à users. Noms inventés. */
let env: TestEnv;
let internal: FastifyInstance;
beforeAll(async () => { env = await setup(); internal = await buildInternalApp(env.app.ctx); await internal.ready(); });
afterAll(async () => { await internal.close(); await env.close(); });

describe("compte sans connexion : données", () => {
  it("un compte sans connexion exige son Discord", async () => {
    const db = env.app.ctx.db;
    await expect(db.execute(sql`INSERT INTO users (display_name, placeholder) VALUES ('Gorrak', true)`)).rejects.toThrow();
    await db.execute(sql`INSERT INTO users (display_name, placeholder, discord_id) VALUES ('Gorrak', true, '700000000000000001')`);
  });

  it("MERGE_PLAN classe chaque référence à users", async () => {
    const r = await env.app.ctx.db.execute(sql`
      SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass`);
    const found = (r.rows as { tbl: string; col: string }[]).map(x => `${x.tbl}.${x.col}`);
    expect(Object.keys(MERGE_PLAN).sort()).toEqual(found.sort());
  });

  it("pas de rôle ni de banquier pour un compte sans connexion", async () => {
    const s = await scene(env, "Miralune", ["Membre"]);
    const uid = randomUUID();
    const db = env.app.ctx.db;
    await db.execute(sql`INSERT INTO users (id, display_name, placeholder, discord_id) VALUES (${uid}, 'Gorrbank', true, '700000000000000002')`);
    await db.execute(sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${s.g.id}, ${uid}, 'member')`);
    for (const role of ["officer", "owner"]) {
      const r = await s.owner.c.patch(`/api/groups/${s.g.id}/members/${uid}`, { role });
      expect(r.statusCode).toBe(400);
      expect(r.json().error?.message ?? r.body).toContain("Un joueur sans compte ne peut pas être officier.");
    }
    const b = await s.owner.c.put(`/api/groups/${s.g.id}/members/${uid}/banker`, { banker: true });
    expect(b.statusCode).toBe(400);
    expect(b.json().error?.message ?? b.body).toContain("Un joueur sans compte ne peut pas être banquier.");
    // Bookmaker (paris de la Taverne) : refusé de même ; le retirer reste permis
    const k = await s.owner.c.put(`/api/groups/${s.g.id}/members/${uid}/bookmaker`, { bookmaker: true });
    expect(k.statusCode).toBe(400);
    expect(k.json().error?.message ?? k.body).toContain("Un joueur sans compte ne peut pas être bookmaker.");
    expect((await s.owner.c.put(`/api/groups/${s.g.id}/members/${uid}/bookmaker`, { bookmaker: false })).statusCode).toBe(200);
    const g = (await s.get<{ members: { userId: string; placeholder: boolean }[] }>(s.owner, "")).members;
    expect(g.find(m => m.userId === uid)!.placeholder).toBe(true);
    expect(g.find(m => m.userId === s.p.Membre!.user.id)!.placeholder).toBe(false);
  });
});

describe("rattacher les ✱ d'un Discord", () => {
  const DISCORD = "700000000000000002";
  const HOUR = 3600e3;
  const bot = (url: string, payload: object) =>
    internal.inject({ method: "POST", url, headers: { authorization: "Bearer secret-interne-de-test-assez-long-0123456789" }, payload });

  /** Une guilde, un membre avec deux fiches rangées (Gorrak Guerrier main, Gorrbank Mage) et un Discord qui s'inscrit en invité. */
  async function setupScene(name: string) {
    const s = await scene(env, name, ["Membre"]);
    const db = env.app.ctx.db;
    const user = { id: s.p.Membre!.user.id, displayName: "Gorrak" };
    // Salon lié : l'API du bot ne voit que les raids d'un groupe relié à Discord
    await db.update(groups).set({ discordGuildId: "900000000000000001", discordChannelId: "900000000000000002" }).where(eq(groups.id, s.g.id));
    const fiche = async (n: string, cls: string, spec1: string) => {
      const [c] = await db.insert(characters).values({ userId: user.id, name: n, cls, spec1, level: 60 }).returning();
      await assignCharacter(db, s.g.id, c!.id, user.id);
      return c!;
    };
    const gorrak = await fiche("Gorrak", "Warrior", "Protection");
    const gorrbank = await fiche("Gorrbank", "Mage", "Frost");
    /** Raid à venir (le bot n'inscrit pas à un raid passé) ; un test le date ensuite dans le passé. */
    const raid = async (title: string) => {
      const r = (await s.owner.c.post(`/api/groups/${s.g.id}/raids`, { name: title, scheduledAt: new Date(Date.now() + 48 * HOUR).toISOString() })).json().raid;
      return { id: r.id as string };
    };
    const guest = async (raidId: string, cls: string, spec: string, status = "present") => {
      const r = await bot(`/internal/discord/raids/${raidId}/signup`, { discordUserId: DISCORD, discordName: "Gorrak#ST", status, cls, spec });
      expect(r.statusCode, r.body).toBe(200);
      return (await db.select().from(raidSignups).where(eq(raidSignups.raidId, raidId)).then(rows => rows.find(x => x.discordUserId === DISCORD)))!;
    };
    return { s, db, user, gorrak, gorrbank, raid, guest };
  }
  const signupsOf = (x: Awaited<ReturnType<typeof setupScene>>, raidId: string) => x.db.select().from(raidSignups).where(eq(raidSignups.raidId, raidId));

  it("les ✱ passés et à venir prennent le compte et le perso de la même classe", async () => {
    const x = await setupScene("Rattache Un");
    const past = await x.raid("Passé"), mage = await x.raid("Mage"), priest = await x.raid("Prêtre");
    await x.guest(past.id, "Warrior", "Protection"); await x.guest(mage.id, "Mage", "Frost"); await x.guest(priest.id, "Priest", "Holy");
    await x.db.update(raids).set({ scheduledAt: new Date(Date.now() - 72 * HOUR) }).where(eq(raids.id, past.id));

    expect(await adoptGuestSignups(x.db, x.s.g.id, x.user, DISCORD)).toEqual({ raids: 3, outings: 0, votes: 0 });

    const [a] = await signupsOf(x, past.id), [b] = await signupsOf(x, mage.id), [c] = await signupsOf(x, priest.id);
    expect(a).toMatchObject({ userId: x.user.id, displayName: "Gorrak", characterId: x.gorrak.id, cls: "Warrior", spec: "Protection" });
    expect(b).toMatchObject({ userId: x.user.id, characterId: x.gorrbank.id });
    expect(c).toMatchObject({ userId: x.user.id, characterId: null, cls: "Priest", spec: "Holy" });
    for (const r of [a, b, c]) expect(r!.discordUserId).toBeNull();
  });

  it("un ✱ placé dans la compo garde sa place sous son perso ; sans perso il sort de la compo", async () => {
    const x = await setupScene("Rattache Deux");
    const warrior = await x.raid("Guerrier");
    const g1 = await x.guest(warrior.id, "Warrior", "Protection");
    const priest = await x.raid("Prêtre");
    const g2 = await x.guest(priest.id, "Priest", "Holy");
    await x.db.update(raids).set({ slots: [{ group: 2, pos: 1, signupId: g1.id }] }).where(eq(raids.id, warrior.id));
    await x.db.update(raids).set({ slots: [{ group: 2, pos: 1, signupId: g2.id }] }).where(eq(raids.id, priest.id));

    await adoptGuestSignups(x.db, x.s.g.id, x.user, DISCORD);

    const slots = async (id: string) => (await x.db.select({ s: raids.slots }).from(raids).where(eq(raids.id, id)))[0]!.s;
    expect(await slots(warrior.id)).toEqual([{ group: 2, pos: 1, characterId: x.gorrak.id }]);
    expect(await slots(priest.id)).toEqual([]);
  });

  it("déjà inscrit au même raid : la plus récente l'emporte", async () => {
    const x = await setupScene("Rattache Trois");
    const r = await x.raid("Deux fois");
    await x.guest(r.id, "Warrior", "Protection", "present");
    await x.db.insert(raidSignups).values({ raidId: r.id, userId: x.user.id, displayName: "Gorrak", characterId: x.gorrbank.id, cls: "Mage", status: "absent", statusAt: new Date(Date.now() - 24 * HOUR) });

    expect(await adoptGuestSignups(x.db, x.s.g.id, x.user, DISCORD)).toMatchObject({ raids: 1 });

    const rows = await signupsOf(x, r.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: x.user.id, status: "present", characterId: x.gorrak.id });
  });

  it("un ✱ plus récent remplace son inscription : la place de son ancien perso passe au perso du ✱, ou sort", async () => {
    const x = await setupScene("Rattache Six");
    const yesterday = new Date(Date.now() - 24 * HOUR);
    // Inscrit hier avec Gorrbank (Mage), placé dans la compo ; puis un ✱ Guerrier (Gorrak), placé lui aussi
    const both = await x.raid("Deux places");
    await x.db.insert(raidSignups).values({ raidId: both.id, userId: x.user.id, displayName: "Gorrak", characterId: x.gorrbank.id, cls: "Mage", status: "present", statusAt: yesterday });
    const g1 = await x.guest(both.id, "Warrior", "Protection");
    await x.db.update(raids).set({ slots: [{ group: 1, pos: 1, characterId: x.gorrbank.id }, { group: 2, pos: 1, signupId: g1.id }] }).where(eq(raids.id, both.id));
    // Seule sa place de Gorrbank dans la compo ; le ✱ Guerrier n'y est pas
    const one = await x.raid("Une place");
    await x.db.insert(raidSignups).values({ raidId: one.id, userId: x.user.id, displayName: "Gorrak", characterId: x.gorrbank.id, cls: "Mage", status: "present", statusAt: yesterday });
    await x.guest(one.id, "Warrior", "Protection");
    await x.db.update(raids).set({ slots: [{ group: 3, pos: 2, characterId: x.gorrbank.id }] }).where(eq(raids.id, one.id));
    // Un ✱ Prêtre (pas de fiche de cette classe) remplace son inscription avec Gorrbank : sa place sort
    const none = await x.raid("Sans fiche");
    await x.db.insert(raidSignups).values({ raidId: none.id, userId: x.user.id, displayName: "Gorrak", characterId: x.gorrbank.id, cls: "Mage", status: "present", statusAt: yesterday });
    await x.guest(none.id, "Priest", "Holy");
    await x.db.update(raids).set({ slots: [{ group: 1, pos: 1, characterId: x.gorrbank.id }] }).where(eq(raids.id, none.id));

    expect(await adoptGuestSignups(x.db, x.s.g.id, x.user, DISCORD)).toMatchObject({ raids: 3 });

    const slots = async (id: string) => (await x.db.select({ s: raids.slots }).from(raids).where(eq(raids.id, id)))[0]!.s;
    expect(await signupsOf(x, both.id)).toEqual([expect.objectContaining({ userId: x.user.id, characterId: x.gorrak.id })]);
    expect(await slots(both.id)).toEqual([{ group: 1, pos: 1, characterId: x.gorrak.id }]);
    expect(await slots(one.id)).toEqual([{ group: 3, pos: 2, characterId: x.gorrak.id }]);
    expect(await signupsOf(x, none.id)).toEqual([expect.objectContaining({ userId: x.user.id, characterId: null, cls: "Priest" })]);
    expect(await slots(none.id)).toEqual([]);
  });

  it("sortie à venir et vote de sondage suivent", async () => {
    const x = await setupScene("Rattache Quatre");
    const [o] = await x.db.insert(outings).values({
      groupId: x.s.g.id, dungeon: "stockade", title: "The Stockade", day: new Date().toISOString().slice(0, 10), expiresAt: new Date(Date.now() + 5 * HOUR), creatorName: "Gorrak",
    }).returning();
    await x.db.insert(outingSignups).values({ outingId: o!.id, discordUserId: DISCORD, displayName: "Gorrak#ST", cls: "Mage", spec: "Frost", role: "DPS" });
    const [p] = await x.db.insert(polls).values({ groupId: x.s.g.id, kind: "choice", question: "Quel soir ?", options: [{ label: "Mardi" }, { label: "Jeudi" }] as never, creatorName: "Gorrak" }).returning();
    await x.db.insert(pollVotes).values({ pollId: p!.id, voterKey: `d:${DISCORD}`, discordUserId: DISCORD, name: "Gorrak#ST", yes: [0], maybe: [] });

    expect(await adoptGuestSignups(x.db, x.s.g.id, x.user, DISCORD)).toEqual({ raids: 0, outings: 1, votes: 1 });

    const [su] = await x.db.select().from(outingSignups).where(eq(outingSignups.outingId, o!.id));
    expect(su).toMatchObject({ userId: x.user.id, characterId: x.gorrbank.id, characterName: "Gorrbank", discordUserId: null });
    const v = await x.db.select().from(pollVotes).where(eq(pollVotes.pollId, p!.id));
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ voterKey: `u:${x.user.id}`, userId: x.user.id, yes: [0] });
  });
});

describe("lier un inscrit Discord", () => {
  const HOUR_MS = 3600e3;
  const bot = (url: string, payload: object) =>
    internal.inject({ method: "POST", url, headers: { authorization: "Bearer secret-interne-de-test-assez-long-0123456789" }, payload });
  let chan = 0;
  /** Pseudo du compte (la connexion le renvoie avec l'identifiant). */
  const nm = (x: Signed) => (x.user as { id: string; displayName: string }).displayName;

  /**
   * Une guilde liée à Discord et à sa liste du jeu : Gorrak (Guerrier 60) et son alt Gorrbank (Mage 12, « Nouveau joueur »),
   * Brakka (fiche d'un membre), Morwyn (rattaché à un membre du site, sans fiche) ; un ✱ Discord inscrit Guerrier à un raid
   * à venir, placé dans la compo.
   */
  async function linkScene(name: string, discord: string, discordName = "Gorrak_77", opts: { gorrak?: M } = {}) {
    const s = await scene(env, name, ["Membre", "Brakka"]);
    const db = env.app.ctx.db;
    const n = String(++chan).padStart(2, "0");
    await db.update(groups).set({ discordGuildId: `9100000000000000${n}`, discordChannelId: `9200000000000000${n}` }).where(eq(groups.id, s.g.id));
    const gorrak = opts.gorrak ?? m("Gorrak", 60), gorrbank = m("Gorrbank", 12, { cls: "MAGE" }), brakka = m("Brakka", 58), morwyn = m("Morwyn", 40, { cls: "PRIEST" });
    const kaeldra = m("Kaeldra Brisevent", 60, { ri: 0 });
    await paste(s.owner, frl({ guild: name, at: NOW() - HOUR_S, members: [kaeldra, gorrak, gorrbank, brakka, morwyn] }));
    const url = (p: string) => `/api/groups/${s.g.id}${p}`;
    const ok = (r: { statusCode: number; body: string }, code = 200) => expect(r.statusCode, r.body).toBe(code);
    ok(await s.owner.c.post(url(`/guild/members/${brakka.guid}/fiche`), { userId: s.p.Brakka!.user.id, name: "Brakka" }), 201);
    ok(await s.owner.c.put(url(`/guild/members/${morwyn.guid}/link`), { to: `u:${s.p.Membre!.user.id}` }));
    ok(await s.owner.c.put(url("/guild/members/link"), { guids: [gorrak.guid, gorrbank.guid], to: "new" }));
    const raid = (await s.owner.c.post(url("/raids"), { name: "Molten Core", scheduledAt: new Date(Date.now() + 48 * HOUR_MS).toISOString() })).json().raid as { id: string };
    ok(await bot(`/internal/discord/raids/${raid.id}/signup`, { discordUserId: discord, discordName, status: "present", cls: "Warrior", spec: "Protection" }));
    const [guest] = await db.select().from(raidSignups).where(eq(raidSignups.raidId, raid.id));
    await db.update(raids).set({ slots: [{ group: 1, pos: 1, signupId: guest!.id }] }).where(eq(raids.id, raid.id));
    const link = (who: Signed, guids: string[], d = discord) => who.c.post(url(`/discord-guests/${d}/link`), { guids });
    return { s, db, url, gorrak, gorrbank, brakka, morwyn, kaeldra, raid, guest: guest!, link };
  }
  const withDiscord = (env_: TestEnv, discord: string) => env_.app.ctx.db.select().from(users).where(eq(users.discordId, discord));

  it("un officier lie le ✱ : compte sans connexion, deux fiches, inscription et compo converties", async () => {
    const DISCORD = "700000000000000003";
    const x = await linkScene("Lien Un", DISCORD);
    const r = await x.link(x.s.owner, [x.gorrak.guid, x.gorrbank.guid]);
    expect(r.statusCode, r.body).toBe(201);
    const body = r.json();
    expect(body).toMatchObject({ reused: false, converted: { raids: 1, outings: 0, votes: 0 }, user: { displayName: "Gorrak" } });
    expect(body.characters.map((c: { name: string }) => c.name)).toEqual(["Gorrak", "Gorrbank"]);

    // Le compte : sans connexion, porteur du Discord, membre de la guilde
    const [u] = await withDiscord(env, DISCORD);
    expect(u).toMatchObject({ id: body.user.id, placeholder: true, discordUsername: "Gorrak_77", email: null, passwordHash: null, battlenetId: null, placeholderByName: nm(x.s.owner) });
    const members = (await x.s.get<{ members: { userId: string; displayName: string; placeholder: boolean; role: string }[] }>(x.s.owner, "")).members;
    expect(members.filter(mm => mm.placeholder)).toEqual([expect.objectContaining({ userId: u!.id, displayName: "Gorrak", role: "member" })]);

    // Membres › Guilde : un joueur « sans compte », son main Gorrak et son alt
    const g = await x.s.guild();
    const p = g.players.find(pl => pl.main === x.gorrak.guid)!;
    expect(p.key).toBe(`u:${u!.id}`);
    expect(p.alts).toEqual([x.gorrbank.guid]);
    expect(p.account!.placeholder).toMatchObject({ discordName: "Gorrak_77", by: nm(x.s.owner) });

    // L'inscription : son perso, l'étiquette « sans compte » ; la compo garde sa place sous la fiche
    const raid = (await x.s.owner.c.get(x.url(`/raids/${x.raid.id}`))).json();
    expect(raid.signups).toHaveLength(1);
    expect(raid.signups[0]).toMatchObject({ userId: u!.id, characterName: "Gorrak", placeholder: "Gorrak_77", discordUserId: null });
    const gorrakFiche = body.characters[0].id as string;
    const [row] = await x.db.select({ slots: raids.slots }).from(raids).where(eq(raids.id, x.raid.id));
    expect(row!.slots).toEqual([{ group: 1, pos: 1, characterId: gorrakFiche }]);
    // Fiches : GUID et classe de la liste, race vide, main Gorrak, « créées par » l'officier
    const fiches = await x.db.select().from(characters).where(eq(characters.userId, u!.id));
    expect(fiches.map(f => [f.name, f.cls, f.level, f.guid, f.race, f.originByName]).sort()).toEqual([
      ["Gorrak", "Warrior", 60, x.gorrak.guid, "", nm(x.s.owner)], ["Gorrbank", "Mage", 12, x.gorrbank.guid, "", nm(x.s.owner)]]);
    const [main] = await x.db.select().from(groupCharacters).where(and(eq(groupCharacters.userId, u!.id), eq(groupCharacters.isMain, true)));
    expect(main!.characterId).toBe(gorrakFiche);
    // Le joueur sans compte de la liste a pris ce compte
    const gp = await x.db.select().from(guildPlayers).where(eq(guildPlayers.groupId, x.s.g.id));
    expect(gp.filter(pl => pl.userId === u!.id)).toHaveLength(1);
    // Journal
    const [ev] = await x.db.select().from(auditEvents).where(and(eq(auditEvents.groupId, x.s.g.id), eq(auditEvents.type, "placeholder_linked")));
    expect(ev!.meta).toMatchObject({ discordName: "Gorrak_77", characters: ["Gorrak", "Gorrbank"], converted: { raids: 1 } });
    // Il n'est plus proposé
    const guests = (await x.s.owner.c.get(x.url("/discord-guests"))).json().guests as { discordUserId: string }[];
    expect(guests.find(gu => gu.discordUserId === DISCORD)).toBeUndefined();
  });

  it("un simple membre ne lie pas", async () => {
    const x = await linkScene("Lien Deux", "700000000000000011");
    const r = await x.link(x.s.p.Membre!, [x.gorrak.guid]);
    expect(r.statusCode).toBe(403);
    expect(await withDiscord(env, "700000000000000011")).toHaveLength(0);
  });

  it("refusés : perso avec fiche, perso d'un joueur qui a un compte, Discord d'un vrai compte", async () => {
    const DISCORD = "700000000000000012";
    const x = await linkScene("Lien Trois", DISCORD);
    const brakka = await x.link(x.s.owner, [x.brakka.guid]);
    expect(brakka.statusCode).toBe(409);
    expect(brakka.json().error).toBe(`Brakka a déjà une fiche sur le site (« Brakka », de ${nm(x.s.p.Brakka!)}).`);
    // Un alt coché qui a une fiche : rien n'est créé
    expect((await x.link(x.s.owner, [x.gorrak.guid, x.brakka.guid])).statusCode).toBe(409);
    const morwyn = await x.link(x.s.owner, [x.morwyn.guid]);
    expect(morwyn.statusCode).toBe(409);
    expect(morwyn.json().error).toBe(`Morwyn est à ${nm(x.s.p.Membre!)}, qui a un compte : il crée sa fiche lui-même.`);
    expect(await withDiscord(env, DISCORD)).toHaveLength(0);
    expect(await x.db.select().from(characters).where(eq(characters.guid, x.gorrak.guid))).toHaveLength(0);

    // Discord lié par OAuth à un membre de la guilde
    await x.db.update(users).set({ discordId: "700000000000000013", discordUsername: "Membre_1" }).where(eq(users.id, x.s.p.Membre!.user.id));
    const member = await x.link(x.s.owner, [x.gorrak.guid], "700000000000000013");
    expect(member.statusCode).toBe(409);
    expect(member.json().error).toBe(`Ce Discord est celui de ${nm(x.s.p.Membre!)} : rattache ses inscriptions à son compte.`);
    // Le même, d'un compte qui n'est pas dans la guilde
    const stranger = await scene(env, "Lien Trois Ailleurs");
    await x.db.update(users).set({ discordId: "700000000000000014" }).where(eq(users.id, stranger.owner.user.id));
    const other = await x.link(x.s.owner, [x.gorrak.guid], "700000000000000014");
    expect(other.statusCode).toBe(409);
    expect(other.json().error).toBe("Ce Discord a un compte sur le site : invite-le dans la guilde.");
    // Un Discord inconnu de la guilde, un flocon invalide, trop de persos
    expect((await x.link(x.s.owner, [x.gorrak.guid], "700000000000000015")).statusCode).toBe(404);
    expect((await x.link(x.s.owner, [x.gorrak.guid], "12345")).statusCode).toBe(400);
    expect((await x.link(x.s.owner, [x.gorrak.guid, x.gorrak.guid])).statusCode).toBe(400);
    expect((await x.link(x.s.owner, [])).statusCode).toBe(400);
  });

  it("deux liens en même temps : un seul compte", async () => {
    const DISCORD = "700000000000000016";
    const x = await linkScene("Lien Quatre", DISCORD);
    const [a, b] = await Promise.all([x.link(x.s.owner, [x.gorrak.guid, x.gorrbank.guid]), x.link(x.s.owner, [x.gorrak.guid, x.gorrbank.guid])]);
    expect([a.statusCode, b.statusCode].sort(), `${a.body}\n${b.body}`).toEqual([201, 409]);
    expect(await withDiscord(env, DISCORD)).toHaveLength(1);
    expect(await x.db.select().from(characters).where(eq(characters.guid, x.gorrak.guid))).toHaveLength(1);

    // Deux persos différents pour le même Discord, en même temps : le second lien réutilise le compte du premier
    const y = await linkScene("Lien Quatre Bis", "700000000000000023");
    const [c, d] = await Promise.all([y.link(y.s.owner, [y.gorrak.guid]), y.link(y.s.owner, [y.kaeldra.guid])]);
    expect([c.statusCode, d.statusCode], `${c.body}\n${d.body}`).toEqual([201, 201]);
    expect([c.json().reused, d.json().reused].sort()).toEqual([false, true]);
    const [ph] = await withDiscord(env, "700000000000000023");
    expect((await x.db.select().from(characters).where(eq(characters.userId, ph!.id))).map(f => f.guid).sort()).toEqual([y.gorrak.guid, y.kaeldra.guid].sort());
  });

  it("une fiche créée entre-temps pour le même perso : refusé, sans doublon", async () => {
    const DISCORD = "700000000000000017";
    const x = await linkScene("Lien Cinq", DISCORD);
    // « Créer sa fiche… » en cours (verrou du perso pris, fiche pas encore enregistrée) quand l'officier clique « Lier »
    let pending!: ReturnType<typeof x.link>;
    await x.db.transaction(async tx => {
      await lockFiche(tx, x.gorrak.guid);
      const [c] = await tx.insert(characters).values({ userId: x.s.p.Membre!.user.id, name: "Gorrak", cls: "Warrior", level: 60, guid: x.gorrak.guid }).returning();
      await assignCharacter(tx, x.s.g.id, c!.id, x.s.p.Membre!.user.id);
      pending = x.link(x.s.owner, [x.gorrak.guid]);
      await new Promise(r => setTimeout(r, 300));
    });
    const r = await pending;
    expect(r.statusCode, r.body).toBe(409);
    expect(r.json().error).toBe(`Gorrak a déjà une fiche sur le site (« Gorrak », de ${nm(x.s.p.Membre!)}).`);
    expect(await x.db.select().from(characters).where(eq(characters.guid, x.gorrak.guid))).toHaveLength(1);
    expect(await withDiscord(env, DISCORD)).toHaveLength(0);
    // Et en même temps que « Créer sa fiche… » sur un autre perso (seul, à personne) : un seul des deux l'a
    const [a, b] = await Promise.all([
      x.link(x.s.owner, [x.kaeldra.guid]),
      x.s.owner.c.post(x.url(`/guild/members/${x.kaeldra.guid}/fiche`), { userId: x.s.p.Membre!.user.id, name: "Kaeldra" }),
    ]);
    expect([a.statusCode, b.statusCode].sort(), `${a.body}\n${b.body}`).toEqual([201, 409]);
    expect(await x.db.select().from(characters).where(eq(characters.guid, x.kaeldra.guid))).toHaveLength(1);
  });

  it("le même Discord lié dans une 2e guilde réutilise le compte", async () => {
    const DISCORD = "700000000000000018";
    const a = await linkScene("Lien Six", DISCORD);
    const ra = await a.link(a.s.owner, [a.gorrak.guid]);
    expect(ra.statusCode, ra.body).toBe(201);
    const b = await linkScene("Lien Six Bis", DISCORD);
    const rb = await b.link(b.s.owner, [b.gorrak.guid, b.gorrbank.guid]);
    expect(rb.statusCode, rb.body).toBe(201);
    expect(rb.json()).toMatchObject({ reused: true, user: { id: ra.json().user.id }, converted: { raids: 1 } });
    const uid = ra.json().user.id as string;
    expect(await withDiscord(env, DISCORD)).toHaveLength(1);
    const ms = await a.db.select().from(groupMembers).where(eq(groupMembers.userId, uid));
    expect(ms.map(mm => mm.groupId).sort()).toEqual([a.s.g.id, b.s.g.id].sort());
    // Chaque guilde a ses fiches, chacune son main
    const ranged = await a.db.select().from(groupCharacters).where(eq(groupCharacters.userId, uid));
    expect(ranged.filter(r => r.groupId === a.s.g.id)).toHaveLength(1);
    expect(ranged.filter(r => r.groupId === b.s.g.id)).toHaveLength(2);
    expect(ranged.filter(r => r.isMain)).toHaveLength(2);
  });

  it("rattacher les ✱ d'un membre", async () => {
    const DISCORD = "700000000000000019";
    const x = await linkScene("Lien Sept", DISCORD, "Membre#7");
    // Le membre lie son Discord après s'être inscrit librement
    await x.db.update(users).set({ discordId: DISCORD, discordUsername: "Membre#7" }).where(eq(users.id, x.s.p.Membre!.user.id));
    const guests = (await x.s.owner.c.get(x.url("/discord-guests"))).json().guests;
    expect(guests).toEqual([expect.objectContaining({ discordUserId: DISCORD, account: { userId: x.s.p.Membre!.user.id, displayName: nm(x.s.p.Membre!), member: true, placeholder: false } })]);
    expect((await x.s.p.Membre!.c.post(x.url(`/discord-guests/${DISCORD}/adopt`))).statusCode).toBe(403);
    const r = await x.s.owner.c.post(x.url(`/discord-guests/${DISCORD}/adopt`));
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().converted).toMatchObject({ raids: 1 });
    const [su] = await x.db.select().from(raidSignups).where(eq(raidSignups.raidId, x.raid.id));
    expect(su).toMatchObject({ userId: x.s.p.Membre!.user.id, discordUserId: null });
    const [ev] = await x.db.select().from(auditEvents).where(and(eq(auditEvents.groupId, x.s.g.id), eq(auditEvents.type, "guest_signups_adopted")));
    expect(ev!.meta).toMatchObject({ converted: { raids: 1 } });
    // Un Discord sans compte
    const none = await x.s.owner.c.post(x.url("/discord-guests/700000000000000020/adopt"));
    expect(none.statusCode).toBe(404);
    expect(none.json().error).toBe("Ce Discord n'a pas de compte membre de la guilde.");
  });

  it("lier de nouveau : sa propre fiche du perso, rangée nulle part, revient dans la guilde", async () => {
    const DISCORD = "700000000000000053";
    const x = await linkScene("Lien Neuf", DISCORD);
    const l = await x.link(x.s.owner, [x.gorrak.guid]);
    expect(l.statusCode, l.body).toBe(201);
    const uid = l.json().user.id as string, fiche = l.json().characters[0].id as string;
    // Un officier retire la fiche de la guilde (Membres) : elle n'est plus rangée nulle part, et lui seul pourrait l'y remettre
    const out = await x.s.owner.c.put(`/api/groups/${x.s.g.id}/characters/${fiche}`, { assigned: false });
    expect(out.statusCode, out.body).toBe(200);
    expect(await x.db.select().from(groupCharacters).where(eq(groupCharacters.characterId, fiche))).toHaveLength(0);

    const r = await x.link(x.s.owner, [x.gorrak.guid]);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ reused: true, user: { id: uid }, characters: [{ id: fiche, name: "Gorrak" }] });
    expect(await x.db.select().from(characters).where(eq(characters.guid, x.gorrak.guid))).toEqual([expect.objectContaining({ id: fiche, userId: uid })]);
    expect(await x.db.select().from(groupCharacters).where(eq(groupCharacters.characterId, fiche)))
      .toEqual([expect.objectContaining({ groupId: x.s.g.id, userId: uid, isMain: true })]);
  });

  it("« Créer sa fiche… » pour un compte sans connexion : jamais le perso d'un joueur qui a un compte", async () => {
    const DISCORD = "700000000000000054";
    const x = await linkScene("Lien Dix", DISCORD);
    const l = await x.link(x.s.owner, [x.gorrak.guid]);
    expect(l.statusCode, l.body).toBe(201);
    const uid = l.json().user.id as string;
    // Morwyn est rattaché à Membre (sans fiche) : c'est à lui de la créer
    const morwyn = await x.s.owner.c.post(x.url(`/guild/members/${x.morwyn.guid}/fiche`), { userId: uid, name: "Morwyn" });
    expect(morwyn.statusCode, morwyn.body).toBe(409);
    expect(morwyn.json().error).toBe(`Morwyn est à ${nm(x.s.p.Membre!)}, qui a un compte : il crée sa fiche lui-même.`);
    expect(await x.db.select().from(characters).where(eq(characters.guid, x.morwyn.guid))).toHaveLength(0);
    // Un perso à personne : sa fiche est créée sur le compte sans connexion
    const kaeldra = await x.s.owner.c.post(x.url(`/guild/members/${x.kaeldra.guid}/fiche`), { userId: uid, name: "Kaeldra" });
    expect(kaeldra.statusCode, kaeldra.body).toBe(201);
    // Pour un membre qui a un compte, rien ne change : l'officier crée la fiche de Morwyn sur le compte de Brakka
    const brakka = await x.s.owner.c.post(x.url(`/guild/members/${x.morwyn.guid}/fiche`), { userId: x.s.p.Brakka!.user.id, name: "Morwyn" });
    expect(brakka.statusCode, brakka.body).toBe(201);
  });

  describe("sur Discord", () => {
    const KEY = { authorization: "Bearer secret-interne-de-test-assez-long-0123456789" };
    const get = (url: string) => internal.inject({ method: "GET", url, headers: KEY });
    const msg = (r: { json(): unknown }) => JSON.stringify(r.json());

    it("le compte sans connexion s'inscrit avec son perso mais ne crée rien", async () => {
      const DISCORD = "700000000000000041";
      const x = await linkScene("Discord Un", DISCORD);
      expect((await x.link(x.s.owner, [x.gorrak.guid])).statusCode).toBe(201);
      const g = (await x.db.select().from(groups).where(eq(groups.id, x.s.g.id)))[0]!;
      const ch = { guildId: g.discordGuildId!, channelId: g.discordChannelId!, discordUserId: DISCORD };

      const c = await get(`/internal/discord/raids/${x.raid.id}/choices?discordUserId=${DISCORD}`);
      expect(c.json()).toMatchObject({ mode: "member", characters: [expect.objectContaining({ name: "Gorrak" })] });
      const su = await bot(`/internal/discord/raids/${x.raid.id}/signup`, { discordUserId: DISCORD, discordName: "Gorrak_77", status: "present", characterId: c.json().characters[0].id });
      expect(su.statusCode, su.body).toBe(200);
      expect(su.json().placeholder).toBe(true);

      const refused = [
        await bot("/internal/discord/raids", { ...ch, name: "Onyxia", scheduledAt: new Date(Date.now() + 72 * HOUR_MS).toISOString() }),
        await bot("/internal/discord/outings", { ...ch, dungeon: "stratholme", day: "2027-01-05", at: null }),
        await bot("/internal/discord/polls", { ...ch, kind: "choice", question: "Quel soir ?", options: [{ label: "Lundi" }, { label: "Mardi" }] }),
      ];
      for (const r of refused) {
        expect(r.statusCode, r.body).toBe(403);
        expect(msg(r)).toContain("Réservé aux membres qui ont un compte sur le site");
      }
    });

    it("relance : pas de MP au compte sans connexion", async () => {
      const DISCORD = "700000000000000042";
      const x = await linkScene("Discord Deux", DISCORD);
      expect((await x.link(x.s.owner, [x.gorrak.guid])).statusCode).toBe(201);
      // Pas inscrit : il reste sans réponse
      await x.db.delete(raidSignups).where(eq(raidSignups.raidId, x.raid.id));
      const [u] = await withDiscord(env, DISCORD);
      expect(u!.discordReminders).toBe(true);
      // « Relancer maintenant » refuse quand personne n'est joignable : on pose la demande comme le site le ferait
      const r = await x.s.owner.c.post(x.url(`/raids/${x.raid.id}/nudge`), {});
      expect(r.statusCode, r.body).toBe(400);
      await x.db.update(raids).set({ nudgeRequestedAt: new Date() }).where(eq(raids.id, x.raid.id));
      const claim = (await bot("/internal/discord/nudges/claim", {})).json().nudges.find((n: { view: { raid: { id: string } } }) => n.view.raid.id === x.raid.id);
      expect(claim.recipients.find((p: { discordUserId: string }) => p.discordUserId === DISCORD)).toBeUndefined();
      expect(claim.unreachable).toContainEqual({ name: "Gorrak", why: "no-account" });
    });

    it("rappel de la veille : traité en inscrit sans compte (« Me désinscrire » arrête les rappels)", async () => {
      const DISCORD = "700000000000000044";
      const x = await linkScene("Discord Quatre", DISCORD);
      expect((await x.link(x.s.owner, [x.gorrak.guid])).statusCode).toBe(201);
      await x.db.update(raids).set({ scheduledAt: new Date(Date.now() + 5 * HOUR_MS) }).where(eq(raids.id, x.raid.id));
      type Reminder = { view: { raid: { id: string } }; recipients: { discordUserId: string; guest: boolean; name: string }[] };
      let mine: Reminder | undefined;
      for (let i = 0; i < 20 && !mine; i++) {
        const rs = (await bot("/internal/discord/reminders/claim", {})).json().reminders as Reminder[];
        if (!rs.length) break;
        mine = rs.find(r => r.view.raid.id === x.raid.id);
      }
      expect(mine?.recipients).toEqual([expect.objectContaining({ discordUserId: DISCORD, guest: true, name: expect.stringContaining("Gorrak") })]);
    });

    it("membre d'une autre guilde seulement : inscription libre, sans « Ton Discord est lié au site »", async () => {
      const DISCORD = "700000000000000045";
      const a = await linkScene("Discord Cinq", DISCORD);
      expect((await a.link(a.s.owner, [a.gorrak.guid])).statusCode).toBe(201);
      const b = await linkScene("Discord Cinq Bis", DISCORD);
      const c = await get(`/internal/discord/raids/${b.raid.id}/choices?discordUserId=${DISCORD}`);
      expect(c.statusCode, c.body).toBe(200);
      expect(c.json()).toMatchObject({ mode: "guest", linked: false });
      const [o] = await b.db.insert(outings).values({
        groupId: b.s.g.id, dungeon: "stockade", title: "The Stockade", day: new Date().toISOString().slice(0, 10), expiresAt: new Date(Date.now() + 5 * HOUR_MS), creatorName: "Kaeldra",
      }).returning();
      const oc = await get(`/internal/discord/outings/${o!.id}/choices?discordUserId=${DISCORD}&role=Tank`);
      expect(oc.statusCode, oc.body).toBe(200);
      expect(oc.json()).toMatchObject({ mode: "guest", linked: false });
      // Un vrai compte lié par OAuth, pas membre de la guilde : toujours « lié »
      const stranger = await signedIn(env, "DiscordCinqAilleurs");
      await b.db.update(users).set({ discordId: "700000000000000046" }).where(eq(users.id, stranger.user.id));
      expect((await get(`/internal/discord/raids/${b.raid.id}/choices?discordUserId=700000000000000046`)).json()).toMatchObject({ mode: "guest", linked: true });
      expect((await get(`/internal/discord/outings/${o!.id}/choices?discordUserId=700000000000000046&role=Tank`)).json()).toMatchObject({ mode: "guest", linked: true });
    });

    it("Demander à est refusé pour le perso d'un compte sans connexion", async () => {
      const DISCORD = "700000000000000043";
      const x = await linkScene("Discord Trois", DISCORD);
      const l = (await x.link(x.s.owner, [x.gorrak.guid])).json();
      const r = await x.s.owner.c.post(x.url(`/raids/${x.raid.id}/asks`), { characterId: l.characters[0].id, spec: "Protection" });
      expect(r.statusCode, r.body).toBe(400);
      expect(msg(r)).toContain("Un joueur sans compte ne reçoit pas de demande : contacte-le sur Discord.");
    });
  });

  it("liste des inscrits Discord", async () => {
    const DISCORD = "700000000000000021";
    const x = await linkScene("Lien Huit", DISCORD);
    // Un autre Discord a voté plus tard à un sondage de la guilde
    const [p] = await x.db.insert(polls).values({ groupId: x.s.g.id, kind: "choice", question: "Quel soir ?", options: [{ label: "Mardi" }] as never, creatorName: "Gorrak" }).returning();
    await x.db.insert(pollVotes).values({ pollId: p!.id, voterKey: "d:700000000000000022", discordUserId: "700000000000000022", name: "Brindille", yes: [0], maybe: [], updatedAt: new Date(Date.now() + 60e3) });
    const r = await x.s.owner.c.get(x.url("/discord-guests"));
    expect(r.statusCode, r.body).toBe(200);
    const guests = r.json().guests as { discordUserId: string; name: string; raids: number; account: unknown; firstAt: string; lastAt: string }[];
    expect(guests.map(gu => [gu.discordUserId, gu.name, gu.raids, gu.account])).toEqual([
      ["700000000000000022", "Brindille", 0, null], [DISCORD, "Gorrak_77", 1, null]]);
    expect(Date.parse(guests[1]!.lastAt)).toBeGreaterThan(0);
    // Première inscription (« inscrit à N raids depuis le … ») : au plus tard la dernière
    expect(Date.parse(guests[1]!.firstAt)).toBeGreaterThan(0);
    expect(Date.parse(guests[1]!.firstAt)).toBeLessThanOrEqual(Date.parse(guests[1]!.lastAt));
    expect(guests[0]!.firstAt).toBe(guests[0]!.lastAt);
    expect((await x.s.p.Membre!.c.get(x.url("/discord-guests"))).statusCode).toBe(403);

    // Brindille a un compte sur le site, hors de la guilde : on dit seulement qu'il existe (ni pseudo ni identifiant)
    const ailleurs = await signedIn(env, "BrindilleAilleurs");
    await x.db.update(users).set({ discordId: "700000000000000022" }).where(eq(users.id, ailleurs.user.id));
    const again = (await x.s.owner.c.get(x.url("/discord-guests"))).json().guests as { discordUserId: string; account: unknown }[];
    expect(again.find(gu => gu.discordUserId === "700000000000000022")!.account).toEqual({ userId: null, displayName: "", member: false, placeholder: false });
  });

  describe("supprimer un compte sans connexion", () => {
    /** Lie le ✱ (Gorrak + Gorrbank) puis rend le compte et son inscription. */
    async function linked(name: string, discord: string) {
      const x = await linkScene(name, discord);
      const r = await x.link(x.s.owner, [x.gorrak.guid, x.gorrbank.guid]);
      expect(r.statusCode, r.body).toBe(201);
      return { ...x, uid: r.json().user.id as string };
    }
    const memberIds = async (x: { s: { get: <T>(s: Signed, p: string) => Promise<T>; owner: Signed } }) =>
      (await x.s.get<{ members: { userId: string }[] }>(x.s.owner, "")).members.map(mm => mm.userId);

    it("ses inscriptions redeviennent ✱, à leur place dans la compo", async () => {
      const DISCORD = "700000000000000031";
      const x = await linked("Retrait Un", DISCORD);
      // Un vote de sondage fait sous son compte
      const [p] = await x.db.insert(polls).values({ groupId: x.s.g.id, kind: "choice", question: "Quel soir ?", options: [{ label: "Mardi" }] as never, creatorName: "Gorrak" }).returning();
      await x.db.insert(pollVotes).values({ pollId: p!.id, voterKey: `u:${x.uid}`, userId: x.uid, name: "Gorrak", yes: [0], maybe: [] });

      expect((await x.s.p.Membre!.c.del(x.url(`/placeholders/${x.uid}`))).statusCode).toBe(403);
      const r = await x.s.owner.c.del(x.url(`/placeholders/${x.uid}`));
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json()).toEqual({ restored: 1, fiches: 2, deleted: true });

      const [su] = await x.db.select().from(raidSignups).where(eq(raidSignups.raidId, x.raid.id));
      expect(su).toMatchObject({ id: x.guest.id, userId: null, discordUserId: DISCORD, displayName: "Gorrak_77", cls: "Warrior", spec: "Protection", characterId: null });
      const [row] = await x.db.select({ slots: raids.slots }).from(raids).where(eq(raids.id, x.raid.id));
      expect(row!.slots).toEqual([{ group: 1, pos: 1, signupId: x.guest.id }]);
      const raid = (await x.s.owner.c.get(x.url(`/raids/${x.raid.id}`))).json();
      expect(raid.signups[0]).toMatchObject({ userId: null, discordUserId: DISCORD });
      // Vote : redevenu libre
      const [v] = await x.db.select().from(pollVotes).where(eq(pollVotes.pollId, p!.id));
      expect(v).toMatchObject({ voterKey: `d:${DISCORD}`, userId: null, discordUserId: DISCORD });

      // Plus membre, plus de fiches, Gorrak de nouveau sans fiche ; le compte n'existe plus
      expect(await memberIds(x)).not.toContain(x.uid);
      expect(await x.db.select().from(characters).where(eq(characters.userId, x.uid))).toHaveLength(0);
      expect(await x.db.select().from(users).where(eq(users.id, x.uid))).toHaveLength(0);
      const g = await x.s.guild();
      expect(JSON.stringify(g)).not.toContain(x.uid);
      expect((await x.db.select().from(guildPlayers).where(eq(guildPlayers.userId, x.uid)))).toHaveLength(0);
      const [ev] = await x.db.select().from(auditEvents).where(and(eq(auditEvents.groupId, x.s.g.id), eq(auditEvents.type, "placeholder_removed")));
      expect(ev!.meta).toMatchObject({ target: x.uid, restored: 1, fiches: 2, deleted: true });
      // Il est de nouveau proposé
      const guests = (await x.s.owner.c.get(x.url("/discord-guests"))).json().guests as { discordUserId: string; account: unknown }[];
      expect(guests.find(gu => gu.discordUserId === DISCORD)).toMatchObject({ account: null });
      // Et on peut le relier
      expect((await x.link(x.s.owner, [x.gorrak.guid])).statusCode).toBe(201);
    });

    it("sa classe gardée quand l'inscription n'avait pas de fiche, 404 pour un vrai compte", async () => {
      const DISCORD = "700000000000000032";
      const x = await linked("Retrait Deux", DISCORD);
      // Inscription sans fiche (Mage inscrit, lié à un Guerrier) : classe et spé restent
      await x.db.update(raidSignups).set({ cls: "Mage", spec: "Feu", characterId: null }).where(eq(raidSignups.id, x.guest.id));
      const missing = await x.s.owner.c.del(x.url(`/placeholders/${x.s.p.Membre!.user.id}`));
      expect(missing.statusCode).toBe(404);
      expect((await x.s.owner.c.del(x.url(`/placeholders/${randomUUID()}`))).statusCode).toBe(404);
      expect((await x.s.owner.c.del(x.url(`/placeholders/${x.uid}`))).statusCode).toBe(200);
      const [su] = await x.db.select().from(raidSignups).where(eq(raidSignups.id, x.guest.id));
      expect(su).toMatchObject({ userId: null, cls: "Mage", spec: "Feu", characterId: null });
      // Un compte déjà retiré : 404
      expect((await x.s.owner.c.del(x.url(`/placeholders/${x.uid}`))).statusCode).toBe(404);
    });

    it("lié dans deux guildes : l'autre ne perd rien", async () => {
      const DISCORD = "700000000000000033";
      const a = await linked("Retrait Trois", DISCORD);
      const b = await linkScene("Retrait Trois Bis", DISCORD);
      const rb = await b.link(b.s.owner, [b.gorrak.guid]);
      expect(rb.statusCode, rb.body).toBe(201);
      expect(rb.json().user.id).toBe(a.uid);

      const r = await a.s.owner.c.del(a.url(`/placeholders/${a.uid}`));
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json()).toMatchObject({ restored: 1, fiches: 2, deleted: false });
      // Guilde A : plus de fiches ; guilde B : membre, fiche et inscription intactes
      expect(await a.db.select().from(groupMembers).where(and(eq(groupMembers.groupId, a.s.g.id), eq(groupMembers.userId, a.uid)))).toHaveLength(0);
      expect(await a.db.select().from(groupCharacters).where(eq(groupCharacters.groupId, a.s.g.id))).toEqual(expect.not.arrayContaining([expect.objectContaining({ userId: a.uid })]));
      const left = await a.db.select().from(groupCharacters).where(and(eq(groupCharacters.groupId, b.s.g.id), eq(groupCharacters.userId, a.uid)));
      expect(left).toHaveLength(1);
      const [ub] = await a.db.select().from(users).where(eq(users.id, a.uid));
      expect(ub).toMatchObject({ placeholder: true, discordId: DISCORD });
      const [sb] = await a.db.select().from(raidSignups).where(eq(raidSignups.raidId, b.raid.id));
      expect(sb).toMatchObject({ userId: a.uid, characterId: left[0]!.characterId });
      const [rowB] = await a.db.select({ slots: raids.slots }).from(raids).where(eq(raids.id, b.raid.id));
      expect(rowB!.slots).toEqual([{ group: 1, pos: 1, characterId: left[0]!.characterId }]);
      // Guilde A : inscription ✱
      const [sa] = await a.db.select().from(raidSignups).where(eq(raidSignups.raidId, a.raid.id));
      expect(sa).toMatchObject({ userId: null, discordUserId: DISCORD });
      // Le retirer de B le supprime
      const r2 = await b.s.owner.c.del(b.url(`/placeholders/${a.uid}`));
      expect(r2.json()).toMatchObject({ restored: 1, fiches: 1, deleted: true });
    });

    it("guilde supprimée : son compte sans connexion part avec elle, fiches comprises ; le même perso se relie ailleurs", async () => {
      const DISCORD = "700000000000000051";
      const x = await linked("Guilde Supprimée Un", DISCORD);
      const del = await x.s.owner.c.del(`/api/groups/${x.s.g.id}`);
      expect(del.statusCode, del.body).toBe(200);
      expect(await x.db.select().from(users).where(eq(users.id, x.uid))).toHaveLength(0);
      expect(await withDiscord(env, DISCORD)).toHaveLength(0);
      expect(await x.db.select().from(characters).where(eq(characters.userId, x.uid))).toHaveLength(0);
      expect(await x.db.select().from(characters).where(eq(characters.guid, x.gorrak.guid))).toHaveLength(0);
      // Le même perso (même GUID) dans une autre guilde du site : un nouveau compte sans connexion, sans refus
      const y = await linkScene("Guilde Supprimée Un Bis", DISCORD, "Gorrak_77", { gorrak: x.gorrak });
      const r = await y.link(y.s.owner, [x.gorrak.guid]);
      expect(r.statusCode, r.body).toBe(201);
      expect(r.json()).toMatchObject({ reused: false });
      expect(r.json().user.id).not.toBe(x.uid);
    });

    it("guilde supprimée : un compte sans connexion d'une autre guilde reste, sans les fiches de celle-ci", async () => {
      const DISCORD = "700000000000000052";
      const a = await linked("Guilde Supprimée Deux", DISCORD);
      const b = await linkScene("Guilde Supprimée Deux Bis", DISCORD);
      const rb = await b.link(b.s.owner, [b.gorrak.guid]);
      expect(rb.statusCode, rb.body).toBe(201);
      expect(rb.json().user.id).toBe(a.uid);
      const kept = rb.json().characters[0].id as string;

      const del = await a.s.owner.c.del(`/api/groups/${a.s.g.id}`);
      expect(del.statusCode, del.body).toBe(200);
      expect(await withDiscord(env, DISCORD)).toEqual([expect.objectContaining({ id: a.uid, placeholder: true })]);
      expect((await a.db.select().from(groupMembers).where(eq(groupMembers.userId, a.uid))).map(mm => mm.groupId)).toEqual([b.s.g.id]);
      expect((await a.db.select().from(characters).where(eq(characters.userId, a.uid))).map(c => c.id)).toEqual([kept]);
      expect(await a.db.select().from(groupCharacters).where(eq(groupCharacters.userId, a.uid)))
        .toEqual([expect.objectContaining({ groupId: b.s.g.id, characterId: kept, isMain: true })]);
      expect(await a.db.select().from(raidSignups).where(eq(raidSignups.raidId, b.raid.id))).toEqual([expect.objectContaining({ userId: a.uid, characterId: kept })]);
    });

    it("« Retirer de la guilde » passe par la même suppression", async () => {
      const DISCORD = "700000000000000034";
      const x = await linked("Retrait Quatre", DISCORD);
      const r = await x.s.owner.c.del(x.url(`/members/${x.uid}`));
      expect(r.statusCode, r.body).toBe(200);
      const [su] = await x.db.select().from(raidSignups).where(eq(raidSignups.raidId, x.raid.id));
      expect(su).toMatchObject({ userId: null, discordUserId: DISCORD, displayName: "Gorrak_77", cls: "Warrior" });
      const [row] = await x.db.select({ slots: raids.slots }).from(raids).where(eq(raids.id, x.raid.id));
      expect(row!.slots).toEqual([{ group: 1, pos: 1, signupId: x.guest.id }]);
      expect(await x.db.select().from(characters).where(eq(characters.userId, x.uid))).toHaveLength(0);
    });
  });
});

describe("rattacher les ✱ au compte d'un membre", () => {
  const HOUR_MS = 3600e3;
  const bot = (url: string, payload: object) =>
    internal.inject({ method: "POST", url, headers: { authorization: "Bearer secret-interne-de-test-assez-long-0123456789" }, payload });
  let chan = 0;
  const nm = (x: Signed) => (x.user as { id: string; displayName: string }).displayName;

  /**
   * Sfil a un compte, membre de la guilde, et sa fiche « Sfil Dyne » (Voleur, GUID de la liste du jeu), mais n'a jamais lié son
   * Discord : le bot l'inscrit donc en ✱ (Voleur) à un raid à venir, placé dans la compo.
   */
  async function attachScene(name: string, discord: string) {
    const s = await scene(env, name, ["Sfil", "Membre"]);
    const db = env.app.ctx.db;
    const n = String(++chan).padStart(2, "0");
    await db.update(groups).set({ discordGuildId: `9300000000000000${n}`, discordChannelId: `9400000000000000${n}` }).where(eq(groups.id, s.g.id));
    const dyne = m("Sfil Dyne", 60, { cls: "ROGUE" });
    await paste(s.owner, frl({ guild: name, at: NOW() - HOUR_S, members: [dyne] }));
    const url = (p: string) => `/api/groups/${s.g.id}${p}`;
    const f = await s.owner.c.post(url(`/guild/members/${dyne.guid}/fiche`), { userId: s.p.Sfil!.user.id, name: "Sfil Dyne" });
    expect(f.statusCode, f.body).toBe(201);
    const fiche = f.json().character.id as string;
    const raid = (await s.owner.c.post(url("/raids"), { name: "Molten Core", scheduledAt: new Date(Date.now() + 48 * HOUR_MS).toISOString() })).json().raid as { id: string };
    const su = await bot(`/internal/discord/raids/${raid.id}/signup`, { discordUserId: discord, discordName: "Sfil", status: "present", cls: "Rogue", spec: "Combat" });
    expect(su.statusCode, su.body).toBe(200);
    const [guest] = await db.select().from(raidSignups).where(eq(raidSignups.raidId, raid.id));
    await db.update(raids).set({ slots: [{ group: 1, pos: 1, signupId: guest!.id }] }).where(eq(raids.id, raid.id));
    const attach = (who: Signed, body: object, d = discord) => who.c.post(url(`/discord-guests/${d}/attach`), body);
    return { s, db, url, fiche, raid, guest: guest!, attach };
  }

  it("un officier rattache le ✱ au compte de Sfil : inscription et compo sur Sfil Dyne, son Discord reste non lié", async () => {
    const DISCORD = "700000000000000061";
    const x = await attachScene("Rattacher Un", DISCORD);
    const sfil = x.s.p.Sfil!;
    const r = await x.attach(x.s.owner, { userId: sfil.user.id });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ user: { id: sfil.user.id, displayName: nm(sfil) }, converted: { raids: 1, outings: 0, votes: 0 } });

    // L'inscription passe sur son compte, avec sa fiche de la même classe ; sa place de la compo aussi
    const [su] = await x.db.select().from(raidSignups).where(eq(raidSignups.raidId, x.raid.id));
    expect(su).toMatchObject({ id: x.guest.id, userId: sfil.user.id, characterId: x.fiche, discordUserId: null });
    const [row] = await x.db.select({ slots: raids.slots }).from(raids).where(eq(raids.id, x.raid.id));
    expect(row!.slots).toEqual([{ group: 1, pos: 1, characterId: x.fiche }]);
    // Son Discord n'est pas lié à son compte : lui seul peut le faire
    const [u] = await x.db.select().from(users).where(eq(users.id, sfil.user.id));
    expect(u!.discordId).toBeNull();
    // Journal de la guilde
    const [ev] = await x.db.select().from(auditEvents).where(and(eq(auditEvents.groupId, x.s.g.id), eq(auditEvents.type, "guest_signups_adopted")));
    expect(ev).toMatchObject({ userId: x.s.owner.user.id, meta: { target: sfil.user.id, targetName: nm(sfil), converted: { raids: 1, outings: 0, votes: 0 }, by: "officer" } });
    // Il n'est plus dans les inscrits Discord
    const guests = (await x.s.owner.c.get(x.url("/discord-guests"))).json().guests as { discordUserId: string }[];
    expect(guests.find(g => g.discordUserId === DISCORD)).toBeUndefined();
  });

  it("refusés : simple membre, cible hors de la guilde ou sans connexion, Discord déjà porté par un compte, Discord sans inscription", async () => {
    const DISCORD = "700000000000000062";
    const x = await attachScene("Rattacher Deux", DISCORD);
    const sfil = x.s.p.Sfil!.user.id;
    const untouched = async () => {
      const [su] = await x.db.select().from(raidSignups).where(eq(raidSignups.id, x.guest.id));
      expect(su).toMatchObject({ userId: null, discordUserId: DISCORD, characterId: null });
    };

    // Un simple membre : refusé avant même de lire la demande
    expect((await x.attach(x.s.p.Membre!, { userId: sfil })).statusCode).toBe(403);
    expect((await x.attach(x.s.p.Membre!, {})).statusCode).toBe(403);
    expect((await x.attach(x.s.owner, { userId: "Sfil" })).statusCode).toBe(400);

    // Une cible qui n'est pas membre de la guilde (ou qui n'existe pas)
    const stranger = await scene(env, "Rattacher Deux Ailleurs");
    for (const userId of [stranger.owner.user.id, randomUUID()]) {
      const r = await x.attach(x.s.owner, { userId });
      expect(r.statusCode, r.body).toBe(404);
      expect(r.json().error).toBe("Ce joueur n'est pas membre de la guilde du site.");
    }
    // Un compte sans connexion de la guilde
    const ph = randomUUID();
    await x.db.execute(sql`INSERT INTO users (id, display_name, placeholder, discord_id) VALUES (${ph}, 'Gorrak', true, '700000000000000063')`);
    await x.db.execute(sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${x.s.g.id}, ${ph}, 'member')`);
    const toPh = await x.attach(x.s.owner, { userId: ph });
    expect(toPh.statusCode, toPh.body).toBe(404);
    expect(toPh.json().error).toBe("Ce joueur n'est pas membre de la guilde du site.");
    await untouched();

    // Un Discord déjà porté par un compte : membre de la guilde, vrai compte hors de la guilde, compte sans connexion d'une autre guilde
    await x.db.update(users).set({ discordId: "700000000000000064" }).where(eq(users.id, x.s.p.Membre!.user.id));
    const member = await x.attach(x.s.owner, { userId: sfil }, "700000000000000064");
    expect(member.statusCode).toBe(409);
    expect(member.json().error).toBe(`Ce Discord est celui de ${nm(x.s.p.Membre!)} : rattache ses inscriptions à son compte.`);
    await x.db.update(users).set({ discordId: "700000000000000065" }).where(eq(users.id, stranger.owner.user.id));
    const other = await x.attach(x.s.owner, { userId: sfil }, "700000000000000065");
    expect(other.statusCode).toBe(409);
    expect(other.json().error).toBe("Ce Discord a un compte sur le site : invite-le dans la guilde.");
    await x.db.execute(sql`INSERT INTO users (display_name, placeholder, discord_id) VALUES ('Brindille', true, '700000000000000066')`);
    const elsewhere = await x.attach(x.s.owner, { userId: sfil }, "700000000000000066");
    expect(elsewhere.statusCode).toBe(409);
    expect(elsewhere.json().error).toBe("Ce Discord a déjà un compte sans connexion « Brindille », créé dans une autre guilde : lie-le à son perso.");

    // Un Discord sans inscription ni vote dans la guilde
    const none = await x.attach(x.s.owner, { userId: sfil }, "700000000000000067");
    expect(none.statusCode).toBe(404);
    expect(none.json().error).toBe("Ce Discord n'a ni inscription ni vote dans la guilde.");
    await untouched();
    expect(await x.db.select().from(auditEvents).where(and(eq(auditEvents.groupId, x.s.g.id), eq(auditEvents.type, "guest_signups_adopted")))).toHaveLength(0);
  });
});
