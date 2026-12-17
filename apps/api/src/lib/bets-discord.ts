import { betPrice, poolPayouts, type BetSide, type Game } from "@forever/game-data";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { discordDeletions, groups, tavernBets, tavernBetTrades, users } from "../db/schema";
import { bus } from "./events";
import { load, rowOf, type BetPool, type BetRecord, type BetStatus } from "./tavern-bets";
import { representatives } from "./tavern";
import { cashierOf } from "./tavern-gold";

/**
 * Paris de la Taverne sur Discord (17/12/2026, conception 2026-12-17-paris-discord-design.md) : la file des messages à
 * poser ou refaire dans le salon des paris, comme pour les sondages (`discord_changed_at` > `discord_synced_at`), plus la
 * fin des achats passée depuis le dernier envoi (« Achats fermés »). Le bot ne calcule rien : tout est dans la vue.
 */

type GroupRow = typeof groups.$inferSelect;
type OriginOf = (game: Game) => string;

export interface BetDiscordView {
  id: string;
  group: { id: string; name: string; lang: "fr" | "en" };
  channelId: string;
  messageId: string | null;
  /** À renvoyer dans « published » : le changement que ce message montre. */
  changedAt: string;
  question: string;
  status: Exclude<BetStatus, "proposed">;
  outcome: BetSide | null;
  price: number;
  pot: number;
  bettors: number;
  closesAt: string;
  resolvedAt: string | null;
  raid: { name: string; at: string | null } | null;
  createdBy: string | null;
  resolvedBy: string | null;
  excluded: string[];
  /** Pari en or (17/12/2026) : pot commun en cuivre (`pot` aussi), et le nom du caissier. */
  currency: "tokens" | "gold";
  pool: BetPool | null;
  cashier: string | null;
  /** Tranché : nombre de gagnants, ce qu'ils reçoivent (jetons, ou cuivre en or), et le meilleur gain (que du positif). */
  winners: { count: number; paid: number } | null;
  best: { name: string; gain: number } | null;
  url: string;
}

/** Les paris d'une guilde qui ont un salon des paris : ouverts, tranchés ou annulés (jamais les propositions). */
const POSTABLE = and(isNotNull(groups.betsChannelId), eq(groups.tavernEnabled, true), inArray(tavernBets.status, ["open", "resolved", "cancelled"]));

/** À poser ou refaire : changé depuis le dernier envoi, ou fin des achats passée depuis (« Achats fermés »). */
const due = (now: Date) => or(
  isNull(tavernBets.discordSyncedAt),
  lt(tavernBets.discordSyncedAt, sql`date_trunc('milliseconds', ${tavernBets.discordChangedAt})`),
  and(eq(tavernBets.status, "open"), lte(tavernBets.closesAt, now), lt(tavernBets.discordSyncedAt, sql`date_trunc('milliseconds', ${tavernBets.closesAt})`)),
);

/** Le changement que montre la vue : le dernier, ou la fin des achats si elle est passée après. */
const changedOf = (b: BetRecord, now: Date) =>
  b.status === "open" && b.closesAt <= now && b.closesAt > b.discordChangedAt ? b.closesAt : b.discordChangedAt;

export async function betsOutbox(db: Db, originOf: OriginOf, now = new Date()): Promise<BetDiscordView[]> {
  const rows = await db.select({ bet: tavernBets, group: groups }).from(tavernBets).innerJoin(groups, eq(groups.id, tavernBets.groupId))
    // Un pari fini qui n'a jamais été posté (salon lié après coup) ne l'est que dans les 24 h qui suivent
    .where(and(POSTABLE, due(now), or(eq(tavernBets.status, "open"), isNotNull(tavernBets.discordMessageId), gt(tavernBets.discordChangedAt, new Date(now.getTime() - 24 * 3600e3)))))
    .orderBy(asc(tavernBets.discordChangedAt)).limit(20);
  return betViews(db, rows, originOf, now);
}

export async function betDiscordView(db: Db, betId: string, originOf: OriginOf, now = new Date()): Promise<BetDiscordView | null> {
  const rows = await db.select({ bet: tavernBets, group: groups }).from(tavernBets).innerJoin(groups, eq(groups.id, tavernBets.groupId))
    .where(and(eq(tavernBets.id, betId), POSTABLE));
  return (await betViews(db, rows, originOf, now))[0] ?? null;
}

async function betViews(db: Db, rows: { bet: BetRecord; group: GroupRow }[], originOf: OriginOf, now: Date): Promise<BetDiscordView[]> {
  const out: BetDiscordView[] = [];
  for (const { bet: b, group: g } of rows) {
    const { trades, who, raidOf } = await load(db, g.id, [b]);
    const row = rowOf(b, trades, who, raidOf(b.raidId), "", now);
    const name = (id: string | null) => (id ? who.get(id)?.name ?? null : null);
    let winners: BetDiscordView["winners"] = null, best: BetDiscordView["best"] = null;
    if (b.status === "resolved" && b.outcome && b.currency === "gold") {
      const st = trades.filter(t => t.userId).map(t => ({ userId: t.userId!, side: t.side, amount: t.cost }));
      const r = poolPayouts(st, b.outcome);
      if (!r.refunded) {
        const paidBy = new Map<string, number>();
        for (const x of st) paidBy.set(x.userId, (paidBy.get(x.userId) ?? 0) + x.amount);
        winners = { count: r.payouts.size, paid: [...r.payouts.values()].reduce((a, x) => a + x, 0) };
        const top = [...r.payouts.entries()].map(([u, g]) => ({ u, gain: g - (paidBy.get(u) ?? 0) })).sort((x, y) => y.gain - x.gain)[0];
        if (top && top.gain > 0) best = { name: name(top.u) ?? "?", gain: top.gain };
      }
    } else if (b.status === "resolved" && b.outcome) {
      const per = new Map<string, { paid: number; won: number }>();
      for (const t of trades) {
        if (!t.userId) continue;
        const e = per.get(t.userId) ?? { paid: 0, won: 0 };
        e.paid += t.cost;
        if (t.side === b.outcome) e.won += t.shares;
        per.set(t.userId, e);
      }
      const won = [...per.entries()].filter(([, e]) => e.won > 0);
      winners = { count: won.length, paid: won.reduce((a, [, e]) => a + e.won, 0) };
      const top = won.map(([u, e]) => ({ u, gain: e.won - e.paid })).sort((x, y) => y.gain - x.gain)[0];
      if (top && top.gain > 0) best = { name: name(top.u) ?? "?", gain: top.gain };
    }
    out.push({
      id: b.id, group: { id: g.id, name: g.name, lang: g.lang },
      channelId: g.betsChannelId!, messageId: b.discordChannelId === g.betsChannelId ? b.discordMessageId : null,
      changedAt: changedOf(b, now).toISOString(),
      question: b.question, status: row.status as BetDiscordView["status"], outcome: b.outcome,
      price: row.price, pot: row.pot, bettors: row.bettors, closesAt: b.closesAt.toISOString(), resolvedAt: b.resolvedAt?.toISOString() ?? null,
      raid: row.raid ? { name: row.raid.name, at: row.raid.at } : null,
      createdBy: row.createdBy?.name ?? null, resolvedBy: name(b.resolvedBy), excluded: b.excluded.map(id => who.get(id)?.name ?? "?"),
      winners, best, currency: b.currency, pool: row.pool, cashier: b.currency === "gold" ? await cashierName(db, g.id) : null,
      url: `${originOf(g.game)}/groups/${g.id}/membres/taverne/paris?pari=${b.id}`,
    });
  }
  return out;
}

/** Nom du caissier (son perso représentant dans la guilde), pour le pied d'un pari en or. */
async function cashierName(db: Db, groupId: string) {
  const { cashierId } = await cashierOf(db, groupId);
  if (!cashierId) return null;
  const rep = (await representatives(db, groupId)).get(cashierId);
  if (rep) return rep.name;
  const [u] = await db.select({ name: users.displayName }).from(users).where(eq(users.id, cashierId));
  return u?.name ?? null;
}

/** Prix de OUI après chaque mouvement, pour la carte. */
export async function betHistory(db: Db, bet: BetRecord): Promise<number[]> {
  const trades = await db.select({ side: tavernBetTrades.side, shares: tavernBetTrades.shares }).from(tavernBetTrades)
    .where(eq(tavernBetTrades.betId, bet.id)).orderBy(asc(tavernBetTrades.at), asc(tavernBetTrades.id));
  const book = { yes: 0, no: 0, startPct: bet.startPct };
  const out = [betPrice(book)];
  for (const t of trades) { book[t.side] += t.shares; out.push(betPrice(book)); }
  return out;
}

/** Le bot a posé ou refait le message. */
export async function betPublished(db: Db, betId: string, m: { channelId: string; messageId: string; changedAt: Date }) {
  await db.update(tavernBets).set({ discordChannelId: m.channelId, discordMessageId: m.messageId, discordSyncedAt: m.changedAt }).where(eq(tavernBets.id, betId));
}

/**
 * Salon des paris lié, changé ou délié : les messages des paris en cours sont effacés (par le bot) et ces paris sont
 * reposés dans le nouveau salon s'il y en a un. Les messages des paris terminés restent où ils sont.
 */
export async function moveBets(db: Db, groupId: string, target: string | null = null) {
  // Le même salon relié : rien ne bouge
  const rows = await db.select({ id: tavernBets.id, channelId: tavernBets.discordChannelId, messageId: tavernBets.discordMessageId }).from(tavernBets)
    .where(and(eq(tavernBets.groupId, groupId), eq(tavernBets.status, "open"), isNotNull(tavernBets.discordMessageId),
      target ? sql`${tavernBets.discordChannelId} is distinct from ${target}` : undefined));
  if (!rows.length) return 0;
  await db.insert(discordDeletions).values(rows.map(r => ({ channelId: r.channelId!, messageId: r.messageId! })));
  await db.update(tavernBets).set({ discordChannelId: null, discordMessageId: null, discordSyncedAt: null, discordChangedAt: new Date() })
    .where(inArray(tavernBets.id, rows.map(r => r.id)));
  bus.group({ t: "tavern", g: groupId });
  return rows.length;
}

/** Guilde supprimée : les messages de ses paris sont effacés (les paris partent avec la guilde). */
export async function retireBetMessages(db: Db, groupId: string) {
  const rows = await db.select({ channelId: tavernBets.discordChannelId, messageId: tavernBets.discordMessageId }).from(tavernBets)
    .where(and(eq(tavernBets.groupId, groupId), isNotNull(tavernBets.discordMessageId)));
  if (rows.length) await db.insert(discordDeletions).values(rows.map(r => ({ channelId: r.channelId!, messageId: r.messageId! })));
}
