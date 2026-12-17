import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { groups, tavernBets } from "./db/schema";
import { renderBetCard } from "./lib/bet-card";
import { betDiscordView, betHistory, betPublished, betsOutbox } from "./lib/bets-discord";
import { conflict, forbidden, notFound, parse } from "./lib/http";
import { N } from "./lib/i18n";
import { siteForGame } from "./lib/site";
import { betBuy, betPrice, GOLD, poolEstimate, type BetSide, type Game } from "@forever/game-data";
import { bus } from "./lib/events";
import { balances } from "./lib/tavern";
import { myGold } from "./lib/tavern-gold";
import { betDetail, load, openSeason, rowOf, tradeBet } from "./lib/tavern-bets";

/**
 * API interne du bot pour les paris de la Taverne (17/12/2026) : messages à poser ou refaire dans le salon des paris,
 * carte illustrée de chaque pari. Les achats depuis Discord passent par les mêmes règles que le site (lib/tavern-bets.ts).
 */

const snowflake = z.string().regex(/^\d{5,25}$/);
const idParam = z.object({ id: z.uuid() });

type Helpers = {
  linkedMember(discordUserId: string, groupId: string): Promise<{ user: { id: string; displayName: string; placeholder: boolean } | null; role: "owner" | "officer" | "member" | null }>;
};

export function betRoutes(app: FastifyInstance, db: Db, cfg: Config, h: Helpers) {
  const side = z.enum(["yes", "no"]);
  const who = { discordUserId: snowflake };
  /** Montants du ticket (17/12, choix de Flo : montants tout prêts). */
  const PRESETS = [50, 100, 250, 500];

  /** Le parieur : compte (ou compte sans connexion) lié à ce Discord, membre de la guilde du pari. */
  async function bettor(betId: string, discordUserId: string) {
    const [b] = await db.select({ groupId: tavernBets.groupId }).from(tavernBets).where(eq(tavernBets.id, betId));
    if (!b) throw notFound(N("Pari introuvable."));
    const { user, role } = await h.linkedMember(discordUserId, b.groupId);
    if (!user) throw forbidden(N("Pour parier, lie ton Discord à ton compte (Compte & sécurité), ou demande à un officier de te lier."));
    if (!role) throw forbidden(N("Tu n'es pas membre de cette guilde."));
    // Taverne coupée (ou saison close) : pas de ticket, comme sur le site
    await openSeason(db, b.groupId);
    return { groupId: b.groupId, userId: user.id };
  }
  const balanceOf = async (groupId: string, userId: string) => (await balances(db, groupId, new Date())).get(userId)?.balance ?? 0;
  /** Les mêmes refus que le site (fermé, créateur, exclu), avant même de montrer un ticket. */
  const tradable = (d: Awaited<ReturnType<typeof betDetail>>) => {
    if (d.canTrade) return;
    throw conflict(d.why === "creator" ? N("Tu ne peux pas parier sur un pari que tu as ouvert.") : d.why === "excluded" ? N("Tu es exclu de ce pari.") : N("Ce pari est fermé."));
  };

  /** Ticket : solde, montants tout prêts (ce qu'ils donnent), et le montant choisi s'il y en a un. */
  app.post("/internal/discord/bets/:id/quote", async (req: FastifyRequest) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ ...who, side, amount: z.number().int().min(1).max(1_000_000).optional() }), req.body);
    const { groupId, userId } = await bettor(id, body.discordUserId);
    const d = await betDetail(db, groupId, userId, id);
    tradable(d);
    if (d.currency === "gold") return goldQuote(groupId, userId, d, body.side, body.amount);
    const balance = await balanceOf(groupId, userId);
    const book = { yes: d.shares.yes, no: d.shares.no, startPct: d.startPct };
    const at = (amount: number) => { const r = betBuy(book, body.side, amount); return r && { amount, shares: r.shares, payout: r.shares, cost: r.cost }; };
    const presets = (balance < PRESETS[0]! ? (balance >= 1 ? [balance] : []) : PRESETS.filter(a => a <= balance))
      .map(at).filter(x => !!x).map(x => ({ amount: x.amount, shares: x.shares, payout: x.payout, ...(balance < PRESETS[0]! && { all: true }) }));
    let quote = undefined;
    if (body.amount) {
      if (body.amount > balance) throw conflict(N("Tu n'as pas assez de jetons."));
      const r = at(body.amount);
      if (!r) throw conflict(N("Pas assez de jetons pour une part."));
      const yesBefore = betPrice(book);
      const after = { ...book, [body.side]: book[body.side as BetSide] + r.shares };
      const yesAfter = betPrice(after);
      quote = { amount: body.amount, shares: r.shares, payout: r.payout, cost: r.cost,
        priceBefore: body.side === "yes" ? yesBefore : 1 - yesBefore, priceAfter: body.side === "yes" ? yesAfter : 1 - yesAfter };
    }
    return { currency: "tokens" as const, balance, price: d.price, presets, ...(quote && { quote }) };
  });

  /**
   * Ticket d'un pari en or (17/12/2026) : or disponible, ce qui reste du plafond sur ce pari, montants en po (10, 25, 50,
   * 100) coupés au plus petit des deux ; le plus haut montré est marqué `max` quand la coupe tombe sous 100 po.
   */
  async function goldQuote(groupId: string, userId: string, d: Awaited<ReturnType<typeof betDetail>>, s: BetSide, amount?: number) {
    const mg = await myGold(db, groupId, userId);
    if (!mg.cashier) throw conflict(N("Un officier doit d'abord nommer le caissier."));
    const remaining = Math.max(0, mg.limits.maxStake - d.mine.stakeYes - d.mine.stakeNo);
    const capPo = Math.floor(Math.min(mg.available, remaining) / GOLD.copperPerGold);
    const pool = d.pool!;
    const stakes = [{ userId: "y", side: "yes" as const, amount: pool.yes }, { userId: "n", side: "no" as const, amount: pool.no }];
    const at = (po: number) => { const e = poolEstimate(stakes, s, po * GOLD.copperPerGold); return { amount: po, gain: e.gain, oddsAfter: e.oddsAfter }; };
    const amounts: number[] = GOLD.presetsGold.filter(a => a <= capPo);
    const top = GOLD.presetsGold.at(-1)!;
    if (capPo >= 1 && capPo < top && !amounts.includes(capPo)) amounts.push(capPo);
    const presets = amounts.map((a, i) => ({ ...at(a), ...(capPo < top && i === amounts.length - 1 && { max: true as const }) }));
    let quote = undefined;
    if (amount) {
      if (amount * GOLD.copperPerGold > mg.available) throw conflict(N("Tu n'as pas assez d'or disponible."));
      if (amount * GOLD.copperPerGold > remaining)
        throw conflict(N("Au plus {max} po par pari : il te reste {left} po sur celui-ci."), { max: mg.limits.maxStake / GOLD.copperPerGold, left: Math.floor(remaining / GOLD.copperPerGold) });
      quote = { ...at(amount), oddsBefore: s === "yes" ? pool.oddsYes : pool.oddsNo };
    }
    return { currency: "gold" as const, available: mg.available, remaining, maxStake: mg.limits.maxStake, cashier: mg.cashier.name, presets, ...(quote && { quote }) };
  }

  /** Valider le ticket : achète ce montant au prix du moment ; « moved » si les parts ne sont plus celles du ticket. */
  app.post("/internal/discord/bets/:id/buy", async (req: FastifyRequest) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ ...who, side, amount: z.number().int().min(1).max(1_000_000), expectShares: z.number().int().min(1).optional() }), req.body);
    const { groupId, userId } = await bettor(id, body.discordUserId);
    const [cur] = await db.select({ c: tavernBets.currency }).from(tavernBets).where(eq(tavernBets.id, id));
    if (cur?.c === "gold") {
      // Pari en or : le montant est en po ; la mise est enregistrée en cuivre
      const r = await tradeBet(db, groupId, userId, id, { action: "stake", side: body.side, amount: body.amount * GOLD.copperPerGold });
      bus.group({ t: "tavern", g: groupId });
      const d = await betDetail(db, groupId, userId, id);
      return { currency: "gold" as const, staked: r.cost, available: (await myGold(db, groupId, userId)).available, total: d.mine.stakeYes + d.mine.stakeNo };
    }
    const r = await tradeBet(db, groupId, userId, id, { action: "buy", side: body.side, amount: body.amount });
    bus.group({ t: "tavern", g: groupId });
    return { currency: "tokens" as const, shares: r.shares, cost: r.cost, balance: await balanceOf(groupId, userId), moved: body.expectShares !== undefined && body.expectShares !== r.shares };
  });

  /** Mes parts : par côté, payées, ce qu'elles valent, ce qu'elles rapportent si ce côté gagne. */
  app.post("/internal/discord/bets/:id/mine", async (req: FastifyRequest) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object(who), req.body);
    const { groupId, userId } = await bettor(id, body.discordUserId);
    const d = await betDetail(db, groupId, userId, id);
    if (d.currency === "gold") return {
      currency: "gold" as const, status: d.status, outcome: d.outcome, stakeYes: d.mine.stakeYes, stakeNo: d.mine.stakeNo,
      oddsYes: d.pool?.oddsYes ?? null, oddsNo: d.pool?.oddsNo ?? null, ifYes: d.mine.ifYes, ifNo: d.mine.ifNo, won: d.mine.won,
      available: (await myGold(db, groupId, userId)).available, canSell: false,
    };
    return {
      currency: "tokens" as const, balance: await balanceOf(groupId, userId), status: d.status, outcome: d.outcome,
      yes: d.mine.yes, no: d.mine.no, paid: d.mine.paid, value: d.mine.value, payoutYes: d.mine.yes, payoutNo: d.mine.no,
      canSell: d.status === "open" && (d.mine.yes > 0 || d.mine.no > 0),
    };
  });

  /** Revendre au prix du moment. */
  app.post("/internal/discord/bets/:id/sell", async (req: FastifyRequest) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ ...who, side, shares: z.number().int().min(1).max(10_000_000) }), req.body);
    const { groupId, userId } = await bettor(id, body.discordUserId);
    const r = await tradeBet(db, groupId, userId, id, { action: "sell", side: body.side, shares: body.shares });
    bus.group({ t: "tavern", g: groupId });
    return { received: -r.cost, balance: await balanceOf(groupId, userId) };
  });
  const originOf = (game: Game) => siteForGame(cfg, game).origin;

  app.get("/internal/discord/bets/outbox", async () => ({ bets: await betsOutbox(db, originOf) }));

  app.get("/internal/discord/bets/:id/view", async (req: FastifyRequest) => {
    const v = await betDiscordView(db, parse(idParam, req.params).id, originOf);
    if (!v) throw notFound(N("Pari introuvable."));
    return v;
  });

  app.post("/internal/discord/bets/:id/published", async (req: FastifyRequest) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ channelId: snowflake, messageId: snowflake, changedAt: z.iso.datetime({ offset: true }) }), req.body);
    await betPublished(db, id, { ...body, changedAt: new Date(body.changedAt) });
    return { ok: true };
  });

  /** Carte du pari (PNG), dans la langue de la guilde. */
  app.get("/internal/discord/bets/:id/card.png", async (req: FastifyRequest, reply) => {
    const { id } = parse(idParam, req.params);
    const [r] = await db.select({ bet: tavernBets, lang: groups.lang }).from(tavernBets).innerJoin(groups, eq(groups.id, tavernBets.groupId)).where(eq(tavernBets.id, id));
    if (!r) throw notFound(N("Pari introuvable."));
    const { trades, who, raidOf } = await load(db, r.bet.groupId, [r.bet]);
    const row = rowOf(r.bet, trades, who, raidOf(r.bet.raidId), "", new Date());
    const png = await renderBetCard({
      status: row.status === "proposed" ? "open" : row.status, outcome: r.bet.outcome, price: row.price, pot: row.pot, bettors: row.bettors,
      history: r.bet.currency === "gold" ? [] : await betHistory(db, r.bet), currency: r.bet.currency, pool: row.pool,
    }, r.lang);
    return reply.type("image/png").header("cache-control", "no-store").send(png);
  });
}
