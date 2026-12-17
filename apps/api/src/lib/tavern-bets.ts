import { BET_LIMITS, betBuy, betPrice, betSell, GOLD, poolPayouts, poolTotals, type BetBook, type BetSide } from "@forever/game-data";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { groupMembers, groups, raids, tavernBets, tavernBetTrades, tavernSeasons, users } from "../db/schema";
import { membership } from "./groups";
import { badRequest, conflict, forbidden, notFound } from "./http";
import { N } from "./i18n";
import { balances, representatives, type Tx } from "./tavern";
import { cashierOf, goldLock, goldWallets, myGold } from "./tavern-gold";

/**
 * Paris de la Taverne (16/12/2026, premier essai). Le pari appartient à la saison ouverte à sa création ; les jetons sont
 * ceux de la Taverne (voir balances() dans tavern.ts). Prix : packages/game-data/src/bets.ts.
 * Statut affiché : `closed` = ouvert mais la fin des achats est passée (calculé, jamais stocké).
 */

export type BetStatus = "proposed" | "open" | "closed" | "resolved" | "cancelled";
export interface Who { userId: string; name: string; cls: string }
export type BetCurrency = "tokens" | "gold";
/** Pari en or (17/12/2026) : mises de chaque côté, pot et cotes (pot / côté ; côté vide : null), en pièces de cuivre. */
export interface BetPool { yes: number; no: number; pot: number; oddsYes: number | null; oddsNo: number | null }
export interface BetRow {
  id: string; question: string; status: BetStatus; outcome: BetSide | null; startPct: number;
  currency: BetCurrency; pool: BetPool | null;
  price: number; pot: number; bettors: number; closesAt: string; createdAt: string;
  /** Parts nettes vendues de chaque côté : le site refait le calcul des prix (estimation avant d'acheter). */
  shares: { yes: number; no: number };
  raid: { id: string; name: string; at: string | null } | null;
  createdBy: Who | null; proposedBy: Who | null;
  /**
   * Jetons : parts, payé, valeur. Or : mises de chaque côté (stakeYes/stakeNo), ce qu'elles rapporteraient si ce côté
   * gagnait maintenant (ifYes/ifNo), et ce qui a été reçu une fois tranché (won ; null avant).
   */
  mine: { yes: number; no: number; paid: number; value: number; stakeYes: number; stakeNo: number; ifYes: number; ifNo: number; won: number | null };
  canTrade: boolean; why?: "creator" | "excluded" | "closed";
}
export interface BetDetail extends BetRow {
  excluded: Who[];
  history: { at: string; price: number }[];
  recent: { who: Who; side: BetSide; shares: number; cost: number; at: string }[];
}
export interface GoldInfo { available: number; engaged: number; maxStake: number; cashier: Who | null; requested: { id: string; amount: number } | null }
export interface BetsPage { enabled: boolean; canManage: boolean; balance: number; gold: GoldInfo | null; bets: BetRow[] }

export type BetRecord = typeof tavernBets.$inferSelect;
type TradeRecord = typeof tavernBetTrades.$inferSelect;

const shown = (b: Pick<BetRecord, "status" | "closesAt">, now: Date): BetStatus => b.status === "open" && b.closesAt <= now ? "closed" : b.status;
const isManager = (role: string, bookmaker: boolean) => role === "owner" || role === "officer" || bookmaker;

export { openSeason };

/** Officier, propriétaire ou membre nommé bookmaker. Pas membre : 404. */
export async function isBookmaker(db: Tx, groupId: string, userId: string): Promise<boolean> {
  const [m] = await db.select({ role: groupMembers.role, bookmaker: groupMembers.bookmaker }).from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  if (!m) throw notFound(N("Guilde introuvable."));
  return isManager(m.role, m.bookmaker);
}

/** La saison ouverte ; Taverne coupée : 409. */
async function openSeason(db: Tx, groupId: string): Promise<string> {
  const [g] = await db.select({ on: groups.tavernEnabled }).from(groups).where(eq(groups.id, groupId));
  if (!g) throw notFound(N("Guilde introuvable."));
  if (!g.on) throw conflict(N("La Taverne est coupée par la guilde."));
  const [s] = await db.select({ id: tavernSeasons.id }).from(tavernSeasons).where(and(eq(tavernSeasons.groupId, groupId), isNull(tavernSeasons.endedAt)));
  if (!s) throw conflict(N("La Taverne est coupée par la guilde."));
  return s.id;
}

async function betOf(db: Tx, groupId: string, betId: string, lock = false): Promise<BetRecord> {
  const q = db.select().from(tavernBets).where(and(eq(tavernBets.id, betId), eq(tavernBets.groupId, groupId)));
  const [b] = lock ? await q.for("update") : await q;
  if (!b) throw notFound(N("Pari introuvable."));
  return b;
}

const bookOf = (b: Pick<BetRecord, "startPct">, trades: Pick<TradeRecord, "side" | "shares">[]): BetBook => {
  const book = { yes: 0, no: 0, startPct: b.startPct };
  for (const t of trades) book[t.side] += t.shares;
  return book;
};

interface BetInput { question: string; closesAt: Date; startPct?: number; raidId?: string | null; excluded?: string[]; currency?: BetCurrency }

/** Pari en or : il faut un caissier (membre de la guilde). */
async function needCashier(db: Tx, groupId: string) {
  const c = await cashierOf(db, groupId);
  if (!c.cashierId) throw conflict(N("Un officier doit d'abord nommer le caissier."));
  return c;
}

async function checkInput(db: Tx, groupId: string, input: Partial<BetInput>, now: Date) {
  if (input.question !== undefined) {
    const q = input.question.trim();
    if (q.length < BET_LIMITS.questionMin || q.length > BET_LIMITS.questionMax) throw badRequest(N("La question doit faire de 3 à 140 caractères."));
  }
  if (input.closesAt !== undefined) {
    if (input.closesAt <= now) throw badRequest(N("La fin des achats doit être dans le futur."));
    if (input.closesAt.getTime() - now.getTime() > BET_LIMITS.maxDays * 86400e3) throw badRequest(N("La fin des achats doit être dans les 30 jours."));
  }
  if (input.startPct !== undefined && !(Number.isInteger(input.startPct) && input.startPct >= BET_LIMITS.startMin && input.startPct <= BET_LIMITS.startMax))
    throw badRequest(N("La cote de départ doit être entre 5 et 95 %."));
  if (input.raidId) {
    const [r] = await db.select({ id: raids.id }).from(raids).where(and(eq(raids.id, input.raidId), eq(raids.groupId, groupId)));
    if (!r) throw badRequest(N("Raid introuvable."));
  }
  if (input.excluded?.length) {
    const ms = await db.select({ u: groupMembers.userId }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), inArray(groupMembers.userId, input.excluded)));
    if (ms.length !== new Set(input.excluded).size) throw badRequest(N("Un joueur exclu n'est pas membre de la guilde."));
  }
}

async function openCount(db: Tx, groupId: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(tavernBets).where(and(eq(tavernBets.groupId, groupId), eq(tavernBets.status, "open")));
  return r?.n ?? 0;
}

/** Bookmaker : pari ouvert tout de suite ; autre membre : proposition (5 en attente au plus). */
export async function createBet(db: Db, groupId: string, userId: string, input: BetInput, now = new Date()): Promise<{ id: string; status: "open" | "proposed" }> {
  return db.transaction(async tx => {
    const seasonId = await openSeason(tx, groupId);
    const manager = await isBookmaker(tx, groupId, userId);
    await checkInput(tx, groupId, input, now);
    const currency = input.currency ?? "tokens";
    if (currency === "gold") await needCashier(tx, groupId);
    if (manager) {
      if (await openCount(tx, groupId) >= BET_LIMITS.maxOpen) throw conflict(N("20 paris ouverts au plus : tranche ou annule un pari avant d'en ouvrir un autre."));
    } else {
      const [p] = await tx.select({ n: sql<number>`count(*)::int` }).from(tavernBets)
        .where(and(eq(tavernBets.groupId, groupId), eq(tavernBets.status, "proposed"), eq(tavernBets.proposedBy, userId)));
      if ((p?.n ?? 0) >= BET_LIMITS.maxProposals) throw conflict(N("Tu as déjà 5 propositions en attente."));
    }
    const status = manager ? "open" as const : "proposed" as const;
    const [row] = await tx.insert(tavernBets).values({
      groupId, seasonId, question: input.question.trim(), status, currency, startPct: currency === "gold" ? 50 : input.startPct ?? 50, closesAt: input.closesAt,
      raidId: input.raidId ?? null, excluded: [...new Set(input.excluded ?? [])],
      createdBy: manager ? userId : null, proposedBy: manager ? null : userId, createdAt: now, discordChangedAt: now,
    }).returning({ id: tavernBets.id });
    return { id: row!.id, status };
  });
}

/** Bookmaker : ouvre une proposition (fin, cote et exclus modifiables) ; il en devient le créateur. */
export async function approveBet(db: Db, groupId: string, userId: string, betId: string, patch: Partial<Pick<BetInput, "closesAt" | "startPct" | "excluded">>, now = new Date()) {
  return db.transaction(async tx => {
    await openSeason(tx, groupId);
    if (!await isBookmaker(tx, groupId, userId)) throw forbidden(N("Réservé aux bookmakers de la guilde."));
    const b = await betOf(tx, groupId, betId, true);
    if (b.status !== "proposed") throw conflict(N("Ce pari n'est plus une proposition."));
    if (b.currency === "gold") await needCashier(tx, groupId);
    const next = { closesAt: patch.closesAt ?? b.closesAt, startPct: patch.startPct ?? b.startPct, excluded: patch.excluded ?? b.excluded };
    await checkInput(tx, groupId, next, now);
    if (await openCount(tx, groupId) >= BET_LIMITS.maxOpen) throw conflict(N("20 paris ouverts au plus : tranche ou annule un pari avant d'en ouvrir un autre."));
    await tx.update(tavernBets).set({ ...next, excluded: [...new Set(next.excluded)], status: "open", createdBy: userId, discordChangedAt: now }).where(eq(tavernBets.id, betId));
  });
}

/** Refuser (bookmaker) ou retirer (son auteur) une proposition : elle est effacée. */
export async function deleteProposal(db: Db, groupId: string, userId: string, betId: string) {
  return db.transaction(async tx => {
    const manager = await isBookmaker(tx, groupId, userId);
    const b = await betOf(tx, groupId, betId, true);
    if (b.status !== "proposed") throw conflict(N("Ce pari n'est plus une proposition."));
    if (!manager && b.proposedBy !== userId) throw forbidden(N("Réservé aux bookmakers de la guilde."));
    await tx.delete(tavernBets).where(eq(tavernBets.id, betId));
  });
}

/** Acheter pour `amount` jetons ou revendre `shares` parts, au prix du moment. Un seul mouvement à la fois par joueur. */
export async function tradeBet(db: Db, groupId: string, userId: string, betId: string,
  t: { action: "buy"; side: BetSide; amount: number } | { action: "sell"; side: BetSide; shares: number } | { action: "stake"; side: BetSide; amount: number },
  now = new Date()): Promise<{ shares: number; cost: number }> {
  if (t.action === "stake") return stakeGold(db, groupId, userId, betId, t.side, t.amount, now);
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bet:${groupId}:${userId}`}))`);
    const seasonId = await openSeason(tx, groupId);
    await isBookmaker(tx, groupId, userId); // membre de la guilde, sinon 404
    const b = await betOf(tx, groupId, betId, true);
    if (b.currency === "gold") throw conflict(N("Ce pari se joue en or : mise un montant en po."));
    if (b.status !== "open" || b.closesAt <= now || b.seasonId !== seasonId) throw conflict(N("Ce pari est fermé."));
    if (b.createdBy === userId) throw conflict(N("Tu ne peux pas parier sur un pari que tu as ouvert."));
    if (b.excluded.includes(userId)) throw conflict(N("Tu es exclu de ce pari."));
    const trades = await tx.select({ side: tavernBetTrades.side, shares: tavernBetTrades.shares, userId: tavernBetTrades.userId }).from(tavernBetTrades).where(eq(tavernBetTrades.betId, betId));
    const book = bookOf(b, trades);
    let shares: number, cost: number;
    if (t.action === "buy") {
      const r = Number.isInteger(t.amount) ? betBuy(book, t.side, t.amount) : null;
      if (!r) throw conflict(N("Pas assez de jetons pour une part."));
      const mine = (await balances(tx, groupId, now)).get(userId)?.balance ?? 0;
      if (r.cost > mine) throw conflict(N("Tu n'as pas assez de jetons."));
      ({ shares, cost } = r);
    } else {
      const own = trades.filter(x => x.userId === userId && x.side === t.side).reduce((a, x) => a + x.shares, 0);
      if (!Number.isInteger(t.shares) || t.shares < 1 || t.shares > own) throw conflict(N("Tu n'as pas autant de parts."));
      shares = -t.shares;
      cost = -betSell(book, t.side, t.shares);
    }
    await tx.insert(tavernBetTrades).values({ betId, groupId, userId, side: t.side, shares, cost, at: now });
    // Message Discord du pari à refaire (cotes, pot)
    await tx.update(tavernBets).set({ discordChangedAt: now }).where(eq(tavernBets.id, betId));
    return { shares, cost };
  });
}

/**
 * Miser de l'or (pari en or, pot commun) : po entières, au plus le disponible du joueur et le plafond par pari (ses mises
 * des deux côtés). Même verrou que ses retraits : jamais de solde négatif.
 */
async function stakeGold(db: Db, groupId: string, userId: string, betId: string, side: BetSide, amount: number, now: Date): Promise<{ shares: number; cost: number }> {
  if (!Number.isInteger(amount) || amount < GOLD.copperPerGold || amount % GOLD.copperPerGold !== 0) throw badRequest(N("La mise doit être en po entières, au moins 1 po."));
  return db.transaction(async tx => {
    await goldLock(tx, groupId, userId);
    const seasonId = await openSeason(tx, groupId);
    await isBookmaker(tx, groupId, userId); // membre de la guilde, sinon 404
    const b = await betOf(tx, groupId, betId, true);
    if (b.currency !== "gold") throw conflict(N("Ce pari se joue en jetons."));
    if (b.status !== "open" || b.closesAt <= now || b.seasonId !== seasonId) throw conflict(N("Ce pari est fermé."));
    if (b.createdBy === userId) throw conflict(N("Tu ne peux pas parier sur un pari que tu as ouvert."));
    if (b.excluded.includes(userId)) throw conflict(N("Tu es exclu de ce pari."));
    const { limits } = await needCashier(tx, groupId);
    const [m] = await tx.select({ n: sql<number>`coalesce(sum(${tavernBetTrades.cost}), 0)::bigint` }).from(tavernBetTrades)
      .where(and(eq(tavernBetTrades.betId, betId), eq(tavernBetTrades.userId, userId)));
    const already = Number(m?.n ?? 0);
    if (already + amount > limits.maxStake) {
      const left = Math.max(0, limits.maxStake - already);
      throw conflict(N("Au plus {max} po par pari : il te reste {left} po sur celui-ci."), { max: limits.maxStake / GOLD.copperPerGold, left: Math.floor(left / GOLD.copperPerGold) });
    }
    const mine = (await goldWallets(tx, groupId)).wallets.get(userId);
    if ((mine?.available ?? 0) < amount) throw conflict(N("Tu n'as pas assez d'or disponible."));
    await tx.insert(tavernBetTrades).values({ betId, groupId, userId, side, shares: amount, cost: amount, at: now });
    await tx.update(tavernBets).set({ discordChangedAt: now }).where(eq(tavernBets.id, betId));
    return { shares: amount, cost: amount };
  });
}

/** Fermer, trancher, annuler : un bookmaker qui a des parts dans le pari ne le gère pas (un autre bookmaker le fait). */
async function manage(db: Db, groupId: string, userId: string, betId: string, fn: (tx: Tx, b: BetRecord) => Promise<void>) {
  return db.transaction(async tx => {
    if (!await isBookmaker(tx, groupId, userId)) throw forbidden(N("Réservé aux bookmakers de la guilde."));
    const b = await betOf(tx, groupId, betId, true);
    const [mine] = await tx.select({ id: tavernBetTrades.id }).from(tavernBetTrades).where(and(eq(tavernBetTrades.betId, betId), eq(tavernBetTrades.userId, userId))).limit(1);
    if (mine) throw conflict(N("Tu as parié sur ce pari : un autre bookmaker doit le fermer, le trancher ou l'annuler."));
    await fn(tx, b);
  });
}

/** Fermer maintenant (au pull) : la fin des achats devient maintenant ; déjà fermé : rien. */
export const closeBet = (db: Db, groupId: string, userId: string, betId: string, now = new Date()) => manage(db, groupId, userId, betId, async (tx, b) => {
  if (b.status !== "open") throw conflict(N("Ce pari n'est pas ouvert."));
  if (b.closesAt > now) await tx.update(tavernBets).set({ closesAt: now, discordChangedAt: now }).where(eq(tavernBets.id, b.id));
});

/** Trancher : après la fin des achats ; chaque part gagnante rapporte 1 jeton. */
export const resolveBet = (db: Db, groupId: string, userId: string, betId: string, outcome: BetSide, now = new Date()) => manage(db, groupId, userId, betId, async (tx, b) => {
  if (b.status !== "open") throw conflict(N("Ce pari n'est pas ouvert."));
  if (b.closesAt > now) throw conflict(N("Ferme le pari avant de le trancher."));
  await tx.update(tavernBets).set({ status: "resolved", outcome, resolvedBy: userId, resolvedAt: now, discordChangedAt: now }).where(eq(tavernBets.id, b.id));
});

/** Annuler avant d'être tranché : chacun récupère ce qu'il a payé moins ce qu'il a reçu. */
export const cancelBet = (db: Db, groupId: string, userId: string, betId: string, now = new Date()) => manage(db, groupId, userId, betId, async (tx, b) => {
  if (b.status !== "open") throw conflict(N("Ce pari n'est pas ouvert."));
  await tx.update(tavernBets).set({ status: "cancelled", resolvedBy: userId, resolvedAt: now, discordChangedAt: now }).where(eq(tavernBets.id, b.id));
});

/* ---------- Lecture ---------- */

async function whoMap(db: Tx, groupId: string, ids: (string | null)[]): Promise<Map<string, Who>> {
  const reps = await representatives(db, groupId);
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const missing = want.filter(id => !reps.has(id));
  const names = missing.length ? await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, missing)) : [];
  const out = new Map<string, Who>();
  for (const id of want) {
    const r = reps.get(id);
    out.set(id, { userId: id, name: r?.name ?? names.find(n => n.id === id)?.name ?? "?", cls: r?.cls ?? "" });
  }
  return out;
}

/** Pari en or : mises de chaque côté, pot, cotes. */
export function poolOf(trades: Pick<TradeRecord, "side" | "cost">[]): BetPool {
  const t = poolTotals(trades.map(x => ({ side: x.side, amount: x.cost })));
  return { ...t, oddsYes: t.yes ? t.pot / t.yes : null, oddsNo: t.no ? t.pot / t.no : null };
}
/** Part de OUI dans le pot (pari en or) : 0,5 tant que personne n'a misé. */
const poolShare = (p: BetPool) => (p.pot ? p.yes / p.pot : 0.5);

export function rowOf(b: BetRecord, trades: TradeRecord[], who: Map<string, Who>, raid: BetRow["raid"], userId: string, now: Date): BetRow {
  const status = shown(b, now);
  const book = bookOf(b, trades);
  const mineT = trades.filter(t => t.userId === userId);
  const yes = mineT.filter(t => t.side === "yes").reduce((a, t) => a + t.shares, 0);
  const no = mineT.filter(t => t.side === "no").reduce((a, t) => a + t.shares, 0);
  const paid = mineT.reduce((a, t) => a + t.cost, 0);
  const why = b.createdBy === userId ? "creator" as const : b.excluded.includes(userId) ? "excluded" as const : status !== "open" ? "closed" as const : undefined;
  const base = {
    id: b.id, question: b.question, status, outcome: b.outcome, startPct: b.startPct, currency: b.currency,
    pot: trades.reduce((a, t) => a + t.cost, 0), bettors: new Set(trades.map(t => t.userId)).size,
    closesAt: b.closesAt.toISOString(), createdAt: b.createdAt.toISOString(), raid,
    createdBy: b.createdBy ? who.get(b.createdBy) ?? null : null, proposedBy: b.proposedBy ? who.get(b.proposedBy) ?? null : null,
    canTrade: !why, ...(why && { why }),
  };
  if (b.currency === "gold") {
    const pool = poolOf(trades);
    const ifSide = (side: BetSide, mine: number) => (mine && pool[side] ? Math.floor(mine * pool.pot / pool[side]) : 0);
    const won = b.status === "resolved" && b.outcome
      ? poolPayouts(trades.filter(t => t.userId).map(t => ({ userId: t.userId!, side: t.side, amount: t.cost })), b.outcome).payouts.get(userId) ?? 0
      : b.status === "cancelled" ? paid : null;
    return {
      ...base, pool, price: poolShare(pool), shares: { yes: pool.yes, no: pool.no },
      mine: { yes: 0, no: 0, paid, value: won ?? paid, stakeYes: yes, stakeNo: no, ifYes: ifSide("yes", yes), ifNo: ifSide("no", no), won },
    };
  }
  const value = b.status === "resolved" ? (b.outcome === "yes" ? yes : no)
    : b.status === "cancelled" ? 0 : (yes ? betSell(book, "yes", yes) : 0) + (no ? betSell(book, "no", no) : 0);
  return {
    ...base, pool: null, price: betPrice(book), shares: { yes: book.yes, no: book.no },
    mine: { yes, no, paid, value, stakeYes: 0, stakeNo: 0, ifYes: 0, ifNo: 0, won: null },
  };
}

export async function load(db: Tx, groupId: string, bets: BetRecord[]) {
  const ids = bets.map(b => b.id);
  const trades = ids.length ? await db.select().from(tavernBetTrades).where(inArray(tavernBetTrades.betId, ids)).orderBy(asc(tavernBetTrades.at), asc(tavernBetTrades.id)) : [];
  const raidIds = [...new Set(bets.map(b => b.raidId).filter((x): x is string => !!x))];
  const rs = raidIds.length ? await db.select({ id: raids.id, name: raids.name, at: raids.scheduledAt }).from(raids).where(inArray(raids.id, raidIds)) : [];
  const who = await whoMap(db, groupId, [...bets.flatMap(b => [b.createdBy, b.proposedBy, ...b.excluded]), ...trades.map(t => t.userId)]);
  const raidOf = (id: string | null) => { const r = id ? rs.find(x => x.id === id) : undefined; return r ? { id: r.id, name: r.name, at: r.at?.toISOString() ?? null } : null; };
  return { trades, who, raidOf };
}

/** La vue Paris : paris de la saison ouverte (les terminés : 30 derniers), propositions comprises. */
export async function betsPage(db: Db, groupId: string, userId: string, now = new Date()): Promise<BetsPage> {
  await membership(db, groupId, userId);
  const [g] = await db.select({ on: groups.tavernEnabled }).from(groups).where(eq(groups.id, groupId));
  if (!g?.on) return { enabled: false, canManage: false, balance: 0, gold: null, bets: [] };
  const seasonId = await openSeason(db, groupId);
  const canManage = await isBookmaker(db, groupId, userId);
  const live = await db.select().from(tavernBets).where(and(eq(tavernBets.seasonId, seasonId), inArray(tavernBets.status, ["proposed", "open"]))).orderBy(asc(tavernBets.closesAt));
  const done = await db.select().from(tavernBets).where(and(eq(tavernBets.seasonId, seasonId), inArray(tavernBets.status, ["resolved", "cancelled"]))).orderBy(desc(tavernBets.resolvedAt)).limit(30);
  const bets = [...live, ...done];
  const { trades, who, raidOf } = await load(db, groupId, bets);
  const balance = (await balances(db, groupId, now)).get(userId)?.balance ?? 0;
  const mg = await myGold(db, groupId, userId);
  const gold: GoldInfo = { available: mg.available, engaged: mg.engaged, maxStake: mg.limits.maxStake, cashier: mg.cashier, requested: mg.requested };
  return { enabled: true, canManage, balance, gold, bets: bets.map(b => rowOf(b, trades.filter(t => t.betId === b.id), who, raidOf(b.raidId), userId, now)) };
}

/** Un pari : sa ligne, les exclus, la courbe du prix de OUI après chaque mouvement et les 20 derniers mouvements. */
export async function betDetail(db: Db, groupId: string, userId: string, betId: string, now = new Date()): Promise<BetDetail> {
  await membership(db, groupId, userId);
  const b = await betOf(db, groupId, betId);
  const { trades, who, raidOf } = await load(db, groupId, [b]);
  const row = rowOf(b, trades, who, raidOf(b.raidId), userId, now);
  const book: BetBook = { yes: 0, no: 0, startPct: b.startPct };
  // Or : part de OUI dans le pot après chaque mise ; jetons : prix de OUI
  const gold = b.currency === "gold", sums = { yes: 0, no: 0 };
  const priceNow = () => (gold ? (sums.yes + sums.no ? sums.yes / (sums.yes + sums.no) : 0.5) : betPrice(book));
  const history = [{ at: b.createdAt.toISOString(), price: priceNow() }];
  for (const t of trades) { book[t.side] += t.shares; sums[t.side] += t.cost; history.push({ at: t.at.toISOString(), price: priceNow() }); }
  const unknown = (id: string | null): Who => (id && who.get(id)) || { userId: id ?? "", name: "?", cls: "" };
  return {
    ...row, excluded: b.excluded.map(unknown), history,
    recent: trades.slice(-20).reverse().map(t => ({ who: unknown(t.userId), side: t.side, shares: t.shares, cost: t.cost, at: t.at.toISOString() })),
  };
}
