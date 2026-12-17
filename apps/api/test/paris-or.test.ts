import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEvents, tavernBets, users } from "../src/db/schema";
import { balances, newSeason, setTavern } from "../src/lib/tavern";
import { approveBet, betsPage, cancelBet, closeBet, createBet, resolveBet, tradeBet } from "../src/lib/tavern-bets";
import { cancelDeposit, cancelWithdrawal, caisse, deposit, goldWallets, myGold, payDirect, payWithdrawal, requestWithdrawal, setLimits } from "../src/lib/tavern-gold";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/** Paris en or (17/12/2026) : la caisse, le caissier, les dépôts et les retraits. Noms fictifs ; `now` est imposé. */
let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });
const db = () => env.app.ctx.db;

const PROFS = { prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 };
type Client = Awaited<ReturnType<typeof signedIn>>["c"];
interface Player { c: Client; id: string }
const T0 = new Date("2027-03-22T10:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60e3);
export const po = (n: number) => n * 10_000;

/** Guilde avec la Taverne allumée : un chef (propriétaire), `n` joueurs ; le joueur 0 est nommé caissier par le chef (route). */
export async function goldGuild(name: string, n = 3) {
  const gm = await signedIn(env, `${name}Chef`);
  const g = (await gm.c.post("/api/groups", { name })).json().group as { id: string };
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 100, expiresInHours: 24 })).json().invite;
  const mk = async (who: { c: Client; user: { id: string } }, cname: string): Promise<Player> => {
    const ch = (await who.c.post("/api/characters", { name: cname, race: "Undead", cls: "Mage", spec1: "Frost", professions: PROFS })).json().character;
    await who.c.put(`/api/groups/${g.id}/characters/${ch.id}`, { assigned: true, main: true });
    return { c: who.c, id: who.user.id };
  };
  const owner = await mk(gm, `Greta${name}`);
  const players: Player[] = [];
  for (let i = 0; i < n; i++) {
    const p = await signedIn(env, `${name}Joueur${i}`);
    expect((await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) })).statusCode).toBe(200);
    players.push(await mk(p, `Perso${i}${name}`));
  }
  await setTavern(db(), g.id, owner.id, true, T0);
  const r = await owner.c.put(`/api/groups/${g.id}/members/${players[0]!.id}/cashier`, { cashier: true });
  expect(r.statusCode).toBe(200);
  return { g, owner, cashier: players[0]!, players: players.slice(1) };
}

const wallet = async (groupId: string, userId: string) => (await goldWallets(db(), groupId)).wallets.get(userId) ?? { available: 0, engaged: 0, requested: 0, deposited: 0 };

describe("caissier", () => {
  it("seul le caissier note un dépôt ; un compte sans connexion ne peut pas être caissier", async () => {
    const { g, owner, cashier, players: [a, b] } = await goldGuild("Caisse");
    await expect(deposit(db(), g.id, a!.id, b!.id, po(10), at(1))).rejects.toMatchObject({ status: 403 });
    await expect(deposit(db(), g.id, owner.id, b!.id, po(10), at(1))).rejects.toMatchObject({ status: 403 });
    await deposit(db(), g.id, cashier.id, b!.id, po(10), at(1));
    expect((await wallet(g.id, b!.id)).available).toBe(po(10));
    // Par l'API aussi
    expect((await a!.c.post(`/api/groups/${g.id}/tavern/gold/deposits`, { userId: a!.id, amount: po(5) })).statusCode).toBe(403);
    expect((await cashier.c.post(`/api/groups/${g.id}/tavern/gold/deposits`, { userId: a!.id, amount: po(5) })).statusCode).toBe(200);
    await db().update(users).set({ placeholder: true }).where(eq(users.id, b!.id));
    const r = await owner.c.put(`/api/groups/${g.id}/members/${b!.id}/cashier`, { cashier: true });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe("Un joueur sans compte ne peut pas être caissier.");
  });

  it("dépôt : au plus le solde maximal ; le caissier peut déposer à son nom, et pour un compte sans connexion", async () => {
    const { g, cashier, players: [a, b] } = await goldGuild("Plafond");
    await deposit(db(), g.id, cashier.id, a!.id, po(450), at(1));
    await expect(deposit(db(), g.id, cashier.id, a!.id, po(60), at(2))).rejects.toMatchObject({ status: 409, message: "Ce dépôt dépasserait le solde maximal de ce joueur (500 po)." });
    await deposit(db(), g.id, cashier.id, cashier.id, po(20), at(3));
    await db().update(users).set({ placeholder: true }).where(eq(users.id, b!.id));
    await deposit(db(), g.id, cashier.id, b!.id, po(30) + 500, at(4));
    expect((await wallet(g.id, b!.id)).available).toBe(po(30) + 500);
    await expect(deposit(db(), g.id, cashier.id, b!.id, 50, at(5))).rejects.toMatchObject({ status: 400 }); // moins d'1 pa
    await setLimits(db(), g.id, cashier.id, { maxStake: po(50), maxBalance: po(1000) }, at(6));
    await deposit(db(), g.id, cashier.id, a!.id, po(60), at(7));
    await expect(setLimits(db(), g.id, cashier.id, { maxStake: po(20_000), maxBalance: po(1000) }, at(8))).rejects.toMatchObject({ status: 400 });
  });

  it("changer de caissier : l'ancien perd la main, le nouveau paie la demande laissée ; noté au journal", async () => {
    const { g, owner, cashier, players: [a, b] } = await goldGuild("Relais");
    await deposit(db(), g.id, cashier.id, a!.id, po(100), at(1));
    const w = await requestWithdrawal(db(), g.id, a!.id, po(40), at(2));
    expect((await owner.c.put(`/api/groups/${g.id}/members/${b!.id}/cashier`, { cashier: true })).statusCode).toBe(200);
    await expect(payWithdrawal(db(), g.id, cashier.id, w.id, at(3))).rejects.toMatchObject({ status: 403 });
    await payWithdrawal(db(), g.id, b!.id, w.id, at(4));
    const page = await caisse(db(), g.id, b!.id, at(5));
    expect(page.mustHold).toBe(po(60));
    const logs = await db().select({ a: auditEvents.type }).from(auditEvents).where(and(eq(auditEvents.groupId, g.id), eq(auditEvents.type, "gold_cashier_set")));
    expect(logs.length).toBe(2);
    // Retirer le rôle : plus de caissier
    expect((await owner.c.put(`/api/groups/${g.id}/members/${b!.id}/cashier`, { cashier: false })).statusCode).toBe(200);
    expect((await myGold(db(), g.id, a!.id)).cashier).toBeNull();
  });
});

describe("retraits", () => {
  it("au plus le disponible, une demande à la fois, annulable, payée une seule fois", async () => {
    const { g, cashier, players: [a] } = await goldGuild("Retrait");
    await deposit(db(), g.id, cashier.id, a!.id, po(100), at(1));
    await expect(requestWithdrawal(db(), g.id, a!.id, po(101), at(2))).rejects.toMatchObject({ status: 409 });
    await expect(requestWithdrawal(db(), g.id, a!.id, po(10) + 5, at(2))).rejects.toMatchObject({ status: 400 }); // po entières
    const w = await requestWithdrawal(db(), g.id, a!.id, po(30), at(2));
    expect(await wallet(g.id, a!.id)).toMatchObject({ available: po(70), requested: po(30) });
    await expect(requestWithdrawal(db(), g.id, a!.id, po(10), at(3))).rejects.toMatchObject({ status: 409 });
    await cancelWithdrawal(db(), g.id, a!.id, w.id, at(4));
    expect(await wallet(g.id, a!.id)).toMatchObject({ available: po(100), requested: 0 });
    const w2 = await requestWithdrawal(db(), g.id, a!.id, po(50), at(5));
    const r = await Promise.allSettled([payWithdrawal(db(), g.id, cashier.id, w2.id, at(6)), payWithdrawal(db(), g.id, cashier.id, w2.id, at(6))]);
    expect(r.filter(x => x.status === "fulfilled").length).toBe(1);
    expect(await wallet(g.id, a!.id)).toMatchObject({ available: po(50), requested: 0 });
    await expect(cancelWithdrawal(db(), g.id, a!.id, w2.id, at(7))).rejects.toMatchObject({ status: 409 });
  });

  it("annuler un dépôt : seulement si le disponible le couvre", async () => {
    const { g, cashier, players: [a] } = await goldGuild("AnnuleDepot");
    const d = await deposit(db(), g.id, cashier.id, a!.id, po(100), at(1));
    await requestWithdrawal(db(), g.id, a!.id, po(80), at(2));
    await expect(cancelDeposit(db(), g.id, cashier.id, d.id, at(3))).rejects.toMatchObject({ status: 409 });
    const d2 = await deposit(db(), g.id, cashier.id, a!.id, po(10), at(4));
    await cancelDeposit(db(), g.id, cashier.id, d2.id, at(5));
    expect((await wallet(g.id, a!.id)).available).toBe(po(20));
  });

  it("deux demandes en même temps ne passent jamais sous 0", async () => {
    const { g, cashier, players: [a] } = await goldGuild("Course");
    await deposit(db(), g.id, cashier.id, a!.id, po(50), at(1));
    const r = await Promise.allSettled([requestWithdrawal(db(), g.id, a!.id, po(50), at(2)), requestWithdrawal(db(), g.id, a!.id, po(50), at(2))]);
    expect(r.filter(x => x.status === "fulfilled").length).toBe(1);
    expect((await wallet(g.id, a!.id)).available).toBe(0);
  });
});

describe("comptes", () => {
  it("« tu dois avoir sur toi » = soldes + arrondis ; un ancien membre reste dans les comptes ; les jetons ne bougent pas", async () => {
    const { g, owner, cashier, players: [a, b] } = await goldGuild("Comptes");
    const before = await balances(db(), g.id, at(500));
    await deposit(db(), g.id, cashier.id, a!.id, po(200), at(1));
    await deposit(db(), g.id, cashier.id, b!.id, po(120) + 300, at(2));
    const w = await requestWithdrawal(db(), g.id, b!.id, po(20), at(3));
    await payWithdrawal(db(), g.id, cashier.id, w.id, at(4));
    await requestWithdrawal(db(), g.id, a!.id, po(30), at(5));
    const page = await caisse(db(), g.id, cashier.id, at(6));
    expect(page.mustHold).toBe(po(300) + 300);
    const sum = page.wallets.reduce((s, x) => s + x.available + x.engaged + x.requested, 0);
    expect(page.mustHold).toBe(sum + page.kept);
    expect(page.toPay).toBe(po(30));
    expect(page.requests).toHaveLength(1);
    // Le joueur B demande 10 po puis quitte la guilde : toujours dans les comptes, son retrait se paie
    const w2 = await requestWithdrawal(db(), g.id, b!.id, po(10), at(6));
    expect((await owner.c.del(`/api/groups/${g.id}/members/${b!.id}`)).statusCode).toBe(200);
    await expect(requestWithdrawal(db(), g.id, b!.id, po(10), at(7))).rejects.toMatchObject({ status: 404 }); // il ne peut plus rien demander
    await payWithdrawal(db(), g.id, cashier.id, w2.id, at(8));
    const after = await caisse(db(), g.id, cashier.id, at(8));
    expect(after.wallets.find(x => x.who.userId === b!.id)).toMatchObject({ former: true, available: po(90) + 300 });
    // Les jetons de la Taverne n'ont pas bougé
    const now = await balances(db(), g.id, at(500));
    expect(now.get(a!.id)!.balance).toBe(before.get(a!.id)!.balance);
    // Un officier lit la caisse sans pouvoir agir ; un membre ne la voit pas
    expect((await caisse(db(), g.id, owner.id, at(9))).canAct).toBe(false);
    await expect(caisse(db(), g.id, a!.id, at(9))).rejects.toMatchObject({ status: 403 });
  });
});

/* ---------- Paris en or (tâche 3) ---------- */

const openGold = (groupId: string, by: string, extra: Partial<{ excluded: string[] }> = {}) =>
  createBet(db(), groupId, by, { question: "Le tank meurt-il sur Onyxia ?", closesAt: at(60), currency: "gold", ...extra }, at(1));
const stake = (groupId: string, userId: string, betId: string, side: "yes" | "no", amount: number, when = at(2)) =>
  tradeBet(db(), groupId, userId, betId, { action: "stake", side, amount }, when);

describe("paris en or", () => {
  it("il faut un caissier pour ouvrir ou proposer un pari en or", async () => {
    const { g, owner, cashier, players: [a] } = await goldGuild("SansCaisse");
    expect((await owner.c.put(`/api/groups/${g.id}/members/${cashier.id}/cashier`, { cashier: false })).statusCode).toBe(200);
    await expect(openGold(g.id, owner.id)).rejects.toMatchObject({ status: 409, message: "Un officier doit d'abord nommer le caissier." });
    await expect(openGold(g.id, a!.id)).rejects.toMatchObject({ status: 409 });
    // Une proposition en or garde sa monnaie quand un bookmaker l'ouvre
    expect((await owner.c.put(`/api/groups/${g.id}/members/${cashier.id}/cashier`, { cashier: true })).statusCode).toBe(200);
    const p = await openGold(g.id, a!.id);
    expect(p.status).toBe("proposed");
    await approveBet(db(), g.id, owner.id, p.id, {}, at(2));
    const [row] = await db().select({ c: tavernBets.currency }).from(tavernBets).where(eq(tavernBets.id, p.id));
    expect(row!.c).toBe("gold");
  });

  it("une mise : au plus le disponible et le plafond, en po entières ; pas d'achat de parts en or ni de mise en jetons", async () => {
    const { g, owner, cashier, players: [a] } = await goldGuild("Mise");
    await deposit(db(), g.id, cashier.id, a!.id, po(200), at(1));
    const { id } = await openGold(g.id, owner.id);
    await stake(g.id, a!.id, id, "yes", po(50));
    await expect(stake(g.id, a!.id, id, "yes", po(60))).rejects.toMatchObject({ status: 409, message: "Au plus 100 po par pari : il te reste 50 po sur celui-ci." });
    await stake(g.id, a!.id, id, "no", po(50)); // les deux côtés comptent dans le plafond
    await expect(stake(g.id, a!.id, id, "no", po(1))).rejects.toMatchObject({ status: 409 });
    await expect(stake(g.id, a!.id, id, "yes", po(1) + 1)).rejects.toMatchObject({ status: 400 });
    await expect(tradeBet(db(), g.id, a!.id, id, { action: "buy", side: "yes", amount: 10 }, at(3))).rejects.toMatchObject({ status: 409 });
    const tok = await createBet(db(), g.id, owner.id, { question: "En jetons ?", closesAt: at(60) }, at(1));
    await expect(stake(g.id, a!.id, tok.id, "yes", po(1))).rejects.toMatchObject({ status: 409 });
    expect(await wallet(g.id, a!.id)).toMatchObject({ available: po(100), engaged: po(100) });
  });

  it("pas assez d'or ; mise et retrait en même temps ne passent jamais sous 0", async () => {
    const { g, owner, cashier, players: [a] } = await goldGuild("Course2");
    await deposit(db(), g.id, cashier.id, a!.id, po(60), at(1));
    const { id } = await openGold(g.id, owner.id);
    await expect(stake(g.id, a!.id, id, "yes", po(61))).rejects.toMatchObject({ status: 409, message: "Tu n'as pas assez d'or disponible." });
    const r = await Promise.allSettled([stake(g.id, a!.id, id, "yes", po(60)), requestWithdrawal(db(), g.id, a!.id, po(60), at(2))]);
    expect(r.filter(x => x.status === "fulfilled").length).toBe(1);
    expect((await wallet(g.id, a!.id)).available).toBe(0);
  });

  it("tranché : les gagnants se partagent le pot ; personne du bon côté ou annulé : tout le monde est remboursé", async () => {
    const { g, owner, cashier, players: [a, b, c] } = await goldGuild("Pot", 4);
    for (const p of [a, b, c]) await deposit(db(), g.id, cashier.id, p!.id, po(100), at(1));
    const { id } = await openGold(g.id, owner.id);
    await stake(g.id, a!.id, id, "yes", po(60));
    await stake(g.id, b!.id, id, "yes", po(50));
    await stake(g.id, c!.id, id, "no", po(65));
    const page = await betsPage(db(), g.id, a!.id, at(3));
    const row = page.bets.find(x => x.id === id)!;
    expect(row.currency).toBe("gold");
    expect(row.pool).toMatchObject({ yes: po(110), no: po(65), pot: po(175) });
    expect(row.mine).toMatchObject({ stakeYes: po(60), stakeNo: 0, ifYes: Math.floor(po(60) * po(175) / po(110)), ifNo: 0 });
    expect(page.gold).toMatchObject({ available: po(40), engaged: po(60), maxStake: po(100) });
    await resolveBet(db(), g.id, owner.id, id, "yes", at(61));
    const ga = Math.floor(po(60) * po(175) / po(110)), gb = Math.floor(po(50) * po(175) / po(110));
    expect((await wallet(g.id, a!.id)).available).toBe(po(40) + ga);
    expect((await wallet(g.id, b!.id)).available).toBe(po(50) + gb);
    expect((await wallet(g.id, c!.id)).available).toBe(po(35));
    const cp = await caisse(db(), g.id, cashier.id, at(62));
    expect(cp.kept).toBe(po(175) - ga - gb);
    expect(cp.mustHold).toBe(po(300));
    expect(cp.log.some(l => l.kind === "bet_resolved")).toBe(true);
    // Personne sur NON et NON gagne : remboursé
    const two = await createBet(db(), g.id, owner.id, { question: "Personne sur NON ?", closesAt: at(150), currency: "gold" }, at(62));
    await stake(g.id, a!.id, two.id, "yes", po(10), at(63));
    await closeBet(db(), g.id, owner.id, two.id, at(64));
    await resolveBet(db(), g.id, owner.id, two.id, "no", at(65));
    expect((await wallet(g.id, a!.id)).available).toBe(po(40) + ga);
    // Annulé : remboursé
    const three = await createBet(db(), g.id, owner.id, { question: "Annulé ?", closesAt: at(200), currency: "gold" }, at(66));
    await stake(g.id, b!.id, three.id, "no", po(20), at(67));
    await cancelBet(db(), g.id, owner.id, three.id, at(68));
    expect((await wallet(g.id, b!.id)).available).toBe(po(50) + gb);
  });

  it("nouvelle saison : paris en or annulés et remboursés, solde gardé ; les jetons ne bougent jamais ; Taverne coupée : la caisse continue", async () => {
    const { g, owner, cashier, players: [a] } = await goldGuild("Saison");
    const before = (await balances(db(), g.id, at(500))).get(a!.id)!.balance;
    await deposit(db(), g.id, cashier.id, a!.id, po(100), at(1));
    const { id } = await openGold(g.id, owner.id);
    await stake(g.id, a!.id, id, "yes", po(40));
    expect((await balances(db(), g.id, at(500))).get(a!.id)!.balance).toBe(before);
    await newSeason(db(), g.id, owner.id, at(10));
    expect((await wallet(g.id, a!.id)).available).toBe(po(100));
    const two = await openGold(g.id, owner.id);
    await setTavern(db(), g.id, owner.id, false, at(20));
    await expect(stake(g.id, a!.id, two.id, "yes", po(10), at(21))).rejects.toMatchObject({ status: 409 });
    await deposit(db(), g.id, cashier.id, a!.id, po(10), at(22));
    const w = await requestWithdrawal(db(), g.id, a!.id, po(30), at(23));
    await payWithdrawal(db(), g.id, cashier.id, w.id, at(24));
    expect((await wallet(g.id, a!.id)).available).toBe(po(80));
  });
});

/* ---------- Relecture finale (17/12/2026) ---------- */

describe("relecture finale", () => {
  it("un compte supprimé ne change pas les gains des paris tranchés : les comptes tombent juste", async () => {
    const { g, owner, cashier, players: [a, b] } = await goldGuild("Supprime");
    await deposit(db(), g.id, cashier.id, a!.id, po(100), at(1));
    await deposit(db(), g.id, cashier.id, b!.id, po(100), at(1));
    const { id } = await openGold(g.id, owner.id);
    await stake(g.id, a!.id, id, "yes", po(100));
    await stake(g.id, b!.id, id, "no", po(100));
    await resolveBet(db(), g.id, owner.id, id, "yes", at(61));
    const w = await requestWithdrawal(db(), g.id, a!.id, po(200), at(62));
    await payWithdrawal(db(), g.id, cashier.id, w.id, at(63));
    // Le compte de B disparaît (droit à l'effacement) : ses lignes gardent leur place, sans joueur
    await db().delete(users).where(eq(users.id, b!.id));
    expect((await wallet(g.id, a!.id)).available).toBe(0);
    const page = await caisse(db(), g.id, cashier.id, at(64));
    const sum = page.wallets.reduce((s, x) => s + x.available + x.engaged + x.requested, 0);
    expect(page.mustHold).toBe(sum + page.kept);
    expect(page.mustHold).toBe(0);
  });

  it("un compte sans connexion qui a encore de l'or ne peut pas être supprimé", async () => {
    const { g, owner, cashier, players: [a] } = await goldGuild("Fantome");
    await db().update(users).set({ placeholder: true, discordId: `9${Date.now()}` }).where(eq(users.id, a!.id));
    await deposit(db(), g.id, cashier.id, a!.id, po(30), at(1));
    const r = await owner.c.del(`/api/groups/${g.id}/members/${a!.id}`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("Ce joueur a encore de l'or à la caisse : le caissier doit d'abord le lui rendre.");
  });

  it("le caissier rend l'or d'un joueur sans demande, ancien membre compris", async () => {
    const { g, owner, cashier, players: [a, b] } = await goldGuild("Rendre");
    await deposit(db(), g.id, cashier.id, b!.id, po(90), at(1));
    expect((await owner.c.del(`/api/groups/${g.id}/members/${b!.id}`)).statusCode).toBe(200);
    await expect(payDirect(db(), g.id, a!.id, b!.id, po(90), at(2))).rejects.toMatchObject({ status: 403 });
    await expect(payDirect(db(), g.id, cashier.id, b!.id, po(91), at(2))).rejects.toMatchObject({ status: 409 });
    await payDirect(db(), g.id, cashier.id, b!.id, po(90), at(3));
    const page = await caisse(db(), g.id, cashier.id, at(4));
    expect(page.mustHold).toBe(0);
    expect(page.log[0]).toMatchObject({ kind: "withdrawal_paid", amount: po(90) });
  });
});
