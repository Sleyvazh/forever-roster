import {
  checkDuelRolls, gameName, nextTavernGrant, sameCharacter, TAVERN_ACK_DAYS, TAVERN_MAX_START, TAVERN_START, TAVERN_WEEKLY, tavernGrantTimes,
  type DuelReport, type TavernExport,
} from "@forever/game-data";
import { and, asc, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, groupCharacters, groupMembers, groups, tavernBets, tavernBetTrades, tavernDuels, tavernSeasons, tavernToggles } from "../db/schema";
import { conflict, notFound } from "./http";
import { N } from "./i18n";
import { membership } from "./groups";

/**
 * Taverne (14/12/2026) : death rolls et jetons de guilde. Le site est l'autorité : rien n'est stocké du solde, tout se
 * recalcule depuis les saisons, les périodes où la Taverne était allumée (tavern_toggles), l'arrivée de chaque membre et
 * les duels comptés (tavern_duels). Ce fichier : réglage, saisons, soldes et vue de la page. L'import des duels et
 * l'export vers le bloc FRG viennent ensuite dans ce même fichier.
 */

export type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;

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
    if (!g.on) throw conflict(N("La Taverne est coupée : allume-la avant de lancer une nouvelle saison."));
    const [last] = await tx.select({ number: tavernSeasons.number }).from(tavernSeasons).where(eq(tavernSeasons.groupId, groupId)).orderBy(desc(tavernSeasons.number)).limit(1);
    await tx.update(tavernSeasons).set({ endedAt: now }).where(and(eq(tavernSeasons.groupId, groupId), isOpen()));
    // Paris pas encore tranchés : annulés (remboursés), la nouvelle saison repart de zéro
    await tx.update(tavernBets).set({ status: "cancelled", resolvedBy: userId, resolvedAt: now, discordChangedAt: now })
      .where(and(eq(tavernBets.groupId, groupId), inArray(tavernBets.status, ["proposed", "open"])));
    const number = (last?.number ?? 0) + 1;
    await tx.insert(tavernSeasons).values({ groupId, number, startedAt: now, startedBy: userId });
    return { number };
  });
}
const isOpen = () => isNull(tavernSeasons.endedAt);

export async function seasonsOf(db: Tx, groupId: string) {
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
  // L'une après l'autre : balances() tourne aussi dans une transaction (achat d'un pari), où un seul client sert toutes les requêtes
  const members = await db.select({ userId: groupMembers.userId, joinedAt: groupMembers.joinedAt }).from(groupMembers).where(eq(groupMembers.groupId, groupId));
  const toggles = await db.select({ at: tavernToggles.at, enabled: tavernToggles.enabled }).from(tavernToggles).where(eq(tavernToggles.groupId, groupId)).orderBy(asc(tavernToggles.at));
  const duels = await db.select({ w: tavernDuels.winnerUserId, l: tavernDuels.loserUserId, stake: tavernDuels.stake }).from(tavernDuels)
    .where(and(eq(tavernDuels.seasonId, season.id), eq(tavernDuels.status, "counted")));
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
  // Paris de la saison (16/12/2026) : ce qui a été payé ou reçu, plus les parts gagnantes des paris tranchés ; un pari annulé ne compte pas
  const trades = await db.select({ u: tavernBetTrades.userId, side: tavernBetTrades.side, shares: tavernBetTrades.shares, cost: tavernBetTrades.cost, status: tavernBets.status, outcome: tavernBets.outcome })
    .from(tavernBetTrades).innerJoin(tavernBets, eq(tavernBets.id, tavernBetTrades.betId))
    // Paris en jetons seulement : un pari en or ne touche jamais aux jetons (17/12/2026)
    .where(and(eq(tavernBets.seasonId, season.id), eq(tavernBets.currency, "tokens"), inArray(tavernBets.status, ["open", "resolved"])));
  for (const t of trades) {
    const b = t.u ? out.get(t.u) : undefined;
    if (!b) continue;
    b.balance -= t.cost;
    if (t.status === "resolved" && t.outcome === t.side) b.balance += t.shares;
  }
  return out;
}

interface Who { name: string; cls: string }
const UNKNOWN: Who = { name: "?", cls: "" };

/** Le perso qui représente chaque joueur dans la guilde : son main, sinon le premier rangé ; les joueurs sans perso rangé n'y sont pas. */
export async function representatives(db: Tx, groupId: string): Promise<Map<string, Who>> {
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

// ---------------------------------------------------------------------------------------------------------------
// Duels confirmés par le perdant (lignes DL des blocs FRC)
// ---------------------------------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Un duel peut finir au plus 5 minutes « dans le futur » (horloges des joueurs). */
const DUEL_AHEAD_MS = 5 * 60_000;
const MAX_DUEL_ROLLS = 200;
/** Mise la plus haute acceptée (le lecteur de FRC applique la même borne ; la colonne est un entier 32 bits). */
const MAX_DUEL_STAKE = 1_000_000_000;
const SAFE_DUEL_ID = /^[A-Za-z0-9_-]{1,40}$/;
type GuildChar = { id: string; name: string; guid: string | null; userId: string };

export interface DuelsResult {
  /** Identifiants des duels comptés par cet envoi. */
  counted: string[];
  /** Duels refusés (écrits avec leur raison) ; `name` : prénom du perdant, pour le message du bloc. */
  refused: { duelId: string; name: string; why: string }[];
  /** Duels laissés de côté sans rien écrire (envoyeur sans droit, groupe inconnu). */
  ignored: string[];
}

/**
 * Perso rangé dans la guilde qui porte ce prénom : le prénom de la ligne vient du jeu, le GUID est déclaré dans le message
 * et se falsifie, donc un GUID connu ne vaut que pour le perso qui porte ce prénom. Deux joueurs sous le même prénom : refus.
 */
function resolveChar(chars: GuildChar[], name: string, guid: string | null): { char: GuildChar } | { why: string } {
  const byName = chars.filter(c => sameCharacter(name, c.name));
  if (new Set(byName.map(c => c.userId)).size > 1) return { why: N("prénom en double") };
  if (guid) {
    const hits = chars.filter(c => c.guid === guid);
    if (hits.length) {
      if (hits.some(c => !sameCharacter(name, c.name))) return { why: N("GUID d'un autre perso") };
      return { char: hits[0]! };
    }
  }
  const target = byName[0];
  if (!target) return { why: N("perso introuvable") };
  if (guid && target.guid && target.guid !== guid) return { why: N("GUID différent sur la fiche") };
  return { char: target };
}

/**
 * Duels confirmés par leur perdant (lignes DL, spec Taverne), envoyés par le perdant lui-même (« soi ») ou relayés par un
 * officier de la guilde. Contrôles dans l'ordre : déjà compté (rien) ; envoyeur (soi, relais, sinon ignoré sans rien
 * écrire) ; Taverne allumée quand le duel a fini (coupée depuis : il compte encore) ; perdant et gagnant rangés dans la
 * guilde, deux joueurs différents ; mise, départ et jets ; fin dans la saison en cours. Un refus est écrit avec sa raison,
 * pour l'accusé. Une ligne refusée ne bloque jamais une confirmation qui passe tous les contrôles ensuite (un membre
 * pourrait sinon écrire un refus sous l'identifiant du duel d'un autre) : elle devient la sienne, comptée ; un refus ne
 * déplace aucun jeton, rien n'est compté deux fois. `users.game_relay` n'est pas regardé : jouer en jetons vaut accord.
 */
export async function applyDuels(db: Db, uploader: { id: string }, duels: DuelReport[], now: Date): Promise<DuelsResult> {
  const res: DuelsResult = { counted: [], refused: [], ignored: [] };
  type Ctx = { toggles: { at: Date; enabled: boolean }[]; season: { id: string; startedAt: Date } | null; seasonList: { id: string; startedAt: Date; endedAt: Date | null }[]; chars: GuildChar[]; members: Set<string>; officer: boolean };
  const groupsSeen = new Map<string, Ctx | null>();
  const mine = await db.select({ name: characters.name, guid: characters.guid }).from(characters).where(eq(characters.userId, uploader.id));

  const context = async (groupId: string): Promise<Ctx | null> => {
    if (groupsSeen.has(groupId)) return groupsSeen.get(groupId)!;
    let ctx: Ctx | null = null;
    if (UUID.test(groupId)) {
      const [g] = await db.select({ id: groups.id }).from(groups).where(eq(groups.id, groupId));
      if (g) {
        const seasonList = await seasonsOf(db, groupId);
        const toggles = await db.select({ at: tavernToggles.at, enabled: tavernToggles.enabled }).from(tavernToggles).where(eq(tavernToggles.groupId, groupId)).orderBy(asc(tavernToggles.at));
        const chars = await db.select({ id: characters.id, name: characters.name, guid: characters.guid, userId: characters.userId })
          .from(groupCharacters).innerJoin(characters, eq(characters.id, groupCharacters.characterId)).where(eq(groupCharacters.groupId, groupId));
        const members = await db.select({ userId: groupMembers.userId, role: groupMembers.role }).from(groupMembers).where(eq(groupMembers.groupId, groupId));
        const role = members.find(m => m.userId === uploader.id)?.role;
        ctx = { toggles, season: seasonList.at(-1) ?? null, seasonList, chars, members: new Set(members.map(m => m.userId)), officer: !!role && role !== "member" };
      }
    }
    groupsSeen.set(groupId, ctx);
    return ctx;
  };

  for (const d of duels) {
    const ctx = await context(d.groupId);
    if (!ctx) { res.ignored.push(d.duelId); continue; }
    // 1. Déjà compté : rien (une confirmation reçue deux fois compte une fois). Déjà refusé : les contrôles décident
    const [known] = await db.select({ status: tavernDuels.status }).from(tavernDuels).where(and(eq(tavernDuels.groupId, d.groupId), eq(tavernDuels.duelId, d.duelId)));
    if (known?.status === "counted") continue;
    // Garde défensive (le lecteur de FRC écarte déjà ces lignes) : un champ hors limites ferait échouer l'insertion et bloquerait les duels suivants
    const sane = SAFE_DUEL_ID.test(d.duelId) && Number.isInteger(d.stake) && d.stake <= MAX_DUEL_STAKE && Number.isInteger(d.start) && d.start <= 2_000_000_000
      && Number.isInteger(d.rollCount) && d.rollCount <= MAX_DUEL_ROLLS && (!d.rolls || (d.rolls.length <= MAX_DUEL_ROLLS && d.rolls.every(n => Number.isInteger(n) && n <= TAVERN_MAX_START)));
    if (!sane) { res.ignored.push(d.duelId); continue; }
    // 2. Perdant et gagnant dans la guilde, puis envoyeur : « soi » si le perdant est un perso de l'envoyeur, sinon relais par un
    // officier, sinon ignoré sans rien écrire. Jamais de refus écrit pour un perdant qui est un autre joueur que l'envoyeur, hors
    // relais d'un officier : l'accusé (TC) montrerait le duel « refusé » aux deux joueurs jusqu'à la confirmation du vrai perdant.
    const loser = resolveChar(ctx.chars, d.loser, d.loserGuid), winner = resolveChar(ctx.chars, d.winner, d.winnerGuid);
    const lc = "char" in loser && ctx.members.has(loser.char.userId) ? loser.char : null, wc = "char" in winner && ctx.members.has(winner.char.userId) ? winner.char : null;
    const isMember = ctx.members.has(uploader.id);
    const own = isMember && mine.some(c => sameCharacter(d.loser, c.name) && (!d.loserGuid || !c.guid || c.guid === d.loserGuid));
    // Perdant résolu : à l'envoyeur (soi) ou à un autre (relais). Non résolu : soi si l'envoyeur a un perso de ce prénom (refus écrit, ex. perso hors guilde, prénom en double).
    const self = lc ? lc.userId === uploader.id : own;
    if (!self && !ctx.officer) { res.ignored.push(d.duelId); continue; }
    // Relais d'un officier qui est lui-même le gagnant : un gagnant seul ne peut rien faire compter. Ignoré sans rien écrire
    // (une ligne de refus montrerait le duel « refusé » jusqu'à la confirmation du vrai perdant arrivant par ailleurs).
    if (!self && wc && wc.userId === uploader.id) { res.ignored.push(d.duelId); continue; }
    const endedMs = d.endedAt * 1000;
    const season = ctx.seasonList.find(s => endedMs >= s.startedAt.getTime() && (!s.endedAt || endedMs < s.endedAt.getTime())) ?? null;

    const why = ((): string | null => {
      // 3. Taverne allumée quand le duel a fini (coupée depuis : le duel appartient à la saison, il compte)
      if (!enabledAt(ctx.toggles, new Date(endedMs))) return N("taverne coupée");
      // 4. Perdant et gagnant : persos rangés dans la guilde, deux joueurs différents
      if ("why" in loser) return loser.why;
      if ("why" in winner) return winner.why;
      if (!lc || !wc) return N("pas membre");
      if (lc.userId === wc.userId) return N("même joueur");
      // 5. Mise, départ, jets
      if (!(d.stake >= 1) || d.start < 2 || d.start > TAVERN_MAX_START || !(d.rollCount >= 1)) return N("jets");
      if (d.rolls && (!checkDuelRolls(d.start, d.rolls, d.challenger))) return N("jets");
      // 6. Fini dans la saison en cours, pas plus de 5 minutes dans le futur
      if (endedMs > now.getTime() + DUEL_AHEAD_MS || !ctx.season || !season || season.id !== ctx.season.id) return N("hors saison");
      return null;
    })();

    // Déjà refusé et encore refusé : la ligne et sa raison restent
    if (known && why) continue;
    const fields = {
      seasonId: season?.id ?? null, status: why ? "refused" as const : "counted" as const, reason: why,
      winnerUserId: wc?.userId ?? null, loserUserId: lc?.userId ?? null, winnerCharacterId: wc?.id ?? null, loserCharacterId: lc?.id ?? null,
      stake: d.stake, start: d.start, rolls: d.rolls, rollCount: d.rolls ? d.rolls.length : d.rollCount, endedAt: new Date(endedMs),
      relayedBy: self ? null : uploader.id, createdAt: now,
    };
    let [row] = known ? [] : await db.insert(tavernDuels).values({ groupId: d.groupId, duelId: d.duelId, ...fields })
      .onConflictDoNothing().returning({ id: tavernDuels.id });
    // Ligne déjà là (lue plus haut, ou écrite entre-temps par un autre envoi) : une confirmation valable remplace un refus,
    // en une seule requête (deux envois valables en même temps : le second ne trouve plus de ligne refusée) ; une ligne
    // comptée n'est jamais réécrite. createdAt devient cet envoi : l'accusé (TC, 14 jours) le liste comme compté.
    if (!row && !why) {
      [row] = await db.update(tavernDuels).set(fields)
        .where(and(eq(tavernDuels.groupId, d.groupId), eq(tavernDuels.duelId, d.duelId), eq(tavernDuels.status, "refused")))
        .returning({ id: tavernDuels.id });
    }
    if (!row) continue; // un autre envoi l'a écrit (ou compté) entre-temps
    if (why) res.refused.push({ duelId: d.duelId, name: gameName(d.loser), why });
    else res.counted.push(d.duelId);
  }
  return res;
}

// ---------------------------------------------------------------------------------------------------------------
// Export vers le bloc FRG : TB (soldes) et TC (accusé)
// ---------------------------------------------------------------------------------------------------------------

/** Place de la ligne TC (octets) : au-delà, les duels les plus anciens sont retirés et `ackSince` avance. */
const MAX_TC_BYTES = 3000;
const safeId = (id: string) => id.replace(/[;|,\s]/g, "");
const byteLength = (s: string) => new TextEncoder().encode(s).length;

/**
 * Soldes et accusé de la guilde pour les lignes TB / TC, les mêmes pour tous les membres. Joueurs : les membres qui ont au
 * moins un perso rangé, avec les prénoms de ces persos (le main d'abord) ; `dup` quand l'un de ces prénoms est aussi celui
 * d'un autre joueur. Accusé : les duels comptés ou refusés enregistrés par le site depuis 14 jours (heure d'enregistrement),
 * à l'heure ronde, le plus récent d'abord ; si TC dépasse 3 000 octets, les plus anciens sont retirés et `ackSince` devient l'heure du plus
 * ancien gardé (tous les duels enregistrés depuis `ackSince` sont listés). Null quand la Taverne est coupée.
 */
export async function tavernExport(db: Db, groupId: string, now: Date): Promise<TavernExport | null> {
  const [g] = await db.select({ on: groups.tavernEnabled }).from(groups).where(eq(groups.id, groupId));
  if (!g?.on) return null;
  const season = (await seasonsOf(db, groupId)).at(-1);
  if (!season) return null;

  const rows = await db.select({ userId: groupCharacters.userId, main: groupCharacters.isMain, name: characters.name })
    .from(groupCharacters).innerJoin(characters, eq(characters.id, groupCharacters.characterId))
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, groupCharacters.groupId), eq(groupMembers.userId, groupCharacters.userId)))
    .where(eq(groupCharacters.groupId, groupId)).orderBy(desc(groupCharacters.isMain), asc(groupCharacters.createdAt), asc(characters.name));
  const names = new Map<string, string[]>();
  for (const r of rows) names.set(r.userId, [...(names.get(r.userId) ?? []), gameName(r.name)]);
  const key = (n: string) => n.normalize("NFC").toLocaleLowerCase("fr");
  const owners = new Map<string, Set<string>>();
  for (const [u, ns] of names) for (const n of ns) owners.set(key(n), (owners.get(key(n)) ?? new Set()).add(u));
  const bal = await balances(db, groupId, now);
  const players = [...names].map(([u, ns]) => {
    const b = bal.get(u);
    return { names: ns, balance: b?.balance ?? TAVERN_START, duels: b?.duels ?? 0, ...(ns.some(n => owners.get(key(n))!.size > 1) && { dup: true }) };
  }).sort((a, b) => b.duels - a.duels || b.balance - a.balance || a.names[0]!.localeCompare(b.names[0]!));

  // À l'heure ronde : à la seconde près, deux exports des mêmes données n'avaient jamais la même empreinte (Sh.Print), et tout
  // le raid retéléchargeait la guilde
  const from = new Date(Math.ceil((now.getTime() - TAVERN_ACK_DAYS * 86400e3) / 3600e3) * 3600e3);
  const recent = await db.select({ id: tavernDuels.duelId, status: tavernDuels.status, at: tavernDuels.createdAt }).from(tavernDuels)
    .where(and(eq(tavernDuels.groupId, groupId), gte(tavernDuels.createdAt, from))).orderBy(desc(tavernDuels.createdAt), desc(tavernDuels.duelId));
  const entries = recent.map(r => ({ ...r, id: safeId(r.id) })).filter(r => r.id);
  // Longueur de « TC;<comptés>;<refusés>;<depuis> » : ids séparés par des virgules, depuis sur 10 chiffres
  let used = byteLength("TC;;;") + 10, nCounted = 0, nRefused = 0, kept = entries.length;
  for (const [i, e] of entries.entries()) {
    const cost = byteLength(e.id) + ((e.status === "counted" ? nCounted : nRefused) ? 1 : 0);
    if (used + cost > MAX_TC_BYTES) { kept = i; break; }
    used += cost;
    if (e.status === "counted") nCounted++; else nRefused++;
  }
  // Pas de coupe au milieu d'un groupe de duels enregistrés au même instant : ils sont tous gardés ou tous retirés
  while (kept > 0 && kept < entries.length && entries[kept - 1]!.at.getTime() === entries[kept]!.at.getTime()) kept--;
  const keptEntries = entries.slice(0, kept);
  const ackSince = kept < entries.length ? Math.ceil((keptEntries.at(-1)?.at.getTime() ?? now.getTime()) / 1000) : Math.floor(from.getTime() / 1000);
  return {
    season: season.number, seasonStart: Math.floor(season.startedAt.getTime() / 1000), nextGrant: Math.floor(nextTavernGrant(now).getTime() / 1000),
    players, counted: keptEntries.filter(e => e.status === "counted").map(e => e.id), refused: keptEntries.filter(e => e.status === "refused").map(e => e.id), ackSince,
  };
}
