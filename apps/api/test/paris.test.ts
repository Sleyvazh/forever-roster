import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { groupMembers, tavernBets } from "../src/db/schema";
import { balances, newSeason, setTavern } from "../src/lib/tavern";
import { betsPage, cancelBet, closeBet, createBet, approveBet, deleteProposal, resolveBet, tradeBet } from "../src/lib/tavern-bets";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/** Paris de la Taverne (16/12/2026) : règles, soldes et rôle Bookmaker. Noms fictifs ; `now` est imposé. */
let env: TestEnv;
/** Avertissements de pg pendant le fichier : une requête lancée pendant qu'une autre tourne sur le même client (erreur en pg@9). */
const pgWarnings: string[] = [];
const onWarning = (w: Error) => { if (/already executing a query/.test(w.message)) pgWarnings.push(w.message); };
beforeAll(async () => { process.on("warning", onWarning); env = await setup(); });
afterAll(async () => { process.off("warning", onWarning); await env.close(); });
const db = () => env.app.ctx.db;

const PROFS = { prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 };
const SPEC: Record<string, string> = { Mage: "Frost", Rogue: "Combat", Priest: "Holy" };
type Client = Awaited<ReturnType<typeof signedIn>>["c"];
interface Player { c: Client; id: string }
const T0 = new Date("2027-03-22T10:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60e3);

/** Guilde avec la Taverne allumée à T0 : un chef (propriétaire) et `n` joueurs, chacun avec un perso rangé. */
async function guild(name: string, n = 3, when = T0) {
  const gm = await signedIn(env, `${name}Chef`);
  const g = (await gm.c.post("/api/groups", { name })).json().group as { id: string };
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 100, expiresInHours: 24 })).json().invite;
  const mk = async (who: { c: Client; user: { id: string } }, cname: string, cls: string): Promise<Player> => {
    const r = await who.c.post("/api/characters", { name: cname, race: "Undead", cls, spec1: SPEC[cls]!, professions: PROFS });
    const ch = r.json().character;
    await who.c.put(`/api/groups/${g.id}/characters/${ch.id}`, { assigned: true, main: true });
    return { c: who.c, id: who.user.id };
  };
  const owner = await mk(gm, `Greta${name}`, "Mage");
  const players: Player[] = [];
  for (let i = 0; i < n; i++) {
    const p = await signedIn(env, `${name}Joueur${i}`);
    expect((await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) })).statusCode).toBe(200);
    players.push(await mk(p, `Perso${i}${name}`, i % 2 ? "Rogue" : "Priest"));
  }
  // Arrivée avant T0 pour que les soldes partent de 1 000 sans mercredi
  await db().update(groupMembers).set({ joinedAt: new Date("2027-03-22T09:00:00Z") }).where(eq(groupMembers.groupId, g.id));
  await setTavern(db(), g.id, owner.id, true, when);
  return { g, owner, players };
}
const bal = async (groupId: string, userId: string, now = at(500)) => (await balances(db(), groupId, now)).get(userId)!.balance;
const open = (groupId: string, by: string, extra: Partial<{ excluded: string[]; startPct: number }> = {}) =>
  createBet(db(), groupId, by, { question: "Le tank meurt-il ?", closesAt: at(60), ...extra }, at(1));

describe("soldes", () => {
  it("achat puis revente : 1 000 − coût + revente", async () => {
    const { g, owner, players: [a] } = await guild("Solde");
    const { id } = await open(g.id, owner.id);
    const buy = await tradeBet(db(), g.id, a!.id, id, { action: "buy", side: "yes", amount: 100 }, at(2));
    expect(buy.cost).toBeLessThanOrEqual(100);
    const sell = await tradeBet(db(), g.id, a!.id, id, { action: "sell", side: "yes", shares: 10 }, at(3));
    expect(sell.cost).toBeLessThan(0);
    expect(await bal(g.id, a!.id)).toBe(1000 - buy.cost - sell.cost);
  });

  it("tranché OUI : les parts OUI rapportent 1 jeton, NON perd sa mise", async () => {
    const { g, owner, players: [a, b] } = await guild("Tranche");
    const { id } = await open(g.id, owner.id);
    const y = await tradeBet(db(), g.id, a!.id, id, { action: "buy", side: "yes", amount: 66 }, at(2));
    const n = await tradeBet(db(), g.id, b!.id, id, { action: "buy", side: "no", amount: 34 }, at(3));
    await expect(resolveBet(db(), g.id, owner.id, id, "yes", at(30))).rejects.toMatchObject({ status: 409 }); // pas encore fermé
    await resolveBet(db(), g.id, owner.id, id, "yes", at(61));
    expect(await bal(g.id, a!.id)).toBe(1000 - y.cost + y.shares);
    expect(await bal(g.id, b!.id)).toBe(1000 - n.cost);
  });

  it("annulé : les soldes reviennent comme avant", async () => {
    const { g, owner, players: [a] } = await guild("Annule");
    const { id } = await open(g.id, owner.id);
    await tradeBet(db(), g.id, a!.id, id, { action: "buy", side: "no", amount: 250 }, at(2));
    await cancelBet(db(), g.id, owner.id, id, at(10));
    expect(await bal(g.id, a!.id)).toBe(1000);
  });
});

describe("bookmaker et propositions", () => {
  it("membre → proposition ; officier ou bookmaker → ouvert", async () => {
    const { g, owner, players: [a, b] } = await guild("Bookie");
    expect((await open(g.id, a!.id)).status).toBe("proposed");
    expect((await open(g.id, owner.id)).status).toBe("open");
    await db().update(groupMembers).set({ bookmaker: true }).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, b!.id)));
    expect((await open(g.id, b!.id)).status).toBe("open");
  });

  it("valider, refuser, retirer une proposition", async () => {
    const { g, owner, players: [a, b] } = await guild("Propose");
    const p1 = await open(g.id, a!.id);
    await expect(approveBet(db(), g.id, b!.id, p1.id, {}, at(2))).rejects.toMatchObject({ status: 403 });
    await approveBet(db(), g.id, owner.id, p1.id, { startPct: 70 }, at(2));
    const [row] = await db().select().from(tavernBets).where(eq(tavernBets.id, p1.id));
    expect(row!.status).toBe("open");
    expect(row!.startPct).toBe(70);
    const p2 = await open(g.id, a!.id);
    await expect(deleteProposal(db(), g.id, b!.id, p2.id)).rejects.toMatchObject({ status: 403 });
    await deleteProposal(db(), g.id, a!.id, p2.id); // l'auteur la retire
    const p3 = await open(g.id, a!.id);
    await deleteProposal(db(), g.id, owner.id, p3.id); // le bookmaker la refuse
    expect((await db().select().from(tavernBets).where(eq(tavernBets.groupId, g.id))).length).toBe(1);
  });

  it("5 propositions en attente au plus par joueur", async () => {
    const { g, players: [a] } = await guild("Plafond");
    for (let i = 0; i < 5; i++) await open(g.id, a!.id);
    await expect(open(g.id, a!.id)).rejects.toMatchObject({ status: 409 });
  });
});

describe("refus", () => {
  it("créateur, exclu, après la fin, au-delà du solde, budget nul, revente de trop", async () => {
    const { g, owner, players: [a, b] } = await guild("Refus");
    const { id } = await open(g.id, owner.id, { excluded: [b!.id] });
    const buy = (who: string, amount: number, when = at(2)) => tradeBet(db(), g.id, who, id, { action: "buy", side: "yes", amount }, when);
    await expect(buy(owner.id, 10)).rejects.toMatchObject({ status: 409 });
    await expect(buy(b!.id, 10)).rejects.toMatchObject({ status: 409 });
    await expect(buy(a!.id, 10, at(61))).rejects.toMatchObject({ status: 409 });
    await expect(buy(a!.id, 1001)).rejects.toMatchObject({ status: 409 });
    await expect(buy(a!.id, 0)).rejects.toMatchObject({ status: 409 });
    const r = await buy(a!.id, 20);
    await expect(tradeBet(db(), g.id, a!.id, id, { action: "sell", side: "yes", shares: r.shares + 1 }, at(3))).rejects.toMatchObject({ status: 409 });
    await expect(tradeBet(db(), g.id, a!.id, id, { action: "sell", side: "no", shares: 1 }, at(3))).rejects.toMatchObject({ status: 409 });
  });

  it("deux achats en même temps ne passent pas sous 0", async () => {
    const { g, owner, players: [a] } = await guild("Course");
    const x = await open(g.id, owner.id), y = await open(g.id, owner.id);
    const res = await Promise.allSettled([
      tradeBet(db(), g.id, a!.id, x.id, { action: "buy", side: "yes", amount: 700 }, at(2)),
      tradeBet(db(), g.id, a!.id, y.id, { action: "buy", side: "yes", amount: 700 }, at(2)),
    ]);
    expect(res.filter(r => r.status === "fulfilled").length).toBe(1);
    expect(await bal(g.id, a!.id)).toBeGreaterThanOrEqual(0);
  });

  it("fermer maintenant arrête les achats", async () => {
    const { g, owner, players: [a] } = await guild("Ferme");
    const { id } = await open(g.id, owner.id);
    await closeBet(db(), g.id, owner.id, id, at(5));
    await expect(tradeBet(db(), g.id, a!.id, id, { action: "buy", side: "yes", amount: 10 }, at(6))).rejects.toMatchObject({ status: 409 });
    await resolveBet(db(), g.id, owner.id, id, "no", at(6));
  });
});

describe("qui a des parts ne gère pas", () => {
  it("un bookmaker qui a acheté ne peut ni fermer, ni trancher, ni annuler ; un autre le peut", async () => {
    const { g, owner, players: [a, b] } = await guild("Arbitre");
    await db().update(groupMembers).set({ bookmaker: true }).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, b!.id)));
    const { id } = await open(g.id, owner.id);
    await tradeBet(db(), g.id, b!.id, id, { action: "buy", side: "no", amount: 50 }, at(2));
    await expect(closeBet(db(), g.id, b!.id, id, at(3))).rejects.toMatchObject({ status: 409 });
    await expect(cancelBet(db(), g.id, b!.id, id, at(3))).rejects.toMatchObject({ status: 409 });
    await closeBet(db(), g.id, owner.id, id, at(3));
    await expect(resolveBet(db(), g.id, b!.id, id, "no", at(4))).rejects.toMatchObject({ status: 409 });
    void a;
    await resolveBet(db(), g.id, owner.id, id, "no", at(4));
  });
});

describe("saisons et départs", () => {
  it("nouvelle saison : les paris non tranchés sont annulés, soldes à 1 000", async () => {
    const { g, owner, players: [a] } = await guild("Saison");
    const { id } = await open(g.id, owner.id);
    await tradeBet(db(), g.id, a!.id, id, { action: "buy", side: "yes", amount: 300 }, at(2));
    await newSeason(db(), g.id, owner.id, at(10));
    const [row] = await db().select().from(tavernBets).where(eq(tavernBets.id, id));
    expect(row!.status).toBe("cancelled");
    expect(await bal(g.id, a!.id, at(11))).toBe(1000);
  });

  it("un membre parti : le pari s'affiche toujours avec sa mise dans le pot", async () => {
    const { g, owner, players: [a] } = await guild("Depart");
    const { id } = await open(g.id, owner.id);
    const r = await tradeBet(db(), g.id, a!.id, id, { action: "buy", side: "yes", amount: 120 }, at(2));
    await db().delete(groupMembers).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, a!.id)));
    const page = await betsPage(db(), g.id, owner.id, at(3));
    expect(page.bets.find(x => x.id === id)!.pot).toBe(r.cost);
  });
});

describe("routes", () => {
  const soon = () => new Date(Date.now() + 3600e3).toISOString();
  it("membre : proposer oui, trancher non ; non-membre : 404", async () => {
    const { g, players: [a] } = await guild("RouteA", 2, new Date());
    const base = `/api/groups/${g.id}/tavern/bets`;
    const r = await a!.c.post(base, { question: "Ragnaros au premier essai ?", closesAt: soon() });
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe("proposed");
    expect((await a!.c.post(`${base}/${r.json().id}/cancel`)).statusCode).toBe(403);
    const out = await signedIn(env, "RouteDehors");
    expect((await out.c.get(base)).statusCode).toBe(404);
  });

  it("créer → acheter → fermer → trancher : le solde de la Taverne suit", async () => {
    const { g, owner, players: [a] } = await guild("RouteB", 2, new Date());
    const base = `/api/groups/${g.id}/tavern/bets`;
    const id = (await owner.c.post(base, { question: "Le tank meurt-il ?", closesAt: soon(), startPct: 50 })).json().id;
    const buy = await a!.c.post(`${base}/${id}/trade`, { action: "buy", side: "yes", amount: 100 });
    expect(buy.statusCode).toBe(200);
    const detail = buy.json();
    expect(detail.mine.yes).toBeGreaterThan(0);
    expect(detail.history.length).toBe(2);
    expect(detail.shares).toEqual({ yes: detail.mine.yes, no: 0 });
    expect((await owner.c.post(`${base}/${id}/close`)).statusCode).toBe(200);
    expect((await owner.c.post(`${base}/${id}/resolve`, { outcome: "yes" })).statusCode).toBe(200);
    const tav = (await a!.c.get(`/api/groups/${g.id}/tavern`)).json();
    expect(tav.me.balance).toBe(1000 - detail.mine.paid + detail.mine.yes);
    const page = (await a!.c.get(base)).json();
    expect(page.bets[0].status).toBe("resolved");
  });

  it("bookmaker nommé par un officier : ses paris s'ouvrent ; le détail de la guilde le dit", async () => {
    const { g, owner, players: [a, b] } = await guild("RouteC", 2, new Date());
    expect((await a!.c.put(`/api/groups/${g.id}/members/${b!.id}/bookmaker`, { bookmaker: true })).statusCode).toBe(403);
    expect((await owner.c.put(`/api/groups/${g.id}/members/${b!.id}/bookmaker`, { bookmaker: true })).statusCode).toBe(200);
    const d = (await b!.c.get(`/api/groups/${g.id}`)).json();
    expect(d.group.canBet).toBe(true);
    expect(d.members.find((m: { userId: string }) => m.userId === b!.id).bookmaker).toBe(true);
    expect((await b!.c.post(`/api/groups/${g.id}/tavern/bets`, { question: "Raid fini avant 23 h ?", closesAt: soon() })).json().status).toBe("open");
  });
});

describe("pg", () => {
  it("aucune requête simultanée sur un même client pendant les achats (transactions)", async () => {
    await new Promise(r => setTimeout(r, 50)); // les avertissements de Node partent au tour suivant
    expect(pgWarnings).toEqual([]);
  });
});
