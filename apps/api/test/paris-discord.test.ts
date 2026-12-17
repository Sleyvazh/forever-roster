import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { discordDeletions, groupMembers, tavernBets, users } from "../src/db/schema";
import { buildInternalApp } from "../src/internal";
import { setTavern } from "../src/lib/tavern";
import { deposit, setLimits } from "../src/lib/tavern-gold";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/** Paris de la Taverne sur Discord (17/12/2026) : salon des paris, file des messages, achats depuis Discord. Noms fictifs. */

let env: TestEnv;
let internal: FastifyInstance;
const SECRET = "secret-interne-de-test-assez-long-0123456789";
beforeAll(async () => { env = await setup(); internal = await buildInternalApp(env.app.ctx); await internal.ready(); });
afterAll(async () => { await internal.close(); await env.close(); });
const db = () => env.app.ctx.db;

const bot = (method: string, url: string, payload?: object) =>
  internal.inject({ method: method as "GET", url, headers: { authorization: `Bearer ${SECRET}` }, ...(payload ? { payload } : {}) });
let snow = 730000000000000000n;
const nextId = () => String(++snow);
const PROFS = { prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 };
const soon = (h = 2) => new Date(Date.now() + h * 3600e3).toISOString();

interface Outbox { bets: { id: string; channelId: string; messageId: string | null; changedAt: string; status: string; price: number; url: string }[] }
const outbox = async () => (await bot("GET", "/internal/discord/bets/outbox")).json() as Outbox;

/** Guilde avec la Taverne allumée, un chef (Discord lié) et deux joueurs (Discord liés), chacun avec un perso. */
async function scene(name: string, opts: { link?: boolean } = {}) {
  const slug = name.normalize("NFD").replace(/[^A-Za-z]/g, "");
  const gm = await signedIn(env, `${slug}Chef`);
  const g = (await gm.c.post("/api/groups", { name })).json().group as { id: string };
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 10, expiresInHours: 24 })).json().invite;
  const ids = { guild: nextId(), bets: nextId(), gm: nextId(), a: nextId(), b: nextId() };
  const players = [];
  for (const [k, cls] of [["a", "Mage"], ["b", "Rogue"]] as const) {
    const p = await signedIn(env, `${slug}${k}`);
    await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
    const ch = (await p.c.post("/api/characters", { name: `Perso${k}${slug}`, race: "Undead", cls, spec1: cls === "Mage" ? "Frost" : "Combat", professions: PROFS })).json().character;
    await p.c.put(`/api/groups/${g.id}/characters/${ch.id}`, { assigned: true, main: true });
    await db().update(users).set({ discordId: ids[k] }).where(eq(users.id, p.user.id));
    players.push(p);
  }
  await db().update(users).set({ discordId: ids.gm }).where(eq(users.id, gm.user.id));
  await db().update(groupMembers).set({ joinedAt: new Date(Date.now() - 3600e3) }).where(eq(groupMembers.groupId, g.id));
  await setTavern(db(), g.id, gm.user.id, true, new Date(Date.now() - 60e3));
  if (opts.link !== false) await link(gm, g.id, ids.guild, ids.bets, ids.gm);
  const open = async (q = "Le tank meurt-il ?") => (await gm.c.post(`/api/groups/${g.id}/tavern/bets`, { question: q, closesAt: soon() })).json() as { id: string };
  return { gm, g, ids, a: players[0]!, b: players[1]!, open };
}
async function link(gm: { c: { post: (u: string, b?: object) => Promise<{ json(): { code: string } }> } }, groupId: string, guild: string, channel: string, discordUserId: string) {
  const { code } = (await gm.c.post(`/api/groups/${groupId}/discord/bets-code`)).json();
  const r = await bot("POST", "/internal/discord/bind", { code, guildId: guild, channelId: channel, discordUserId, channelName: "paris" });
  expect(r.json().kind).toBe("bets");
}
const publish = async (id: string, channelId: string, changedAt: string, messageId = nextId()) =>
  bot("POST", `/internal/discord/bets/${id}/published`, { channelId, messageId, changedAt });

describe("salon des paris", () => {
  it("lié par code : la guilde le montre, et il apparaît dans les salons liés", async () => {
    const s = await scene("Lanterne");
    const d = (await s.gm.c.get(`/api/groups/${s.g.id}`)).json();
    expect([d.group.betsLinked, d.group.betsChannelName]).toEqual([true, "paris"]);
    const kinds = ((await bot("GET", "/internal/discord/linked-channels")).json() as { kind: string; id: string }[]).filter(c => c.id === s.g.id).map(c => c.kind);
    expect(kinds).toContain("bets");
  });

  it("un salon déjà pris par une autre guilde est refusé", async () => {
    const s = await scene("Brasero");
    const t = await scene("Cendre", { link: false });
    const { code } = (await t.gm.c.post(`/api/groups/${t.g.id}/discord/bets-code`)).json();
    await db().update(users).set({ discordId: s.ids.gm + "9" }).where(eq(users.id, t.gm.user.id));
    const r = await bot("POST", "/internal/discord/bind", { code, guildId: s.ids.guild, channelId: s.ids.bets, discordUserId: s.ids.gm + "9" });
    expect(r.statusCode).toBe(400);
  });
});

describe("file des messages", () => {
  it("un pari ouvert est posté, pas une proposition ; publié, il quitte la file ; un achat l'y remet", async () => {
    const s = await scene("Chope");
    const bet = await s.open();
    await s.a.c.post(`/api/groups/${s.g.id}/tavern/bets`, { question: "Proposition de Perso ?", closesAt: soon() });
    let mine = (await outbox()).bets.filter(b => b.channelId === s.ids.bets);
    expect(mine.map(b => b.id)).toEqual([bet.id]);
    expect(mine[0]!.url).toContain(`/membres/taverne/paris?pari=${bet.id}`);
    await publish(bet.id, s.ids.bets, mine[0]!.changedAt);
    expect((await outbox()).bets.some(b => b.id === bet.id)).toBe(false);
    await s.a.c.post(`/api/groups/${s.g.id}/tavern/bets/${bet.id}/trade`, { action: "buy", side: "yes", amount: 100 });
    mine = (await outbox()).bets.filter(b => b.id === bet.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.messageId).not.toBeNull();
    expect(mine[0]!.price).toBeGreaterThan(0.5);
  });

  it("sans salon des paris : rien n'est posté", async () => {
    const s = await scene("Fourneau", { link: false });
    const bet = await s.open();
    expect((await outbox()).bets.some(b => b.id === bet.id)).toBe(false);
  });

  it("fin des achats passée après le dernier envoi : le message revient pour « Achats fermés »", async () => {
    const s = await scene("Tonneau");
    const bet = await s.open();
    await db().update(tavernBets).set({ closesAt: new Date(Date.now() + 700) }).where(eq(tavernBets.id, bet.id));
    const v = (await outbox()).bets.find(b => b.id === bet.id)!;
    await publish(bet.id, s.ids.bets, v.changedAt);
    expect((await outbox()).bets.some(b => b.id === bet.id)).toBe(false);
    await new Promise(r => setTimeout(r, 900));
    const again = (await outbox()).bets.find(b => b.id === bet.id);
    expect(again?.status).toBe("closed");
    await publish(bet.id, s.ids.bets, again!.changedAt);
    expect((await outbox()).bets.some(b => b.id === bet.id)).toBe(false);
  });

  it("autre salon : le message du pari en cours est effacé puis reposé ; délier efface", async () => {
    const s = await scene("Comptoir");
    const bet = await s.open();
    const v = (await outbox()).bets.find(b => b.id === bet.id)!;
    const msg = nextId();
    await publish(bet.id, s.ids.bets, v.changedAt, msg);
    const other = nextId();
    await link(s.gm, s.g.id, s.ids.guild, other, s.ids.gm);
    expect((await db().select().from(discordDeletions).where(eq(discordDeletions.messageId, msg))).length).toBe(1);
    expect((await outbox()).bets.find(b => b.id === bet.id)?.channelId).toBe(other);
    expect((await s.gm.c.del(`/api/groups/${s.g.id}/discord/bets`)).statusCode).toBe(200);
    expect((await outbox()).bets.some(b => b.id === bet.id)).toBe(false);
    const [row] = await db().select().from(tavernBets).where(and(eq(tavernBets.id, bet.id)));
    expect(row!.discordMessageId).toBeNull();
  });

  it("carte : PNG", async () => {
    const s = await scene("Pinte");
    const bet = await s.open();
    const r = await bot("GET", `/internal/discord/bets/${bet.id}/card.png`);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("image/png");
    expect(r.rawPayload.subarray(1, 4).toString()).toBe("PNG");
  });
});

describe("parier depuis Discord", () => {
  type Quote = { balance: number; presets: { amount: number; shares: number; payout: number; all?: boolean }[]; quote?: { amount: number; shares: number; payout: number; priceBefore: number; priceAfter: number } };
  const quote = (id: string, discordUserId: string, side: "yes" | "no", amount?: number) =>
    bot("POST", `/internal/discord/bets/${id}/quote`, { discordUserId, side, ...(amount ? { amount } : {}) });

  it("ticket : montants tout prêts, puis un montant choisi ; achat ; Mes parts ; revente", async () => {
    const s = await scene("Taverne du Gué");
    const bet = await s.open();
    const q = (await quote(bet.id, s.ids.a, "yes")).json() as Quote;
    expect(q.balance).toBe(1000);
    expect(q.presets.map(p => p.amount)).toEqual([50, 100, 250, 500]);
    expect(q.presets[1]!.shares).toBeGreaterThan(100);
    const t = (await quote(bet.id, s.ids.a, "yes", 100)).json() as Quote;
    expect(t.quote!.priceAfter).toBeGreaterThan(t.quote!.priceBefore);
    const buy = await bot("POST", `/internal/discord/bets/${bet.id}/buy`, { discordUserId: s.ids.a, side: "yes", amount: 100, expectShares: t.quote!.shares });
    expect(buy.statusCode).toBe(200);
    expect(buy.json()).toMatchObject({ shares: t.quote!.shares, moved: false });
    expect(buy.json().balance).toBe(1000 - buy.json().cost);
    const mine = (await bot("POST", `/internal/discord/bets/${bet.id}/mine`, { discordUserId: s.ids.a })).json();
    expect(mine).toMatchObject({ yes: t.quote!.shares, no: 0, canSell: true, payoutYes: t.quote!.shares });
    const sell = await bot("POST", `/internal/discord/bets/${bet.id}/sell`, { discordUserId: s.ids.a, side: "yes", shares: mine.yes });
    expect(sell.statusCode).toBe(200);
    expect(sell.json().received).toBeGreaterThan(90);
  });

  it("prix bougé entre le ticket et la validation : la réponse le dit", async () => {
    const s = await scene("Auberge");
    const bet = await s.open();
    const t = (await quote(bet.id, s.ids.a, "yes", 200)).json() as Quote;
    await bot("POST", `/internal/discord/bets/${bet.id}/buy`, { discordUserId: s.ids.b, side: "yes", amount: 400 });
    const buy = (await bot("POST", `/internal/discord/bets/${bet.id}/buy`, { discordUserId: s.ids.a, side: "yes", amount: 200, expectShares: t.quote!.shares })).json();
    expect(buy.moved).toBe(true);
    expect(buy.shares).toBeLessThan(t.quote!.shares);
  });

  it("solde sous 50 : « Tout »", async () => {
    const s = await scene("Relais");
    const bet = await s.open();
    const other = await s.open("Raid fini avant 23 h ?");
    await bot("POST", `/internal/discord/bets/${other.id}/buy`, { discordUserId: s.ids.a, side: "no", amount: 970 });
    const q = (await quote(bet.id, s.ids.a, "yes")).json() as Quote;
    expect(q.presets).toHaveLength(1);
    expect(q.presets[0]).toMatchObject({ amount: q.balance, all: true });
  });

  it("Discord sans compte, compte pas membre : refus clairs ; compte sans connexion : il parie", async () => {
    const s = await scene("Estaminet");
    const bet = await s.open();
    const none = await quote(bet.id, nextId(), "yes");
    expect(none.statusCode).toBe(403);
    expect(none.json().error).toContain("lie ton Discord");
    const outsider = await signedIn(env, "EstaminetDehors");
    const out = nextId();
    await db().update(users).set({ discordId: out }).where(eq(users.id, outsider.user.id));
    expect((await quote(bet.id, out, "yes")).json().error).toContain("pas membre");
    await db().update(users).set({ placeholder: true }).where(eq(users.discordId, s.ids.b));
    expect((await bot("POST", `/internal/discord/bets/${bet.id}/buy`, { discordUserId: s.ids.b, side: "no", amount: 50 })).statusCode).toBe(200);
  });

  it("mêmes refus que le site : le bookmaker qui a ouvert le pari, un pari fermé", async () => {
    const s = await scene("Cellier");
    const bet = await s.open();
    expect((await quote(bet.id, s.ids.gm, "yes")).statusCode).toBe(409);
    await s.gm.c.post(`/api/groups/${s.g.id}/tavern/bets/${bet.id}/close`);
    expect((await bot("POST", `/internal/discord/bets/${bet.id}/buy`, { discordUserId: s.ids.a, side: "yes", amount: 50 })).statusCode).toBe(409);
    const mine = (await bot("POST", `/internal/discord/bets/${bet.id}/mine`, { discordUserId: s.ids.a })).json();
    expect(mine).toMatchObject({ yes: 0, no: 0, canSell: false });
  });
});

describe("relecture finale", () => {
  it("relier le même salon ne retire pas les messages des paris en cours", async () => {
    const s = await scene("Échoppe");
    const bet = await s.open();
    const v = (await outbox()).bets.find(b => b.id === bet.id)!;
    const msg = nextId();
    await publish(bet.id, s.ids.bets, v.changedAt, msg);
    await link(s.gm, s.g.id, s.ids.guild, s.ids.bets, s.ids.gm);
    expect((await db().select().from(discordDeletions).where(eq(discordDeletions.messageId, msg))).length).toBe(0);
    const [row] = await db().select().from(tavernBets).where(eq(tavernBets.id, bet.id));
    expect(row!.discordMessageId).toBe(msg);
  });

  it("le salon des paris ne peut pas devenir celui des sondages ou des raids", async () => {
    const s = await scene("Gargote");
    const { code } = (await s.gm.c.post(`/api/groups/${s.g.id}/discord/polls-code`)).json();
    expect((await bot("POST", "/internal/discord/bind", { code, guildId: s.ids.guild, channelId: s.ids.bets, discordUserId: s.ids.gm })).statusCode).toBe(400);
    const { code: raids } = (await s.gm.c.post(`/api/groups/${s.g.id}/discord/code`)).json();
    expect((await bot("POST", "/internal/discord/bind", { code: raids, guildId: s.ids.guild, channelId: s.ids.bets, discordUserId: s.ids.gm })).statusCode).toBe(400);
  });

  it("Taverne coupée : pas de ticket", async () => {
    const s = await scene("Cabaret");
    const bet = await s.open();
    await setTavern(db(), s.g.id, s.gm.user.id, false, new Date());
    expect((await bot("POST", `/internal/discord/bets/${bet.id}/quote`, { discordUserId: s.ids.a, side: "yes" })).statusCode).toBe(409);
  });
});

describe("paris en or sur Discord", () => {
  const po = (n: number) => n * 10_000;
  /** Scène + caissier (joueur b) ; le joueur a a 70 po disponibles ; un pari en or ouvert par le chef. */
  async function goldScene(name: string) {
    const s = await scene(name);
    expect((await s.gm.c.put(`/api/groups/${s.g.id}/members/${s.b.user.id}/cashier`, { cashier: true })).statusCode).toBe(200);
    await deposit(db(), s.g.id, s.b.user.id, s.a.user.id, po(70));
    const bet = (await s.gm.c.post(`/api/groups/${s.g.id}/tavern/bets`, { question: "Le tank meurt-il sur Onyxia ?", closesAt: soon(), currency: "gold" })).json() as { id: string };
    return { ...s, bet };
  }

  it("la vue : monnaie, pot, caissier ; la carte se dessine", async () => {
    const s = await goldScene("Écu");
    const v = (await bot("GET", `/internal/discord/bets/${s.bet.id}/view`)).json();
    expect(v).toMatchObject({ currency: "gold", pool: { yes: 0, no: 0, pot: 0, oddsYes: null, oddsNo: null } });
    expect(v.cashier).toBeTruthy();
    const card = await bot("GET", `/internal/discord/bets/${s.bet.id}/card.png`);
    expect([card.statusCode, card.headers["content-type"]]).toEqual([200, "image/png"]);
  });

  it("ticket en po : montants coupés au disponible puis au plafond ; mise ; Ma mise ; pas d'or : panneau du caissier", async () => {
    const s = await goldScene("Ducat");
    const q = (await bot("POST", `/internal/discord/bets/${s.bet.id}/quote`, { discordUserId: s.ids.a, side: "yes" })).json();
    expect(q).toMatchObject({ currency: "gold", available: po(70), remaining: po(100) });
    expect(q.presets.map((p: { amount: number; max?: boolean }) => [p.amount, !!p.max])).toEqual([[10, false], [25, false], [50, false], [70, true]]);
    const t = (await bot("POST", `/internal/discord/bets/${s.bet.id}/quote`, { discordUserId: s.ids.a, side: "yes", amount: 25 })).json();
    expect(t.quote).toMatchObject({ amount: 25, gain: po(25), oddsAfter: 1 });
    const buy = await bot("POST", `/internal/discord/bets/${s.bet.id}/buy`, { discordUserId: s.ids.a, side: "yes", amount: 25 });
    expect(buy.statusCode).toBe(200);
    expect(buy.json()).toMatchObject({ currency: "gold", staked: po(25), available: po(45), total: po(25) });
    await setLimits(db(), s.g.id, s.b.user.id, { maxStake: po(50), maxBalance: po(500) });
    const q2 = (await bot("POST", `/internal/discord/bets/${s.bet.id}/quote`, { discordUserId: s.ids.a, side: "no" })).json();
    expect(q2.presets.map((p: { amount: number; max?: boolean }) => [p.amount, !!p.max])).toEqual([[10, false], [25, true]]);
    expect((await bot("POST", `/internal/discord/bets/${s.bet.id}/quote`, { discordUserId: s.ids.a, side: "no", amount: 30 })).statusCode).toBe(409);
    const mine = (await bot("POST", `/internal/discord/bets/${s.bet.id}/mine`, { discordUserId: s.ids.a })).json();
    expect(mine).toMatchObject({ currency: "gold", stakeYes: po(25), stakeNo: 0, ifYes: po(25), available: po(45), canSell: false });
    const none = (await bot("POST", `/internal/discord/bets/${s.bet.id}/quote`, { discordUserId: s.ids.b, side: "yes" })).json();
    expect(none).toMatchObject({ currency: "gold", available: 0, presets: [] });
    expect(none.cashier).toBeTruthy();
    // Un pari en jetons répond comme avant, avec sa monnaie
    const tok = await s.open();
    expect((await bot("POST", `/internal/discord/bets/${tok.id}/quote`, { discordUserId: s.ids.a, side: "yes" })).json()).toMatchObject({ currency: "tokens", balance: 1000 });
  });
});
