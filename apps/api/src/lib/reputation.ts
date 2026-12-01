/**
 * Réputation envers la guilde (Forever, 01/12/2026, spec claude/reputation.md).
 *
 * Les gains sont relevés dans `reputation_gains` (une ligne par joueur, source et référence) : à chaque lecture, par la
 * tâche des 15 minutes, et juste avant qu'une sortie passée ou une commande faite ne disparaisse. Relever deux fois ne
 * compte pas deux fois. Le plafond des sorties (2 par jour de Paris) s'applique à la lecture ; les corrections des
 * officiers s'ajoutent. Les paliers atteints sont posés dans `reputation_milestones` et ne sont jamais retirés.
 */
import {
  atTime, attendanceStatus, capOutings, chosenTitle, crossings, progressOf, REP_GAINS, REP_TIER_KEYS, tierOf, tierRank,
  type RepDetail, type RepGain, type RepSource, type RepTier, type RepTitleChoice, type RepTitledTier, type RepTitles, type SignupStatus,
} from "@forever/game-data";
import { and, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  characters, craftOrders, groupCharacters as gc, groupMembers, groups, outings, outingSignups, quests, questTakers, raidLogs, raids, raidSignups,
  reputationAdjustments, reputationGains, reputationMilestones, users,
} from "../db/schema";
import { N, tr, type Lang } from "./i18n";
import { groupGame, nameIndex } from "./log-names";

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;
type GainRow = typeof reputationGains.$inferInsert;

/** Relève les gains de la guilde (Forever seulement). Sans effet sur ce qui est déjà relevé. */
export async function harvestGains(db: Tx, groupId: string, now = new Date()) {
  if (await groupGame(db as Db, groupId) !== "forever") return;
  const rows: GainRow[] = [];

  // Quêtes : 250 au preneur remis ou reçu, 100 au donneur pour chacun
  const takers = await db.select({ id: questTakers.id, userId: questTakers.userId, paidAt: questTakers.paidAt, receivedAt: questTakers.receivedAt, title: quests.title, giver: quests.createdBy })
    .from(questTakers).innerJoin(quests, eq(quests.id, questTakers.questId))
    .where(and(eq(quests.groupId, groupId), inArray(questTakers.state, ["paid", "received"])));
  for (const t of takers) {
    rows.push({ groupId, userId: t.userId, source: "quest", ref: t.id, points: REP_GAINS.quest, label: t.title, at: t.receivedAt ?? t.paidAt ?? now });
    if (t.giver && t.giver !== t.userId) rows.push({ groupId, userId: t.giver, source: "questPaid", ref: t.id, points: REP_GAINS.questPaid, label: t.title, at: t.paidAt ?? now });
  }

  // Commandes faites : 250 à l'artisan
  const orders = await db.select({ id: craftOrders.id, takerId: craftOrders.takerId, doneAt: craftOrders.doneAt, recipe: craftOrders.recipeName }).from(craftOrders)
    .where(and(eq(craftOrders.groupId, groupId), eq(craftOrders.status, "done"), isNotNull(craftOrders.takerId)));
  for (const o of orders) rows.push({ groupId, userId: o.takerId!, source: "order", ref: o.id, points: REP_GAINS.order, label: o.recipe, at: o.doneAt ?? now });

  // Raids : 150 si présent ou en retard au bilan, avec n'importe lequel de ses persos, une fois par raid
  const logs = await db.select({ raidId: raids.id, name: raids.name, scheduledAt: raids.scheduledAt, startedAt: raidLogs.startedAt, endedAt: raidLogs.endedAt, attendees: raidLogs.attendees })
    .from(raidLogs).innerJoin(raids, eq(raids.id, raidLogs.raidId)).where(eq(raids.groupId, groupId));
  if (logs.length) {
    const chars = await db.select({ id: characters.id, name: characters.name, realm: characters.realm, userId: characters.userId }).from(characters)
      .innerJoin(gc, and(eq(gc.characterId, characters.id), eq(gc.groupId, groupId)));
    const find = nameIndex("forever", chars);
    const signups = await db.select({ raidId: raidSignups.raidId, characterId: raidSignups.characterId, status: raidSignups.status }).from(raidSignups)
      .where(inArray(raidSignups.raidId, logs.map(l => l.raidId)));
    const signupOf = new Map(signups.filter(s => s.characterId).map(s => [`${s.raidId}:${s.characterId}`, s.status as SignupStatus]));
    for (const l of logs) {
      const span = { start: Math.floor(l.startedAt.getTime() / 1000), end: Math.floor(l.endedAt.getTime() / 1000) };
      const ref = l.scheduledAt ? Math.floor(l.scheduledAt.getTime() / 1000) : null;
      const came = new Set<string>();
      for (const a of l.attendees) {
        const list = find(a.name);
        const c = list.find(x => signupOf.has(`${l.raidId}:${x.id}`)) ?? list[0];
        if (!c) continue;
        const status = attendanceStatus(a, span, ref, signupOf.get(`${l.raidId}:${c.id}`) ?? null);
        if (status === "present" || status === "late") came.add(c.userId);
      }
      for (const userId of came) rows.push({ groupId, userId, source: "raid", ref: l.raidId, points: REP_GAINS.raid, label: l.name, at: l.scheduledAt ?? l.startedAt });
    }
  }

  // Sorties passées : 50 à chaque compte qui avait une place (pas en liste d'attente)
  const outs = await db.select({ id: outings.id, title: outings.title, day: outings.day, scheduledAt: outings.scheduledAt, expiresAt: outings.expiresAt, userId: outingSignups.userId })
    .from(outingSignups).innerJoin(outings, eq(outings.id, outingSignups.outingId))
    .where(and(eq(outings.groupId, groupId), lte(outings.expiresAt, now), isNotNull(outingSignups.userId), isNull(outingSignups.waitingSince)));
  for (const o of outs) rows.push({ groupId, userId: o.userId!, source: "outing", ref: o.id, points: REP_GAINS.outing, label: o.title,
    // Sans heure (« dès que complet ») : midi du jour de la sortie (elle finit à minuit, le lendemain compterait)
    at: o.scheduledAt ?? atTime(o.day, "12:00") ?? o.expiresAt });

  // Seulement ce qui n'est pas encore relevé (l'index unique garde de deux relevés en même temps)
  const key = (r: { userId: string; source: string; ref: string }) => `${r.userId}:${r.source}:${r.ref}`;
  const have = new Set((await db.select({ userId: reputationGains.userId, source: reputationGains.source, ref: reputationGains.ref }).from(reputationGains)
    .where(eq(reputationGains.groupId, groupId))).map(key));
  const fresh = rows.filter(r => !have.has(key(r)));
  for (let i = 0; i < fresh.length; i += 500) await db.insert(reputationGains).values(fresh.slice(i, i + 500)).onConflictDoNothing();
}

export interface Standing { total: number; gains: RepGain[]; reached: RepTier }

/** Réputation des membres actuels de la guilde : total, gains (plus récents d'abord, sorties plafonnées), palier atteint. */
export async function reputationOf(db: Tx, groupId: string, now = new Date()): Promise<Map<string, Standing>> {
  await harvestGains(db, groupId, now);
  const members = await db.select({ userId: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, groupId));
  const stored = await db.select().from(reputationGains).where(eq(reputationGains.groupId, groupId));
  const adjust = await db.select().from(reputationAdjustments).where(eq(reputationAdjustments.groupId, groupId));
  const reached = await db.select({ userId: reputationMilestones.userId, tier: reputationMilestones.tier }).from(reputationMilestones).where(eq(reputationMilestones.groupId, groupId));
  const out = new Map<string, Standing>();
  for (const { userId } of members) {
    const own: RepGain[] = [
      ...stored.filter(g => g.userId === userId).map(g => ({ source: g.source, points: g.points, at: g.at, label: g.label, ref: g.ref })),
      ...adjust.filter(a => a.userId === userId).map(a => ({ source: "adjust" as const, points: a.delta, at: a.createdAt, label: a.reason, ref: a.id })),
    ];
    const gains = capOutings(own).sort((a, b) => b.at.getTime() - a.at.getTime());
    const top = reached.filter(r => r.userId === userId).map(r => r.tier).sort((a, b) => tierRank(b) - tierRank(a))[0] ?? "neutral";
    out.set(userId, { total: gains.reduce((s, g) => s + g.points, 0), gains, reached: top });
  }
  return out;
}

/**
 * Pose les paliers franchis par les membres. Au premier relevé de la guilde, ceux déjà atteints sont posés en silence
 * (datés du franchissement, pas sur l'Accueil). Rend les paliers annoncés à cette fois-ci.
 */
export async function syncMilestones(db: Tx, groupId: string, now = new Date()) {
  const [g] = await db.select({ syncedAt: groups.repSyncedAt }).from(groups).where(eq(groups.id, groupId));
  if (!g) return [];
  const rep = await reputationOf(db, groupId, now);
  const have = await db.select({ userId: reputationMilestones.userId, tier: reputationMilestones.tier }).from(reputationMilestones).where(eq(reputationMilestones.groupId, groupId));
  const fresh: (typeof reputationMilestones.$inferInsert)[] = [];
  for (const [userId, s] of rep) {
    if (tierOf(s.total) === "neutral") continue;
    for (const c of crossings(s.gains, have.filter(h => h.userId === userId).map(h => h.tier))) fresh.push({ groupId, userId, tier: c.tier, at: c.at, announced: !!g.syncedAt });
  }
  const added = fresh.length ? await db.insert(reputationMilestones).values(fresh).onConflictDoNothing().returning() : [];
  await db.update(groups).set({ repSyncedAt: now }).where(eq(groups.id, groupId));
  return added.filter(m => m.announced);
}

/** Tâche des 15 minutes : paliers de toutes les guildes Forever qui ont des membres. */
export async function syncAllMilestones(db: Tx, now = new Date()) {
  const list = await db.select({ id: groups.id }).from(groups)
    .where(and(eq(groups.game, "forever"), sql`exists (select 1 from ${groupMembers} where ${groupMembers.groupId} = ${groups.id})`));
  for (const g of list) await syncMilestones(db, g.id, now);
}

/** Vue de la fiche : barre, titre choisi, détail par source, 10 derniers gains. */
/** Titres par défaut dans la langue du lecteur ({guilde} = nom de la guilde). */
export const repDefaults = (lang: Lang): Record<RepTitledTier, string> => ({
  friendly: tr(lang, N("Ami de la guilde")), honored: tr(lang, N("Pilier de la guilde")), revered: tr(lang, N("l'Inébranlable")), exalted: tr(lang, N("Légende de {guilde}")),
});

export function detailOf(userId: string, s: Standing, choice: RepTitleChoice, custom: RepTitles, guildName: string, defaults: Record<RepTitledTier, string>): RepDetail {
  const pr = progressOf(s.total, s.reached);
  const bySource: Partial<Record<RepSource, number>> = {};
  for (const g of s.gains) bySource[g.source] = (bySource[g.source] ?? 0) + g.points;
  return {
    userId, total: s.total, ...pr,
    title: chosenTitle(choice, pr.tier, custom, guildName, defaults), choice,
    reached: REP_TIER_KEYS.filter((t): t is RepTitledTier => t !== "neutral" && tierRank(t) <= tierRank(pr.tier)),
    bySource,
    recent: s.gains.slice(0, 10).map(g => ({ source: g.source, points: g.points, at: g.at.toISOString(), label: g.label })),
  };
}

/** Nom affiché d'un joueur dans la guilde : son main (classe comprise), sinon son nom sur le site. */
export async function memberNames(db: Tx, groupId: string, userIds: string[]) {
  const out = new Map<string, { name: string; cls: string | null }>();
  if (!userIds.length) return out;
  for (const u of await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, userIds))) out.set(u.id, { name: u.name, cls: null });
  const mains = await db.select({ userId: gc.userId, name: characters.name, cls: characters.cls }).from(gc).innerJoin(characters, eq(characters.id, gc.characterId))
    .where(and(eq(gc.groupId, groupId), eq(gc.isMain, true), inArray(gc.userId, userIds)));
  for (const m of mains) out.set(m.userId, { name: m.name, cls: m.cls || null });
  return out;
}

/** Paliers posés (plus récents d'abord ; même date : le plus haut d'abord). */
export async function milestonesOf(db: Tx, groupId: string, opts: { announcedSince?: Date; before?: Date; limit: number }) {
  return db.select().from(reputationMilestones)
    .where(and(eq(reputationMilestones.groupId, groupId),
      opts.announcedSince ? and(eq(reputationMilestones.announced, true), sql`${reputationMilestones.createdAt} >= ${opts.announcedSince}`) : undefined,
      opts.before ? sql`${reputationMilestones.at} < ${opts.before}` : undefined))
    .orderBy(sql`${reputationMilestones.at} desc, array_position(array['friendly','honored','revered','exalted'], ${reputationMilestones.tier}) desc`)
    .limit(opts.limit);
}
