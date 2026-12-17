import { GOLD, poolPayouts, type BetSide, type PoolStake } from "@forever/game-data";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { groupMembers, groups, tavernBets, tavernBetTrades, tavernGoldMoves, users } from "../db/schema";
import { badRequest, conflict, forbidden, notFound } from "./http";
import { N } from "./i18n";
import { representatives, type Tx } from "./tavern";

/**
 * Caisse en or des paris de la Taverne (17/12/2026, conception 2026-12-17-paris-or-design.md). Un caissier unique, nommé
 * par un officier, tient l'or en jeu ; le site fait les comptes. Montants en pièces de cuivre. Rien n'est stocké en dur :
 * le solde de chacun se recalcule des dépôts, des retraits et des mises en or (tous les paris en or de la guilde, toutes
 * saisons). La caisse ne dépend ni des saisons ni du réglage de la Taverne : chacun peut toujours récupérer son or.
 */

export interface Who { userId: string; name: string; cls: string }
export interface GoldWallet { available: number; engaged: number; requested: number; deposited: number }
export interface GoldLimits { maxStake: number; maxBalance: number }

const EMPTY = (): GoldWallet => ({ available: 0, engaged: 0, requested: 0, deposited: 0 });

/** Un geste à la fois sur l'or d'un joueur (mise, retrait, dépôt, annulation) : même clé partout, jamais de solde négatif. */
export async function goldLock(tx: Pick<Db, "execute">, groupId: string, userId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`gold:${groupId}:${userId}`}))`);
}

/**
 * Compte supprimé (relecture finale du 17/12) : ses lignes restent, sans joueur (user_id NULL). Elles gardent leur place
 * dans les comptes : ses mises restent dans le pot de chaque pari (une clé par mise : les gains des autres ne bougent
 * pas), et tout ce qui lui revient va dans un solde « comptes supprimés » (clé DELETED).
 */
export const DELETED = "";
export const stakeKey = (t: { id: string; userId: string | null }) => t.userId ?? `deleted:${t.id}`;
const walletKey = (k: string) => (k.startsWith("deleted:") ? DELETED : k);
/** Mises d'un pari pour le pot commun, mises sans joueur comprises. */
export const poolStakesOf = (trades: { id: string; userId: string | null; side: BetSide; cost: number }[]): PoolStake[] =>
  trades.map(t => ({ userId: stakeKey(t), side: t.side, amount: t.cost }));

/** Mises en or des paris ouverts ou tranchés de la guilde (les annulés ne comptent pas : chacun est remboursé). */
export async function goldStakes(db: Tx, groupId: string) {
  return db.select({ id: tavernBetTrades.id, betId: tavernBets.id, userId: tavernBetTrades.userId, side: tavernBetTrades.side, amount: tavernBetTrades.cost, status: tavernBets.status, outcome: tavernBets.outcome })
    .from(tavernBetTrades).innerJoin(tavernBets, eq(tavernBets.id, tavernBetTrades.betId))
    .where(and(eq(tavernBets.groupId, groupId), eq(tavernBets.currency, "gold"), inArray(tavernBets.status, ["open", "resolved"])));
}

/**
 * Soldes en or de chaque joueur qui a touché à la caisse. `kept` : pièces d'arrondi des paris tranchés, restées dans la
 * caisse ; `mustHold` : ce que le caissier doit avoir sur lui (dépôts − retraits payés) = Σ soldes + kept.
 */
export async function goldWallets(db: Tx, groupId: string): Promise<{ wallets: Map<string, GoldWallet>; kept: number; mustHold: number }> {
  const wallets = new Map<string, GoldWallet>();
  const w = (u: string) => { let x = wallets.get(u); if (!x) wallets.set(u, x = EMPTY()); return x; };
  let mustHold = 0, kept = 0;
  const moves = await db.select().from(tavernGoldMoves).where(eq(tavernGoldMoves.groupId, groupId));
  for (const m of moves) {
    const u = m.userId ?? DELETED;
    if (m.kind === "deposit" && m.status === "done") { mustHold += m.amount; w(u).available += m.amount; w(u).deposited += m.amount; }
    if (m.kind === "withdrawal" && m.status === "paid") { mustHold -= m.amount; w(u).available -= m.amount; }
    if (m.kind === "withdrawal" && m.status === "requested") { w(u).available -= m.amount; w(u).requested += m.amount; }
  }
  const stakes = await goldStakes(db, groupId);
  const bets = new Map<string, { status: string; outcome: BetSide | null; stakes: PoolStake[] }>();
  for (const s of stakes) {
    const key = stakeKey(s), u = walletKey(key);
    const b = bets.get(s.betId) ?? { status: s.status, outcome: s.outcome, stakes: [] };
    b.stakes.push({ userId: key, side: s.side, amount: s.amount });
    bets.set(s.betId, b);
    w(u).available -= s.amount;
    if (s.status === "open") w(u).engaged += s.amount;
  }
  for (const b of bets.values()) {
    if (b.status !== "resolved" || !b.outcome) continue;
    const r = poolPayouts(b.stakes, b.outcome);
    for (const [u, g] of r.payouts) w(walletKey(u)).available += g;
    kept += r.kept;
  }
  return { wallets, kept, mustHold };
}

/** Le caissier de la guilde s'il en est encore membre ; plafonds. */
export async function cashierOf(db: Tx, groupId: string): Promise<{ cashierId: string | null; limits: GoldLimits }> {
  const [g] = await db.select({ c: groups.goldCashierUserId, s: groups.goldMaxStake, b: groups.goldMaxBalance }).from(groups).where(eq(groups.id, groupId));
  if (!g) throw notFound(N("Guilde introuvable."));
  let cashierId = g.c;
  if (cashierId) {
    const [m] = await db.select({ u: groupMembers.userId }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, cashierId)));
    if (!m) cashierId = null;
  }
  return { cashierId, limits: { maxStake: g.s, maxBalance: g.b } };
}

async function requireCashier(db: Tx, groupId: string, userId: string) {
  const c = await cashierOf(db, groupId);
  if (c.cashierId !== userId) throw forbidden(N("Réservé au caissier de la guilde."));
  return c;
}

async function roleOf(db: Tx, groupId: string, userId: string) {
  const [m] = await db.select({ role: groupMembers.role }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  return m?.role ?? null;
}

async function whoOf(db: Tx, groupId: string, ids: string[]): Promise<Map<string, Who>> {
  const reps = await representatives(db, groupId);
  const missing = ids.filter(id => !reps.has(id));
  const names = missing.length ? await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, missing)) : [];
  const out = new Map<string, Who>();
  for (const id of ids) {
    const r = reps.get(id);
    out.set(id, { userId: id, name: r?.name ?? names.find(n => n.id === id)?.name ?? "?", cls: r?.cls ?? "" });
  }
  return out;
}

const goldOnly = (amount: number) => {
  if (!Number.isInteger(amount) || amount < GOLD.copperPerGold || amount % GOLD.copperPerGold !== 0) throw badRequest(N("Le montant doit être en po entières, au moins 1 po."));
};

/* ---------- Gestes ---------- */

/** Le caissier note un dépôt (l'or est dans son sac). Au plus le solde maximal du joueur (disponible + engagé). */
export async function deposit(db: Db, groupId: string, cashierId: string, userId: string, amount: number, now = new Date()): Promise<{ id: string }> {
  if (!Number.isInteger(amount) || amount < 100 || amount % 100 !== 0) throw badRequest(N("Le montant doit être d'au moins 1 pa, sans pièces de cuivre."));
  return db.transaction(async tx => {
    const { limits } = await requireCashier(tx, groupId, cashierId);
    if (!await roleOf(tx, groupId, userId)) throw notFound(N("Ce joueur n'est pas dans la guilde."));
    await goldLock(tx, groupId, userId);
    const mine = (await goldWallets(tx, groupId)).wallets.get(userId) ?? EMPTY();
    if (mine.available + mine.engaged + amount > limits.maxBalance)
      throw conflict(N("Ce dépôt dépasserait le solde maximal de ce joueur ({max} po)."), { max: limits.maxBalance / GOLD.copperPerGold });
    const [row] = await tx.insert(tavernGoldMoves).values({ groupId, userId, kind: "deposit", amount, status: "done", byUserId: cashierId, at: now }).returning({ id: tavernGoldMoves.id });
    return { id: row!.id };
  });
}

/** Le caissier annule un dépôt noté par erreur, si le disponible du joueur le couvre encore. */
export async function cancelDeposit(db: Db, groupId: string, cashierId: string, moveId: string, now = new Date()) {
  return db.transaction(async tx => {
    await requireCashier(tx, groupId, cashierId);
    const [m0] = await tx.select().from(tavernGoldMoves).where(and(eq(tavernGoldMoves.id, moveId), eq(tavernGoldMoves.groupId, groupId), eq(tavernGoldMoves.kind, "deposit")));
    if (!m0) throw notFound(N("Dépôt introuvable."));
    if (m0.userId) await goldLock(tx, groupId, m0.userId);
    const [m] = await tx.select().from(tavernGoldMoves).where(eq(tavernGoldMoves.id, moveId)).for("update");
    if (m!.status !== "done") throw conflict(N("Ce dépôt est déjà annulé."));
    const mine = m!.userId ? (await goldWallets(tx, groupId)).wallets.get(m!.userId) ?? EMPTY() : EMPTY();
    if (m!.userId && mine.available < m!.amount) throw conflict(N("Ce joueur n'a plus assez d'or disponible pour annuler ce dépôt."));
    await tx.update(tavernGoldMoves).set({ status: "cancelled", settledAt: now, settledBy: cashierId }).where(eq(tavernGoldMoves.id, moveId));
  });
}

/** Le joueur demande à retirer de son or disponible ; la somme reste bloquée jusqu'au paiement. Une demande à la fois. */
export async function requestWithdrawal(db: Db, groupId: string, userId: string, amount: number, now = new Date()): Promise<{ id: string }> {
  goldOnly(amount);
  return db.transaction(async tx => {
    if (!await roleOf(tx, groupId, userId)) throw notFound(N("Guilde introuvable."));
    await goldLock(tx, groupId, userId);
    const [pending] = await tx.select({ id: tavernGoldMoves.id }).from(tavernGoldMoves)
      .where(and(eq(tavernGoldMoves.groupId, groupId), eq(tavernGoldMoves.userId, userId), eq(tavernGoldMoves.kind, "withdrawal"), eq(tavernGoldMoves.status, "requested")));
    if (pending) throw conflict(N("Tu as déjà une demande de retrait en cours."));
    const mine = (await goldWallets(tx, groupId)).wallets.get(userId) ?? EMPTY();
    if (mine.available < amount) throw conflict(N("Tu n'as pas assez d'or disponible."));
    const [row] = await tx.insert(tavernGoldMoves).values({ groupId, userId, kind: "withdrawal", amount, status: "requested", byUserId: userId, at: now }).returning({ id: tavernGoldMoves.id });
    return { id: row!.id };
  });
}

/** Le joueur annule sa demande tant qu'elle n'est pas payée. */
export async function cancelWithdrawal(db: Db, groupId: string, userId: string, moveId: string, now = new Date()) {
  return db.transaction(async tx => {
    await goldLock(tx, groupId, userId);
    const [m] = await tx.select().from(tavernGoldMoves)
      .where(and(eq(tavernGoldMoves.id, moveId), eq(tavernGoldMoves.groupId, groupId), eq(tavernGoldMoves.userId, userId), eq(tavernGoldMoves.kind, "withdrawal"))).for("update");
    if (!m) throw notFound(N("Demande introuvable."));
    if (m.status !== "requested") throw conflict(N("Cette demande n'est plus en attente."));
    await tx.update(tavernGoldMoves).set({ status: "cancelled", settledAt: now, settledBy: userId }).where(eq(tavernGoldMoves.id, moveId));
  });
}

/** Le caissier a envoyé l'or en jeu : la demande est payée (une seule fois). */
export async function payWithdrawal(db: Db, groupId: string, cashierId: string, moveId: string, now = new Date()) {
  return db.transaction(async tx => {
    await requireCashier(tx, groupId, cashierId);
    const [m] = await tx.select().from(tavernGoldMoves)
      .where(and(eq(tavernGoldMoves.id, moveId), eq(tavernGoldMoves.groupId, groupId), eq(tavernGoldMoves.kind, "withdrawal"))).for("update");
    if (!m) throw notFound(N("Demande introuvable."));
    if (m.status !== "requested") throw conflict(N("Cette demande n'est plus en attente."));
    await tx.update(tavernGoldMoves).set({ status: "paid", settledAt: now, settledBy: cashierId }).where(eq(tavernGoldMoves.id, moveId));
  });
}

/**
 * Le caissier rend de l'or à un joueur sans demande (relecture finale du 17/12) : un ancien membre ne peut plus en faire,
 * et le caissier doit pouvoir le rembourser. Noté comme un retrait payé.
 */
export async function payDirect(db: Db, groupId: string, cashierId: string, userId: string, amount: number, now = new Date()): Promise<{ id: string }> {
  goldOnly(amount);
  return db.transaction(async tx => {
    await requireCashier(tx, groupId, cashierId);
    await goldLock(tx, groupId, userId);
    const mine = (await goldWallets(tx, groupId)).wallets.get(userId) ?? EMPTY();
    if (mine.available < amount) throw conflict(N("Ce joueur n'a pas assez d'or disponible."));
    const [row] = await tx.insert(tavernGoldMoves).values({ groupId, userId, kind: "withdrawal", amount, status: "paid", byUserId: cashierId, at: now, settledAt: now, settledBy: cashierId })
      .returning({ id: tavernGoldMoves.id });
    return { id: row!.id };
  });
}

/** Un compte sans connexion qui a encore de l'or à la caisse ne se supprime pas (son or serait perdu pour lui). */
export async function refuseIfGold(db: Tx, groupId: string, userId: string) {
  const w = (await goldWallets(db, groupId)).wallets.get(userId);
  if (w && (w.available || w.engaged || w.requested)) throw conflict(N("Ce joueur a encore de l'or à la caisse : le caissier doit d'abord le lui rendre."));
}

/** Plafonds réglés par le caissier : de 1 à 10 000 po, en po entières. */
export async function setLimits(db: Db, groupId: string, cashierId: string, l: GoldLimits, _now = new Date()) {
  const ok = (v: number) => Number.isInteger(v) && v >= GOLD.settingMin && v <= GOLD.settingMax && v % GOLD.copperPerGold === 0;
  if (!ok(l.maxStake) || !ok(l.maxBalance)) throw badRequest(N("Les plafonds vont de 1 à 10 000 po, en po entières."));
  await db.transaction(async tx => {
    await requireCashier(tx, groupId, cashierId);
    await tx.update(groups).set({ goldMaxStake: l.maxStake, goldMaxBalance: l.maxBalance }).where(eq(groups.id, groupId));
  });
}

/* ---------- Lecture ---------- */

export interface MyGold { available: number; engaged: number; requested: { id: string; amount: number } | null; cashier: Who | null; limits: GoldLimits }

/** Mon or dans cette guilde (carte « Ton or »). */
export async function myGold(db: Tx, groupId: string, userId: string): Promise<MyGold> {
  if (!await roleOf(db, groupId, userId)) throw notFound(N("Guilde introuvable."));
  const { cashierId, limits } = await cashierOf(db, groupId);
  const mine = (await goldWallets(db, groupId)).wallets.get(userId) ?? EMPTY();
  const [req] = await db.select({ id: tavernGoldMoves.id, amount: tavernGoldMoves.amount }).from(tavernGoldMoves)
    .where(and(eq(tavernGoldMoves.groupId, groupId), eq(tavernGoldMoves.userId, userId), eq(tavernGoldMoves.kind, "withdrawal"), eq(tavernGoldMoves.status, "requested")));
  const cashier = cashierId ? (await whoOf(db, groupId, [cashierId])).get(cashierId)! : null;
  return { available: mine.available, engaged: mine.engaged, requested: req ?? null, cashier, limits };
}

export type CaisseLog =
  | { kind: "deposit" | "deposit_cancelled" | "withdrawal_paid"; at: string; moveId: string; who: Who; amount: number; canCancel: boolean }
  | { kind: "bet_resolved" | "bet_cancelled"; at: string; betId: string; question: string; outcome: BetSide | null; pot: number; winners: number; refunded: boolean };

export interface CaissePage {
  cashier: Who | null; canAct: boolean; limits: GoldLimits;
  mustHold: number; available: number; engaged: number; toPay: number; kept: number;
  requests: { id: string; who: Who; amount: number; at: string }[];
  wallets: { who: Who; available: number; engaged: number; requested: number; deposited: number; former: boolean }[];
  log: CaisseLog[];
}

/** La page Caisse : le caissier agit, les officiers et le propriétaire lisent ; personne d'autre. */
export async function caisse(db: Db, groupId: string, viewerId: string, _now = new Date()): Promise<CaissePage> {
  const role = await roleOf(db, groupId, viewerId);
  if (!role) throw notFound(N("Guilde introuvable."));
  const { cashierId, limits } = await cashierOf(db, groupId);
  const canAct = cashierId === viewerId;
  if (!canAct && role === "member") throw forbidden(N("Réservé au caissier et aux officiers."));
  const { wallets, kept, mustHold } = await goldWallets(db, groupId);
  const moves = await db.select().from(tavernGoldMoves).where(eq(tavernGoldMoves.groupId, groupId)).orderBy(desc(tavernGoldMoves.at)).limit(300);
  const finished = await db.select().from(tavernBets)
    .where(and(eq(tavernBets.groupId, groupId), eq(tavernBets.currency, "gold"), inArray(tavernBets.status, ["resolved", "cancelled"])))
    .orderBy(desc(tavernBets.resolvedAt)).limit(30);
  const stakes = finished.length ? await db.select({ id: tavernBetTrades.id, betId: tavernBetTrades.betId, userId: tavernBetTrades.userId, side: tavernBetTrades.side, cost: tavernBetTrades.cost })
    .from(tavernBetTrades).where(inArray(tavernBetTrades.betId, finished.map(b => b.id))) : [];
  const members = new Set((await db.select({ u: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, groupId))).map(m => m.u));
  const ids = [...new Set([...[...wallets.keys()].filter(k => k !== DELETED), ...moves.map(m => m.userId).filter((x): x is string => !!x), ...(cashierId ? [cashierId] : [])])];
  const who = await whoOf(db, groupId, ids);
  // Compte supprimé : userId vide, le site l'écrit « compte supprimé »
  const W = (id: string | null): Who => (id && who.get(id)) || { userId: "", name: "", cls: "" };

  const list = [...wallets.entries()]
    .map(([u, x]) => ({ who: W(u === DELETED ? null : u), ...x, former: !members.has(u) }))
    .filter(x => x.deposited > 0 || x.available !== 0 || x.engaged > 0 || x.requested > 0)
    .sort((a, b) => (b.available + b.engaged) - (a.available + a.engaged) || a.who.name.localeCompare(b.who.name));
  const sum = (k: "available" | "engaged" | "requested") => [...wallets.values()].reduce((a, x) => a + x[k], 0);

  // Annuler un dépôt : seulement le caissier, et si le disponible du joueur le couvre encore
  const log: CaisseLog[] = [];
  for (const m of moves) {
    if (m.kind === "deposit" && m.status === "done")
      log.push({ kind: "deposit", at: m.at.toISOString(), moveId: m.id, who: W(m.userId), amount: m.amount, canCancel: canAct && (m.userId ? (wallets.get(m.userId)?.available ?? 0) >= m.amount : false) });
    if (m.kind === "deposit" && m.status === "cancelled")
      log.push({ kind: "deposit_cancelled", at: (m.settledAt ?? m.at).toISOString(), moveId: m.id, who: W(m.userId), amount: m.amount, canCancel: false });
    if (m.kind === "withdrawal" && m.status === "paid")
      log.push({ kind: "withdrawal_paid", at: (m.settledAt ?? m.at).toISOString(), moveId: m.id, who: W(m.userId), amount: m.amount, canCancel: false });
  }
  for (const b of finished) {
    const st = poolStakesOf(stakes.filter(s => s.betId === b.id));
    const pot = st.reduce((a, s) => a + s.amount, 0);
    const r = b.status === "resolved" && b.outcome ? poolPayouts(st, b.outcome) : null;
    log.push({ kind: b.status === "resolved" ? "bet_resolved" : "bet_cancelled", at: (b.resolvedAt ?? b.createdAt).toISOString(), betId: b.id, question: b.question,
      outcome: b.outcome, pot, winners: r && !r.refunded ? r.payouts.size : 0, refunded: !r || r.refunded });
  }
  log.sort((a, b) => b.at.localeCompare(a.at));

  const requests = moves.filter(m => m.kind === "withdrawal" && m.status === "requested")
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map(m => ({ id: m.id, who: W(m.userId), amount: m.amount, at: m.at.toISOString() }));
  return {
    cashier: cashierId ? W(cashierId) : null, canAct, limits,
    mustHold, available: sum("available"), engaged: sum("engaged"), toPay: sum("requested"), kept,
    requests, wallets: list, log: log.slice(0, 60),
  };
}

/** Or tenu par la caisse (fenêtre de suppression de la guilde). */
export async function goldHeld(db: Tx, groupId: string) {
  return (await goldWallets(db, groupId)).mustHold;
}
