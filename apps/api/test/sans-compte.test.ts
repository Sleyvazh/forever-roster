import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { characters, groups, outings, outingSignups, polls, pollVotes, raids, raidSignups } from "../src/db/schema";
import { buildInternalApp } from "../src/internal";
import { assignCharacter } from "../src/lib/group-characters";
import { MERGE_PLAN } from "../src/lib/placeholder-merge";
import { adoptGuestSignups } from "../src/lib/placeholders";
import { scene } from "./guild-helpers";
import { setup, type TestEnv } from "./helpers";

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
