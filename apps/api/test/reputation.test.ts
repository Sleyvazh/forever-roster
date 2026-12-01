import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEvents, craftOrders, gameGuilds, groupMembers, groups, outings, outingSignups, quests, questTakers, raidLogs, raids, reputationAdjustments, reputationMilestones } from "../src/db/schema";
import { purgeExpired } from "../src/lib/outings";
import { reputationOf, syncMilestones } from "../src/lib/reputation";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/** Réputation envers la guilde (01/12/2026) : gains de chaque source, plafonds, paliers. */

let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });

const db = () => env.app.ctx.db;
type Signed = Awaited<ReturnType<typeof signedIn>>;
let n = 0;

/** Guilde Forever : un chef et des membres, chacun un main (nom = clé + suffixe). */
async function guild(players: string[]) {
  const tag = `R${++n}`;
  const chef = await signedIn(env, `${tag}Chef`);
  const g = (await chef.c.post("/api/groups", { name: `Rep ${tag}` })).json().group as { id: string };
  const inv = (await chef.c.post(`/api/groups/${g.id}/invites`, { maxUses: 20, expiresInHours: 24 })).json().invite;
  const p: Record<string, Signed> = { Chef: chef };
  const chars: Record<string, string> = {};
  for (const name of players) {
    const s = await signedIn(env, `${tag}${name}`);
    await s.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
    p[name] = s;
  }
  for (const [name, s] of Object.entries(p)) {
    const cname = `${name}${tag}`;
    const c = (await s.c.post("/api/characters", { name: cname, race: "Troll", cls: "Mage", spec1: "Frost", level: 60 })).json().character;
    await s.c.put(`/api/groups/${g.id}/characters/${c.id}`, { assigned: true });
    chars[name] = cname;
  }
  return { g, p, chars, tag };
}

const id = (s: Signed) => s.user.id;
const totalOf = async (groupId: string, s: Signed) => (await reputationOf(db(), groupId)).get(id(s))?.total ?? 0;

async function paidQuest(groupId: string, giver: Signed, takers: { s: Signed; state: "paid" | "received" | "validated" | "removed" }[], title = "Du cuir") {
  const [q] = await db().insert(quests).values({ groupId, type: "collect", title, createdBy: id(giver), creatorName: "Donneur" }).returning();
  for (const t of takers) {
    await db().insert(questTakers).values({ questId: q!.id, userId: id(t.s), name: "Preneur", state: t.state,
      paidAt: t.state === "paid" || t.state === "received" ? new Date("2026-11-20T18:00:00Z") : null,
      receivedAt: t.state === "received" ? new Date("2026-11-20T19:00:00Z") : null });
  }
  return q!;
}

describe("gains", () => {
  it("quête faite 250 au preneur, 100 au donneur par preneur payé ; rien avant la remise", async () => {
    const { g, p } = await guild(["Kael", "Vex", "Ori"]);
    await paidQuest(g.id, p.Vex!, [{ s: p.Kael!, state: "received" }, { s: p.Ori!, state: "paid" }, { s: p.Chef!, state: "validated" }]);
    const rep = await reputationOf(db(), g.id);
    expect(rep.get(id(p.Kael!))?.total).toBe(250);
    expect(rep.get(id(p.Ori!))?.total).toBe(250);
    expect(rep.get(id(p.Vex!))?.total).toBe(200);
    expect(rep.get(id(p.Chef!))?.total ?? 0).toBe(0);
    expect(rep.get(id(p.Kael!))?.gains[0]).toMatchObject({ source: "quest", points: 250, label: "Du cuir" });
  });

  it("commande faite : 250 à l'artisan, gardés si la commande est archivée", async () => {
    const { g, p } = await guild(["Kael", "Vex"]);
    const [o] = await db().insert(craftOrders).values({ groupId: g.id, spellId: 1, recipeName: "Robe de soie", requesterId: id(p.Vex!), status: "done", takerId: id(p.Kael!), doneAt: new Date() }).returning();
    await db().insert(craftOrders).values({ groupId: g.id, spellId: 2, recipeName: "Pas finie", requesterId: id(p.Vex!), status: "taken", takerId: id(p.Kael!) });
    // Archivée par l'artisan juste après (avant toute lecture)
    expect((await p.Kael!.c.del(`/api/groups/${g.id}/orders/${o!.id}`)).statusCode).toBe(200);
    expect(await totalOf(g.id, p.Kael!)).toBe(250);
  });

  it("raid : 150 une fois par raid, même avec deux persos présents ; en retard compte, parti tôt non", async () => {
    const { g, p, chars, tag } = await guild(["Kael", "Vex", "Ori"]);
    const alt = (await p.Kael!.c.post("/api/characters", { name: `Alt${tag}`, race: "Troll", cls: "Priest", spec1: "Holy", level: 60 })).json().character;
    await p.Kael!.c.put(`/api/groups/${g.id}/characters/${alt.id}`, { assigned: true });
    const at = Date.parse("2026-11-26T20:00:00Z") / 1000;
    const [raid] = await db().insert(raids).values({ groupId: g.id, name: "Molten Core", scheduledAt: new Date(at * 1000) }).returning();
    await db().insert(raidLogs).values({
      raidId: raid!.id, startedAt: new Date(at * 1000), endedAt: new Date((at + 3 * 3600) * 1000),
      attendees: [
        { name: chars.Kael!, first: at, last: at + 3 * 3600, samples: 100 }, { name: `Alt${tag}`, first: at, last: at + 3 * 3600, samples: 100 },
        { name: chars.Vex!, first: at + 3600, last: at + 3 * 3600, samples: 50 },
        { name: chars.Ori!, first: at, last: at + 1800, samples: 10 },
      ],
      loot: [],
    });
    const rep = await reputationOf(db(), g.id);
    expect(rep.get(id(p.Kael!))?.total).toBe(150);
    expect(rep.get(id(p.Vex!))?.total).toBe(150);
    expect(rep.get(id(p.Ori!))?.total ?? 0).toBe(0);
    expect(rep.get(id(p.Kael!))?.gains[0]).toMatchObject({ source: "raid", label: "Molten Core" });
  });

  it("sortie passée avec une place : 50, gardés après la suppression ; liste d'attente et sortie à venir : rien ; 2 par jour", async () => {
    const { g, p } = await guild(["Kael", "Vex"]);
    const mk = async (title: string, hour: number, past: boolean) => {
      const sched = new Date(`2026-11-20T${String(hour).padStart(2, "0")}:00:00Z`);
      const [o] = await db().insert(outings).values({ groupId: g.id, dungeon: "other", title, day: "2026-11-20", scheduledAt: sched,
        expiresAt: past ? new Date(sched.getTime() + 7200e3) : new Date(Date.now() + 86400e3), creatorName: "X" }).returning();
      await db().insert(outingSignups).values({ outingId: o!.id, userId: id(p.Kael!), displayName: "Kael", role: "DPS" });
      await db().insert(outingSignups).values({ outingId: o!.id, userId: id(p.Vex!), displayName: "Vex", role: "DPS", waitingSince: new Date() });
      return o!;
    };
    await mk("Les Mortemines", 9, true); await mk("La Captivité", 12, true); await mk("Uldaman", 15, true); await mk("Demain", 18, false);
    // Les sorties passées sont supprimées par la purge : les gains restent
    await purgeExpired(db());
    const rep = await reputationOf(db(), g.id);
    expect(rep.get(id(p.Kael!))?.total).toBe(100);
    expect(rep.get(id(p.Vex!))?.total ?? 0).toBe(0);
  });

  it("sortie sans heure : comptée le jour de la sortie (elle finit à minuit), pas le lendemain", async () => {
    const { g, p } = await guild(["Kael"]);
    const mk = async (day: string, sched: Date | null, expires: Date) => {
      const [o] = await db().insert(outings).values({ groupId: g.id, dungeon: "other", title: "S", day, scheduledAt: sched, expiresAt: expires, creatorName: "X" }).returning();
      await db().insert(outingSignups).values({ outingId: o!.id, userId: id(p.Kael!), displayName: "Kael", role: "DPS" });
    };
    // Deux « dès que complet » le 20 (fin : minuit, Paris), deux à heure fixe le 21 au matin
    for (let i = 0; i < 2; i++) await mk("2026-11-20", null, new Date("2026-11-20T23:00:00Z"));
    for (let i = 0; i < 2; i++) await mk("2026-11-21", new Date(`2026-11-21T0${8 + i}:00:00Z`), new Date(`2026-11-21T1${i}:00:00Z`));
    expect(await totalOf(g.id, p.Kael!)).toBe(200);
  });

  it("correction d'un officier : ajoutée au total, avec son motif", async () => {
    const { g, p } = await guild(["Kael"]);
    await paidQuest(g.id, p.Chef!, [{ s: p.Kael!, state: "received" }]);
    await db().insert(reputationAdjustments).values({ groupId: g.id, userId: id(p.Kael!), delta: -100, reason: "Doublon", byName: "Chef", byUserId: id(p.Chef!) });
    const me = (await reputationOf(db(), g.id)).get(id(p.Kael!))!;
    expect(me.total).toBe(150);
    expect(me.gains.find(x => x.source === "adjust")).toMatchObject({ points: -100, label: "Doublon" });
  });
});

describe("paliers", () => {
  it("premier passage silencieux, daté du franchissement ; ensuite annoncés ; jamais perdus", async () => {
    const { g, p } = await guild(["Kael", "Vex"]);
    for (let i = 0; i < 6; i++) await paidQuest(g.id, p.Chef!, [{ s: p.Kael!, state: "received" }], `Q${i}`);
    await syncMilestones(db(), g.id);
    const first = await db().select().from(reputationMilestones).where(eq(reputationMilestones.groupId, g.id));
    expect(first.map(m => [m.tier, m.announced])).toEqual([["friendly", false]]);
    expect(first[0]!.at.toISOString()).toBe("2026-11-20T19:00:00.000Z");
    // Vex passe Amical ensuite : annoncé
    await db().insert(reputationAdjustments).values({ groupId: g.id, userId: id(p.Vex!), delta: 1600, reason: "Bonus", byName: "Chef" });
    await syncMilestones(db(), g.id);
    const vex = await db().select().from(reputationMilestones).where(eq(reputationMilestones.userId, id(p.Vex!)));
    expect(vex.map(m => [m.tier, m.announced])).toEqual([["friendly", true]]);
    // Une correction négative ne retire pas le palier
    await db().insert(reputationAdjustments).values({ groupId: g.id, userId: id(p.Vex!), delta: -1000, reason: "Erreur", byName: "Chef" });
    await syncMilestones(db(), g.id);
    expect((await reputationOf(db(), g.id)).get(id(p.Vex!))).toMatchObject({ total: 600, reached: "friendly" });
    expect((await db().select().from(reputationMilestones).where(eq(reputationMilestones.userId, id(p.Vex!)))).length).toBe(1);
  });
});

describe("routes", () => {
  const officer = async (groupId: string, s: Signed) => { await db().update(groupMembers).set({ role: "officer" }).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, id(s)))); };

  it("fiche d'un joueur : total, palier, barre, détail par source, 10 derniers gains ; réservé aux membres et à Forever", async () => {
    const { g, p } = await guild(["Kael", "Vex"]);
    for (let i = 0; i < 12; i++) await paidQuest(g.id, p.Vex!, [{ s: p.Kael!, state: "received" }], `Q${i}`);
    const r = await p.Vex!.c.get(`/api/groups/${g.id}/reputation/${id(p.Kael!)}`);
    expect(r.statusCode).toBe(200);
    const d = r.json().reputation;
    expect(d).toMatchObject({ total: 3000, tier: "friendly", floor: 1500, next: 4500, inTier: 1500, span: 3000, title: "Ami de la guilde", choice: null, reached: ["friendly"], bySource: { quest: 3000 } });
    expect(d.recent).toHaveLength(10);
    expect(d.recent[0]).toMatchObject({ source: "quest", points: 250 });
    // Le donneur : 12 × 100
    expect((await p.Vex!.c.get(`/api/groups/${g.id}/reputation/${id(p.Vex!)}`)).json().reputation).toMatchObject({ total: 1200, tier: "neutral", title: null, bySource: { questPaid: 1200 } });
    const stranger = await signedIn(env);
    expect((await stranger.c.get(`/api/groups/${g.id}/reputation/${id(p.Kael!)}`)).statusCode).toBe(404);
    await db().update(groups).set({ game: "retail" }).where(eq(groups.id, g.id));
    expect((await p.Vex!.c.get(`/api/groups/${g.id}/reputation/${id(p.Kael!)}`)).statusCode).toBe(404);
  });

  it("liste des membres : palier et titre, sans total", async () => {
    const { g, p } = await guild(["Kael"]);
    for (let i = 0; i < 6; i++) await paidQuest(g.id, p.Chef!, [{ s: p.Kael!, state: "received" }], `Q${i}`);
    const r = (await p.Kael!.c.get(`/api/groups/${g.id}/reputation`)).json();
    expect(r.members.find((m: { userId: string }) => m.userId === id(p.Kael!))).toEqual({ userId: id(p.Kael!), tier: "friendly", title: "Ami de la guilde" });
    expect(JSON.stringify(r)).not.toContain("total");
    expect(r.titles.exalted).toBe(`Légende de Rep R${n}`);
    // En anglais : titres par défaut traduits
    const en = (await p.Kael!.c.req("GET", `/api/groups/${g.id}/reputation`, undefined, { "x-lang": "en" })).json();
    expect(en.titles).toMatchObject({ friendly: "Friend of the guild", exalted: `Legend of Rep R${n}` });
  });

  it("choix du titre : aucun, un palier atteint ; pas un palier jamais atteint", async () => {
    const { g, p } = await guild(["Kael"]);
    await db().insert(reputationAdjustments).values({ groupId: g.id, userId: id(p.Kael!), delta: 5000, reason: "Fondateur", byName: "Chef" });
    const put = (title: unknown) => p.Kael!.c.put(`/api/groups/${g.id}/reputation/title`, { title });
    expect((await put("none")).statusCode).toBe(200);
    expect((await p.Kael!.c.get(`/api/groups/${g.id}/reputation/${id(p.Kael!)}`)).json().reputation).toMatchObject({ tier: "honored", title: null, choice: "none" });
    expect((await put("friendly")).statusCode).toBe(200);
    expect((await p.Kael!.c.get(`/api/groups/${g.id}/reputation/${id(p.Kael!)}`)).json().reputation.title).toBe("Ami de la guilde");
    expect((await put("exalted")).statusCode).toBe(400);
    expect((await put("n'importe")).statusCode).toBe(400);
    expect((await put(null)).statusCode).toBe(200);
    expect((await p.Kael!.c.get(`/api/groups/${g.id}/reputation/${id(p.Kael!)}`)).json().reputation.title).toBe("Pilier de la guilde");
  });

  it("titres de la guilde : renommés par les officiers (40 caractères au plus), vide = par défaut, journal", async () => {
    const { g, p } = await guild(["Kael", "Offi"]);
    await officer(g.id, p.Offi!);
    const base = `/api/groups/${g.id}/reputation/titles`;
    expect((await p.Kael!.c.put(base, { honored: "Pilier" })).statusCode).toBe(403);
    expect((await p.Offi!.c.put(base, { honored: "x".repeat(41) })).statusCode).toBe(400);
    expect((await p.Offi!.c.put(base, { honored: "Roc de {guilde}", exalted: "Gloire" })).statusCode).toBe(200);
    let r = (await p.Kael!.c.get(`/api/groups/${g.id}/reputation`)).json();
    expect(r.titles).toMatchObject({ honored: `Roc de Rep R${n}`, exalted: "Gloire", friendly: "Ami de la guilde" });
    expect(r.custom).toEqual({ honored: "Roc de {guilde}", exalted: "Gloire" });
    expect((await p.Offi!.c.put(base, { honored: "", exalted: "Gloire" })).statusCode).toBe(200);
    r = (await p.Kael!.c.get(`/api/groups/${g.id}/reputation`)).json();
    expect(r.titles.honored).toBe("Pilier de la guilde");
    expect((await db().select().from(auditEvents).where(and(eq(auditEvents.groupId, g.id), eq(auditEvents.type, "reputation_titles")))).length).toBe(2);
  });

  it("correction : officiers seulement, motif, de −5 000 à +5 000, membre de la guilde ; journal", async () => {
    const { g, p } = await guild(["Kael", "Offi"]);
    await officer(g.id, p.Offi!);
    const adj = (s: Signed, userId: string, body: object) => s.c.post(`/api/groups/${g.id}/reputation/${userId}/adjust`, body);
    expect((await adj(p.Kael!, id(p.Kael!), { delta: 500, reason: "Pour moi" })).statusCode).toBe(403);
    expect((await adj(p.Offi!, id(p.Kael!), { delta: 500, reason: "a" })).statusCode).toBe(400);
    expect((await adj(p.Offi!, id(p.Kael!), { delta: 0, reason: "Rien" })).statusCode).toBe(400);
    expect((await adj(p.Offi!, id(p.Kael!), { delta: 5001, reason: "Trop" })).statusCode).toBe(400);
    expect((await adj(p.Offi!, id((await signedIn(env))), { delta: 50, reason: "Pas d'ici" })).statusCode).toBe(404);
    const r = await adj(p.Offi!, id(p.Kael!), { delta: 1600, reason: "Organisation de la soirée" });
    expect(r.statusCode).toBe(200);
    expect(r.json().reputation).toMatchObject({ total: 1600, tier: "friendly" });
    expect(r.json().reputation.recent[0]).toMatchObject({ source: "adjust", points: 1600, label: "Organisation de la soirée" });
    const [a] = await db().select().from(auditEvents).where(and(eq(auditEvents.groupId, g.id), eq(auditEvents.type, "reputation_adjusted")));
    expect(a!.meta).toMatchObject({ target: id(p.Kael!), delta: 1600, reason: "Organisation de la soirée" });
  });

  it("Accueil : ma réputation et les paliers annoncés des 7 derniers jours ; historique de la guilde", async () => {
    const { g, p, chars } = await guild(["Kael", "Vex"]);
    await syncMilestones(db(), g.id); // premier relevé (rien à poser)
    await db().insert(reputationAdjustments).values({ groupId: g.id, userId: id(p.Kael!), delta: 4600, reason: "Bonus", byName: "Chef" });
    await syncMilestones(db(), g.id);
    const r = (await p.Vex!.c.get(`/api/groups/${g.id}/reputation/recent`)).json();
    expect(r.me).toMatchObject({ userId: id(p.Vex!), tier: "neutral" });
    expect(r.milestones.map((m: { name: string; tier: string }) => `${m.name}:${m.tier}`)).toEqual([`${chars.Kael}:honored`, `${chars.Kael}:friendly`]);
    // Historique : paliers mêlés au journal (guilde liée), et seuls avec kind=rep
    await db().insert(gameGuilds).values({ groupId: g.id, key: `rep-${g.id}`, name: "Les Lanternes", linkedByName: "Chef" });
    const h = (await p.Vex!.c.get(`/api/groups/${g.id}/guild/history?kind=rep`)).json();
    expect(h.moves.map((m: { kind: string; tier: string; who: { name: string } }) => `${m.kind}:${m.tier}:${m.who.name}`)).toEqual([`rep:honored:${chars.Kael}`, `rep:friendly:${chars.Kael}`]);
    expect((await p.Vex!.c.get(`/api/groups/${g.id}/guild/history?kind=all`)).json().moves).toHaveLength(2);
    expect((await p.Vex!.c.get(`/api/groups/${g.id}/guild/history?kind=joins`)).json().moves).toHaveLength(0);
  });
});
