import { TAVERN_START, TAVERN_WEEKLY, tavernGrantTimes } from "@forever/game-data";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, groupCharacters, groupMembers, groups, tavernDuels, tavernSeasons, tavernToggles } from "../db/schema";
import { conflict, notFound } from "./http";
import { N } from "./i18n";
import { membership } from "./groups";

/**
 * Taverne (14/12/2026) : death rolls et jetons de guilde. Le site est l'autorité : rien n'est stocké du solde, tout se
 * recalcule depuis les saisons, les périodes où la Taverne était allumée (tavern_toggles), l'arrivée de chaque membre et
 * les duels comptés (tavern_duels). Ce fichier : réglage, saisons, soldes et vue de la page. L'import des duels et
 * l'export vers le bloc FRG viennent ensuite dans ce même fichier.
 */

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;

export interface Balance { balance: number; duels: number; wins: number; best: number }

/** Allumer ou couper la Taverne (officiers). Un changement ajoute une ligne à tavern_toggles ; le premier allumage ouvre la saison 1. Renvoie false si l'état était déjà celui demandé. */
export async function setTavern(db: Db, groupId: string, userId: string, enabled: boolean, now = new Date()): Promise<boolean> {
  return db.transaction(async tx => {
    const [g] = await tx.select({ on: groups.tavernEnabled }).from(groups).where(eq(groups.id, groupId)).for("update");
    if (!g) throw notFound(N("Guilde introuvable."));
    if (g.on === enabled) return false;
    await tx.insert(tavernToggles).values({ groupId, enabled, at: now, by: userId });
    await tx.update(groups).set({ tavernEnabled: enabled }).where(eq(groups.id, groupId));
    if (enabled) {
      const [any] = await tx.select({ id: tavernSeasons.id }).from(tavernSeasons).where(eq(tavernSeasons.groupId, groupId)).limit(1);
      if (!any) await tx.insert(tavernSeasons).values({ groupId, number: 1, startedAt: now, startedBy: userId });
    }
    return true;
  });
}

/** Ferme la saison ouverte et en ouvre une autre : tout le monde repart à 1 000 jetons. Refusé quand la Taverne est coupée. */
export async function newSeason(db: Db, groupId: string, userId: string, now = new Date()): Promise<{ number: number }> {
  return db.transaction(async tx => {
    const [g] = await tx.select({ on: groups.tavernEnabled }).from(groups).where(eq(groups.id, groupId)).for("update");
    if (!g) throw notFound(N("Guilde introuvable."));
    if (!g.on) throw conflict(N("La Taverne est coupée : allumez-la avant de lancer une nouvelle saison."));
    const [last] = await tx.select({ number: tavernSeasons.number }).from(tavernSeasons).where(eq(tavernSeasons.groupId, groupId)).orderBy(desc(tavernSeasons.number)).limit(1);
    await tx.update(tavernSeasons).set({ endedAt: now }).where(and(eq(tavernSeasons.groupId, groupId), isOpen()));
    const number = (last?.number ?? 0) + 1;
    await tx.insert(tavernSeasons).values({ groupId, number, startedAt: now, startedBy: userId });
    return { number };
  });
}
const isOpen = () => isNull(tavernSeasons.endedAt);

async function seasonsOf(db: Tx, groupId: string) {
  return db.select().from(tavernSeasons).where(eq(tavernSeasons.groupId, groupId)).orderBy(asc(tavernSeasons.number));
}

/** La Taverne est-elle allumée à l'instant `t` ? Le dernier changement à `t` ou avant fait foi ; aucun changement : coupée. */
function enabledAt(toggles: { at: Date; enabled: boolean }[], t: Date): boolean {
  let on = false;
  for (const x of toggles) { if (x.at > t) break; on = x.enabled; }
  return on;
}

/**
 * Soldes des membres d'une saison (la dernière par défaut) : 1 000 + 1 000 par versement tombé pendant une période
 * allumée, entre l'arrivée du membre (ou le début de la saison) et `now` (ou la fin de la saison), plus les mises
 * gagnées moins les mises perdues des duels comptés. Seuls les membres actuels y figurent. `best` : la plus grosse mise gagnée.
 */
export async function balances(db: Tx, groupId: string, now: Date, seasonNumber?: number): Promise<Map<string, Balance>> {
  const out = new Map<string, Balance>();
  const seasons = await seasonsOf(db, groupId);
  const season = seasonNumber === undefined ? seasons.at(-1) : seasons.find(s => s.number === seasonNumber);
  if (!season) return out;
  const [members, toggles, duels] = await Promise.all([
    db.select({ userId: groupMembers.userId, joinedAt: groupMembers.joinedAt }).from(groupMembers).where(eq(groupMembers.groupId, groupId)),
    db.select({ at: tavernToggles.at, enabled: tavernToggles.enabled }).from(tavernToggles).where(eq(tavernToggles.groupId, groupId)).orderBy(asc(tavernToggles.at)),
    db.select({ w: tavernDuels.winnerUserId, l: tavernDuels.loserUserId, stake: tavernDuels.stake }).from(tavernDuels)
      .where(and(eq(tavernDuels.seasonId, season.id), eq(tavernDuels.status, "counted"))),
  ]);
  const to = season.endedAt && season.endedAt < now ? season.endedAt : now;
  for (const m of members) {
    const from = m.joinedAt > season.startedAt ? m.joinedAt : season.startedAt;
    const grants = tavernGrantTimes(from, to).filter(t => enabledAt(toggles, t)).length;
    out.set(m.userId, { balance: TAVERN_START + TAVERN_WEEKLY * grants, duels: 0, wins: 0, best: 0 });
  }
  for (const d of duels) {
    const w = d.w ? out.get(d.w) : undefined, l = d.l ? out.get(d.l) : undefined;
    if (w) { w.balance += d.stake; w.duels++; w.wins++; w.best = Math.max(w.best, d.stake); }
    if (l) { l.balance -= d.stake; l.duels++; }
  }
  return out;
}

interface Who { name: string; cls: string }
const UNKNOWN: Who = { name: "?", cls: "" };

/** Le perso qui représente chaque joueur dans la guilde : son main, sinon le premier rangé ; les joueurs sans perso rangé n'y sont pas. */
async function representatives(db: Tx, groupId: string): Promise<Map<string, Who>> {
  const rows = await db.select({ userId: groupCharacters.userId, main: groupCharacters.isMain, name: characters.name, cls: characters.cls })
    .from(groupCharacters).innerJoin(characters, eq(characters.id, groupCharacters.characterId))
    .where(eq(groupCharacters.groupId, groupId)).orderBy(asc(groupCharacters.createdAt), asc(characters.name));
  const out = new Map<string, Who & { main: boolean }>();
  for (const r of rows) {
    const cur = out.get(r.userId);
    if (!cur || (r.main && !cur.main)) out.set(r.userId, { name: r.name, cls: r.cls, main: r.main });
  }
  return out;
}

/** La vue de la page Taverne : réglage, saisons, ma place, classement (10 premiers + moi), records, derniers duels. */
export async function tavernPage(db: Db, groupId: string, userId: string, now: Date, seasonNumber?: number) {
  const role = await membership(db, groupId, userId);
  const canManage = role !== "member";
  const [g] = await db.select({ on: groups.tavernEnabled }).from(groups).where(eq(groups.id, groupId));
  const seasons = await seasonsOf(db, groupId);
  const list = seasons.map(s => ({ number: s.number, startedAt: s.startedAt.toISOString(), endedAt: s.endedAt?.toISOString() ?? null }));
  const empty = {
    enabled: false, seasons: list, season: seasons.at(-1)?.number ?? null, me: { balance: 0, rank: null as number | null },
    ranking: [] as RankRow[], stats: noStats(), recent: [] as RecentRow[], canManage,
  };
  if (!g?.on) return empty;
  const season = seasonNumber === undefined ? seasons.at(-1) : seasons.find(s => s.number === seasonNumber);
  if (!season) throw notFound(N("Saison introuvable."));

  const bal = await balances(db, groupId, now, season.number);
  const reps = await representatives(db, groupId);
  const duels = await db.select().from(tavernDuels)
    .where(and(eq(tavernDuels.seasonId, season.id), eq(tavernDuels.status, "counted"))).orderBy(asc(tavernDuels.endedAt), asc(tavernDuels.createdAt));

  const rows = [...bal].filter(([id, b]) => b.duels > 0 && reps.has(id))
    .map(([id, b]) => ({ userId: id, name: reps.get(id)!.name, cls: reps.get(id)!.cls, wins: b.wins, best: b.best, balance: b.balance }))
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  const ranked: RankRow[] = rows.map((r, i) => ({ rank: i + 1, ...r }));
  const mine = ranked.find(r => r.userId === userId);
  const ranking = ranked.slice(0, 10);
  if (mine && mine.rank > 10) ranking.push(mine);

  // Noms des duels : le perso qui a joué, à défaut le perso qui représente le joueur
  const ids = [...new Set(duels.flatMap(d => [d.winnerCharacterId, d.loserCharacterId]).filter((x): x is string => !!x))];
  const chars = ids.length ? await db.select({ id: characters.id, name: characters.name, cls: characters.cls }).from(characters).where(inArray(characters.id, ids)) : [];
  const byChar = new Map(chars.map(c => [c.id, c]));
  const who = (charId: string | null, uid: string | null): Who => (charId && byChar.get(charId)) || (uid && reps.get(uid)) || UNKNOWN;

  return {
    enabled: true, seasons: list, season: season.number,
    me: { balance: bal.get(userId)?.balance ?? 0, rank: mine?.rank ?? null },
    ranking, stats: statsOf(duels, who),
    recent: duels.slice(-10).reverse().map(d => {
      const w = who(d.winnerCharacterId, d.winnerUserId), l = who(d.loserCharacterId, d.loserUserId);
      return { winner: w.name, winnerCls: w.cls, loser: l.name, loserCls: l.cls, stake: d.stake, rolls: d.rolls, at: d.endedAt.toISOString() };
    }),
    canManage,
  };
}

export interface RankRow { rank: number; userId: string; name: string; cls: string; wins: number; best: number; balance: number }
export interface RecentRow { winner: string; winnerCls: string; loser: string; loserCls: string; stake: number; rolls: number[] | null; at: string }
export interface TavernStats {
  biggest: { stake: number; winner: string; winnerCls: string } | null;
  fastest: { rolls: number; winner: string; winnerCls: string } | null;
  streak: { n: number; name: string; cls: string } | null;
  duels: number; staked: number;
}
const noStats = (): TavernStats => ({ biggest: null, fastest: null, streak: null, duels: 0, staked: 0 });

/** Records de la saison. `duels` est dans l'ordre de fin ; la série d'un joueur ne compte que ses propres duels (une défaite la coupe). */
function statsOf(duels: (typeof tavernDuels.$inferSelect)[], who: (c: string | null, u: string | null) => Who): TavernStats {
  if (!duels.length) return noStats();
  let biggest = duels[0]!, fastest = duels[0]!;
  for (const d of duels) {
    if (d.stake > biggest.stake) biggest = d;
    if (d.rollCount < fastest.rollCount) fastest = d;
  }
  const run = new Map<string, number>();
  let best: { n: number; d: (typeof duels)[number] } | null = null;
  for (const d of duels) {
    if (d.loserUserId) run.set(d.loserUserId, 0);
    if (d.winnerUserId) {
      const n = (run.get(d.winnerUserId) ?? 0) + 1;
      run.set(d.winnerUserId, n);
      if (!best || n > best.n) best = { n, d };
    }
  }
  const bw = who(biggest.winnerCharacterId, biggest.winnerUserId), fw = who(fastest.winnerCharacterId, fastest.winnerUserId);
  const sw = best ? who(best.d.winnerCharacterId, best.d.winnerUserId) : UNKNOWN;
  return {
    biggest: { stake: biggest.stake, winner: bw.name, winnerCls: bw.cls },
    fastest: { rolls: fastest.rollCount, winner: fw.name, winnerCls: fw.cls },
    streak: best ? { n: best.n, name: sw.name, cls: sw.cls } : null,
    duels: duels.length, staked: duels.reduce((s, d) => s + d.stake, 0),
  };
}
