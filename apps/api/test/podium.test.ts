import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditEvents, groupMembers, raidLogs, raids, raidSummaries, users } from "../src/db/schema";
import { buildInternalApp } from "../src/internal";
import { sampleReport } from "./fixtures/wcl-report";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/**
 * Résumé du raid et podium (Warcraft Logs, 30/11/2026) : poser un rapport, rattachement au raid, droits, mise à jour,
 * retrait, page publique, et /logs côté bot.
 */

const CODE = "aBcD1234eFgH5678";
const LINK = `https://forever.warcraftlogs.com/reports/${CODE}#fight=last`;
let env: TestEnv;
/** Réponse de Warcraft Logs pour le prochain appel à l'API (le jeton est toujours accordé). */
let wclAnswer: () => unknown = () => ({ data: { reportData: { report: sampleReport(start) } } });
let wclCalls = 0;
let start = Date.parse("2026-11-26T20:30:00Z");

beforeAll(async () => {
  env = await setup({ WCL_CLIENT_ID: "id", WCL_CLIENT_SECRET: "secret" });
  env.fetchMock.impl = (async (input: string | URL) => {
    const url = String(input);
    if (url.endsWith("/oauth/token")) return Response.json({ access_token: "tok", expires_in: 3600 });
    if (url.includes("warcraftlogs.com/api/v2")) { wclCalls++; return Response.json(wclAnswer()); }
    throw new Error(`réseau désactivé en test : ${url}`);
  }) as typeof fetch;
});
afterAll(async () => { await env.close(); });
beforeEach(() => { wclAnswer = () => ({ data: { reportData: { report: sampleReport(start) } } }); });

const db = () => env.app.ctx.db;
type Signed = Awaited<ReturnType<typeof signedIn>>;
let discord = 920000000000000000n;
let n = 0;

/** Guilde Forever : un chef (propriétaire), un officier, un membre ; un raid créé par le membre, jeudi 21:00 Paris. */
async function scene() {
  const tag = `P${++n}`;
  const chef = await signedIn(env, `${tag}Chef`);
  const g = (await chef.c.post("/api/groups", { name: `Podium ${tag}` })).json().group as { id: string };
  const inv = (await chef.c.post(`/api/groups/${g.id}/invites`, { maxUses: 20, expiresInHours: 24 })).json().invite;
  const p: Record<string, Signed> = { Chef: chef };
  for (const name of ["Offi", "Membre", "Autre"]) {
    const s = await signedIn(env, `${tag}${name}`);
    await s.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
    p[name] = s;
  }
  await db().update(groupMembers).set({ role: "officer" }).where(eq(groupMembers.userId, p.Offi!.user.id));
  for (const s of Object.values(p)) await db().update(users).set({ discordId: String(++discord) }).where(eq(users.id, s.user.id));
  const [raid] = await db().insert(raids).values({ groupId: g.id, name: "Molten Core", scheduledAt: new Date("2026-11-26T20:00:00Z"), createdBy: p.Membre!.user.id }).returning();
  return { g, p, raid: raid!, base: `/api/groups/${g.id}/raid-summaries` };
}

describe("poser un rapport", () => {
  it("un officier pose le lien : résumé, rattachement au raid à 30 min près, page publique", async () => {
    const { g, p, raid, base } = await scene();
    await db().insert(raidLogs).values({
      raidId: raid.id, startedAt: new Date(start), endedAt: new Date(start + 3 * 3_600_000),
      attendees: [{ name: "Gorrak", first: 0, last: 1, samples: 3 }, { name: "Thalwen", first: 0, last: 1, samples: 3 }],
      loot: [{ itemId: 16800, name: "Bottes d'Arcaniste", at: 0, boss: "Lucifron" }],
    });
    const r = await p.Offi!.c.post(base, { link: LINK });
    expect(r.statusCode).toBe(201);
    const v = r.json().summary;
    expect(v.raidId).toBe(raid.id);
    expect(v.summary.bosses).toEqual([{ name: "Lucifron", kill: true, tries: 2 }]);
    expect(v.summary.podium.map((x: { name: string }) => x.name)).toEqual(["Thalwen"]);
    expect(v.reportUrl).toBe(`https://forever.warcraftlogs.com/reports/${CODE}`);
    expect(v.url).toMatch(new RegExp(`/resume/${v.slug}$`));
    expect(v.present).toEqual(["Gorrak", "Thalwen"]);
    expect(v.loot).toEqual([{ itemId: 16800, name: "Bottes d'Arcaniste" }]);
    // Sans connexion
    const pub = await env.app.inject({ method: "GET", url: `/api/public/raid-summaries/${v.slug}` });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().summary).toMatchObject({ slug: v.slug, raidName: "Molten Core", canManage: false });
    // Jamais de chiffre par joueur hors du serveur (les morts n'y sont qu'un total) ; gardés en base pour les hauts faits
    expect(pub.json().summary.summary.players).toBeUndefined();
    expect(JSON.stringify(pub.json())).not.toMatch(/"deaths":\s*\d+,\s*"fights"/);
    expect(v.summary.players).toBeUndefined();
    const [stored] = await db().select().from(raidSummaries).where(eq(raidSummaries.id, v.id));
    expect(stored!.summary.players.length).toBe(3);
    // Depuis la page du raid
    const onRaid = await p.Membre!.c.get(`/api/groups/${g.id}/raids/${raid.id}/raid-summary`);
    expect(onRaid.json().summary.slug).toBe(v.slug);
    expect(onRaid.json().summary.canManage).toBe(false);
    expect(onRaid.json()).toMatchObject({ configured: true, canPost: true });
    expect((await p.Autre!.c.get(`/api/groups/${g.id}/raids/${raid.id}/raid-summary`)).json().canPost).toBe(false);
  });

  it("rapport à plus de 4 h de tout raid : résumé sans raid (donjon)", async () => {
    const { p, base } = await scene();
    start = Date.parse("2026-11-27T12:00:00Z");
    try {
      const v = (await p.Chef!.c.post(base, { link: CODE })).json().summary;
      expect(v.raidId).toBeNull();
    } finally { start = Date.parse("2026-11-26T20:30:00Z"); }
  });

  it("droits : le créateur du raid rattaché peut, un simple membre non", async () => {
    const { p, base } = await scene();
    expect((await p.Autre!.c.post(base, { link: LINK })).statusCode).toBe(403);
    expect((await p.Membre!.c.post(base, { link: LINK })).statusCode).toBe(201);
    // Hors guilde
    const stranger = await signedIn(env);
    expect((await stranger.c.post(base, { link: LINK })).statusCode).toBe(404);
  });

  it("recoller le même rapport : même lien, résumé à jour ; pas plus d'une fois par minute", async () => {
    const { p, base } = await scene();
    const a = (await p.Offi!.c.post(base, { link: LINK })).json().summary;
    await db().update(raidSummaries).set({ updatedAt: new Date(Date.now() - 120_000) }).where(eq(raidSummaries.id, a.id));
    wclAnswer = () => ({ data: { reportData: { report: { ...sampleReport(start), title: "MC jeudi (complet)" } } } });
    const b = await p.Offi!.c.post(base, { link: LINK });
    expect(b.statusCode).toBe(200);
    expect(b.json().summary).toMatchObject({ id: a.id, slug: a.slug, summary: { title: "MC jeudi (complet)" } });
    const again = await p.Offi!.c.post(`/api/raid-summaries/${a.id}/refresh`);
    expect(again.statusCode).toBe(429);
  });

  it("erreurs : lien illisible, rapport privé, introuvable, sans boss, sans clé", async () => {
    const { p, base } = await scene();
    const calls = wclCalls;
    const bad = await p.Offi!.c.post(base, { link: "https://example.com/reports/aBcD1234eFgH5678" });
    expect(bad.statusCode).toBe(400);
    expect(wclCalls).toBe(calls);
    wclAnswer = () => ({ errors: [{ message: "You do not have permission to view this report." }], data: { reportData: { report: null } } });
    expect((await p.Offi!.c.post(base, { link: LINK })).json().error).toMatch(/privé/);
    wclAnswer = () => ({ errors: [{ message: "This report does not exist." }], data: { reportData: { report: null } } });
    expect((await p.Offi!.c.post(base, { link: LINK })).statusCode).toBe(404);
    wclAnswer = () => ({ data: { reportData: { report: { ...sampleReport(start), fights: [] } } } });
    expect((await p.Offi!.c.post(base, { link: LINK })).json().error).toMatch(/boss/);
    expect(await db().select().from(raidSummaries).where(eq(raidSummaries.groupId, (await scene()).g.id))).toHaveLength(0);
  });
});

describe("retirer", () => {
  it("un officier retire : la page publique ne répond plus, noté au journal ; le créateur ne peut pas le remettre", async () => {
    const { g, p, base } = await scene();
    const v = (await p.Membre!.c.post(base, { link: LINK })).json().summary;
    expect((await p.Membre!.c.del(`/api/raid-summaries/${v.id}`)).statusCode).toBe(403);
    expect((await p.Offi!.c.del(`/api/raid-summaries/${v.id}`)).statusCode).toBe(200);
    expect((await env.app.inject({ method: "GET", url: `/api/public/raid-summaries/${v.slug}` })).statusCode).toBe(404);
    const logged = await db().select().from(auditEvents).where(eq(auditEvents.groupId, g.id));
    expect(logged.some(l => l.type === "raid_summary_removed")).toBe(true);
    await db().update(raidSummaries).set({ updatedAt: new Date(Date.now() - 120_000) }).where(eq(raidSummaries.id, v.id));
    expect((await p.Membre!.c.post(base, { link: LINK })).statusCode).toBe(403);
    // Un officier peut le reposer
    const back = await p.Offi!.c.post(base, { link: LINK });
    expect(back.statusCode).toBe(200);
    expect((await env.app.inject({ method: "GET", url: `/api/public/raid-summaries/${v.slug}` })).statusCode).toBe(200);
  });
});

describe("sans clé Warcraft Logs", () => {
  it("le site le dit, sans rien appeler", async () => {
    const bare = await setup();
    try {
      const chef = await signedIn(bare, "SansCle");
      const g = (await chef.c.post("/api/groups", { name: "Sans clé" })).json().group as { id: string };
      const r = await chef.c.post(`/api/groups/${g.id}/raid-summaries`, { link: LINK });
      expect(r.statusCode).toBe(503);
      expect(r.json().error).toMatch(/Warcraft Logs/);
    } finally { await bare.close(); }
  });
});

describe("/logs (bot)", () => {
  it("salon lié, compte lié et droits ; erreurs claires sinon", async () => {
    const internal = await buildInternalApp(env.app.ctx);
    await internal.ready();
    const bot = (url: string, payload: object) =>
      internal.inject({ method: "POST", url, headers: { authorization: "Bearer secret-interne-de-test-assez-long-0123456789" }, payload });
    try {
      const { g, p } = await scene();
      const did = async (s: Signed) => (await db().select({ d: users.discordId }).from(users).where(eq(users.id, s.user.id)))[0]!.d!;
      const guildId = "778000000000000001", raidsChannel = "778000000000000002", logsChannel = "778000000000000009";
      const code = (await p.Chef!.c.post(`/api/groups/${g.id}/discord/code`)).json().code;
      expect((await bot("/internal/discord/bind", { code, guildId, channelId: raidsChannel, discordUserId: await did(p.Chef!) })).statusCode).toBe(200);
      // Salon pas lié, mais seule guilde de ce serveur Discord : c'est elle
      const ok = await bot("/internal/discord/logs", { guildId, channelId: logsChannel, discordUserId: await did(p.Offi!), link: LINK });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().summary).toMatchObject({ raidName: "Molten Core", group: { lang: "fr" } });
      // Simple membre : refusé
      expect((await bot("/internal/discord/logs", { guildId, channelId: logsChannel, discordUserId: await did(p.Autre!), link: LINK })).statusCode).toBe(403);
      // Compte Discord pas lié
      const nobody = await bot("/internal/discord/logs", { guildId, channelId: logsChannel, discordUserId: "778000000000000077", link: LINK });
      expect(nobody.statusCode).toBe(403);
      expect(nobody.json().error).toMatch(/Lie d'abord/);
      // Serveur Discord inconnu
      expect((await bot("/internal/discord/logs", { guildId: "778000000000000555", channelId: logsChannel, discordUserId: await did(p.Offi!), link: LINK })).statusCode).toBe(404);
      // Deux guildes du site sur ce serveur : il faut un salon lié
      const other = await scene();
      const code2 = (await other.p.Chef!.c.post(`/api/groups/${other.g.id}/discord/code`)).json().code;
      await bot("/internal/discord/bind", { code: code2, guildId, channelId: "778000000000000003", discordUserId: await did(other.p.Chef!) });
      const two = await bot("/internal/discord/logs", { guildId, channelId: logsChannel, discordUserId: await did(p.Offi!), link: LINK });
      expect(two.statusCode).toBe(400);
      expect(two.json().error).toMatch(/salon lié/);
      // Dans le salon lié à sa guilde : ça passe (résumé posé il y a plus d'une minute)
      await db().update(raidSummaries).set({ updatedAt: new Date(Date.now() - 120_000) }).where(eq(raidSummaries.groupId, g.id));
      expect((await bot("/internal/discord/logs", { guildId, channelId: raidsChannel, discordUserId: await did(p.Offi!), link: LINK })).statusCode).toBe(200);
    } finally { await internal.close(); }
  });
});
