import { ATTENDED, compOfGroup, gameName, GEAR_SLOTS, gearStats, LOOT_HELD, LOOT_METHODS, LOOT_RESPONSES, lootHeld, lootSkipReason, type AttendanceStatus, type Game, type SignupStatus } from "@forever/game-data";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/client";
import { characters, gameItems, groupCharacters as gc, groupMembers, groups, lootCorrections, manualLoot, raidLogs, raids, raidSignups, users, type Gear, type RaidLogAttendee, type RaidSlot } from "../db/schema";
import { filterCall } from "../lib/consumables";
import { audit } from "../lib/audit";
import { bus } from "../lib/events";
import { membership } from "../lib/groups";
import { learnLoot } from "../lib/loot";
import { groupLootCounts, isExcluded, raidExclusions } from "../lib/loot-count";
import { bookStatus, isOf, itemNames, raidBooks, receiverIn, type RaidBook } from "../lib/raid-books";
import { sheetAbsences } from "./absences";
import { badRequest, forbidden, notFound, parse } from "../lib/http";
import { charKey, groupGame, logKey, nameIndex } from "../lib/log-names";
import { currentUser, requireAuth } from "../lib/session";
import { reqLang } from "../lib/i18n";

/** Présence comptée sur les derniers raids relevés du groupe. */
const RECENT_RAIDS = 8;

/** Nom d'un perso dans un bilan (nom complet en jeu). */
const FULL_NAME_MAX = 64;
const logName = z.string().trim().min(1).max(FULL_NAME_MAX);

export const logInput = z.object({
  raidId: z.uuid(),
  start: z.int().min(0), end: z.int().min(0),
  recorder: z.string().trim().max(FULL_NAME_MAX),
  attendees: z.array(z.object({ name: logName, first: z.int().min(0), last: z.int().min(0), samples: z.int().min(0).max(100000) })).max(80),
  loot: z.array(z.object({
    itemId: z.int().min(1), name: logName, at: z.int().min(0), boss: z.string().trim().max(60),
    method: z.enum(LOOT_METHODS).optional(), response: z.enum(LOOT_RESPONSES).optional(), detail: z.string().trim().max(60).optional(),
    state: z.enum(LOOT_HELD).optional(), want: logName.optional(), from: logName.optional(),
  })).max(200),
  /** Journal de raid (addon 1.12.0) : boss vaincus pendant le relevé. Absent d'un ancien bilan : liste vide. */
  kills: z.array(z.object({ boss: z.string().trim().min(1).max(60), at: z.int().min(0), tries: z.int().min(0).max(999) })).max(60).optional(),
  /** Bilan v2 : instance réelle (sinon, le nom du raid sert pour le catalogue de butin). */
  instance: z.string().trim().max(60).optional(),
  /** Lot K1 : relevé par le chef de raid (addon 1.3). */
  lead: z.boolean().optional(),
  /**
   * Lot G : appel aux consommables lancé en raid (quantités par joueur, null : pas de réponse). Gardé seulement si le suivi
   * est allumé dans la guilde, et réduit aux joueurs qui l'acceptent (lib/consumables.ts), même venant d'un ancien addon.
   */
  consumableCall: z.object({
    at: z.int().min(0), by: z.string().trim().max(40),
    counts: z.array(z.object({ name: z.string().trim().min(1).max(40), items: z.record(z.string().regex(/^\d{1,7}$/), z.int().min(0).max(9999)).nullable() })).max(80),
  }).optional(),
});

export type RaidLogInput = z.infer<typeof logInput>;

type GroupChar = { id: string; name: string; realm: string; cls: string; userId: string; owner: string; gear: Gear };

/** Persos joués dans la guilde, par nom en jeu : le prénom (le relevé de l'addon ne connaît que lui ; lib/log-names.ts). */
async function groupCharacters(db: Db, groupId: string) {
  const game = await groupGame(db, groupId);
  const rows: GroupChar[] = await db.select({ id: characters.id, name: characters.name, realm: characters.realm, cls: characters.cls, userId: characters.userId, owner: users.displayName, gear: characters.gear })
    .from(characters).innerJoin(gc, and(eq(gc.characterId, characters.id), eq(gc.groupId, groupId)))
    .innerJoin(users, eq(users.id, characters.userId));
  return { rows, find: nameIndex(game, rows), game };
}

type LogRaid = { id: string; groupId: string; size: number; comps: number; slots: RaidSlot[] };
/** Bilan pour la page du raid : `log`, celui du raid (à deux compos : le premier reçu) ; `logs` : un par compo, null sans rien. */
export async function raidLogViews(db: Db, raid: LogRaid, now = new Date()) {
  const [book] = await raidBooks(db, { raidIds: [raid.id] });
  if (!book) return { log: null, logs: Array.from({ length: raid.comps }, () => null) };
  if (raid.comps === 1) { const log = await raidLogView(db, raid, book, null, now); return { log, logs: [log] }; }
  const logs = [];
  for (let c = 1; c <= raid.comps; c++) logs.push(book.parts.some(p => p.comp === c) ? await raidLogView(db, raid, book, c, now) : null);
  return { log: logs.find(l => l?.addon) ?? logs.find(l => l) ?? null, logs };
}

/** Bilan d'un raid, ou d'une de ses compos (`comp`) : présence (avec les inscrits jamais vus) et butin. */
async function raidLogView(db: Db, raid: LogRaid, book: RaidBook, comp: number | null, now: Date) {
  const log = comp === null ? book : { ...book.parts.find(p => p.comp === comp)!, scheduledAt: book.scheduledAt, surely: null };
  // Une compo : ses absents sont ceux qui y étaient placés
  const inComp = comp === null ? null : new Set(raid.slots.flatMap(s => (s.characterId && compOfGroup(s.group, raid) === comp ? [s.characterId] : [])));
  const { rows } = await groupCharacters(db, raid.groupId);
  const signups = await db.select({ characterId: raidSignups.characterId, status: raidSignups.status }).from(raidSignups).where(eq(raidSignups.raidId, raid.id));
  const signupOf = new Map(signups.filter(s => s.characterId).map(s => [s.characterId!, s.status]));
  const signed = (id: string) => signupOf.has(id);

  const seen = new Set<string>();
  const attendance: { name: string; characterId: string | null; cls: string; owner: string | null; status: AttendanceStatus; first: number | null; last: number | null }[] = [];
  for (const a of log.attendees) {
    const c = receiverIn(a, rows, signed);
    if (c) seen.add(c.id);
    const status = bookStatus(log, a, c ? signupOf.get(c.id) ?? null : null)!;
    attendance.push({ name: c?.name ?? a.name, characterId: c?.id ?? null, cls: c?.cls ?? "", owner: c?.owner ?? null, status, first: log.addon ? a.first : null, last: log.addon ? a.last : null });
  }
  for (const c of rows) {
    if (seen.has(c.id) || (inComp && !inComp.has(c.id))) continue;
    const status = bookStatus(log, null, signupOf.get(c.id) ?? null, [c.id]);
    if (status) attendance.push({ name: c.name, characterId: c.id, cls: c.cls, owner: c.owner, status, first: null, last: null });
  }
  const ORDER: AttendanceStatus[] = ["present", "late", "left", "bench", "absent"];
  attendance.sort((x, y) => ORDER.indexOf(x.status) - ORDER.indexOf(y.status) || x.name.localeCompare(y.name));

  const nowSec = Math.floor(now.getTime() / 1000);
  const itemOf = await itemNames(db, log.loot.map(l => l.itemId));
  const excluded = await raidExclusions(db, [book]);
  const loot = log.loot.map(l => {
    const c = receiverIn(l, rows, signed);
    const it = itemOf.get(l.itemId);
    return {
      itemId: l.itemId, itemName: it?.name ?? `Objet ${l.itemId}`, quality: it?.quality ?? 4, boss: l.boss, at: l.at,
      method: l.method ?? null, response: l.response ?? null, detail: l.detail ?? "",
      name: c?.name ?? l.name, gameName: l.raw ?? l.reassigned?.previous ?? l.name, characterId: c?.id ?? null, cls: c?.cls ?? "",
      bis: !!c && Object.values(c.gear ?? {}).some(g => g?.bisId === l.itemId),
      // Lot I : compte des objets reçus (spé principale), sauf exclusion par un officier
      // Suivi du butin : objet gardé par le maître du butin (en attente, à remettre, gardé), receveur changé sur le site
      held: lootHeld(l, nowSec), want: l.want ?? null, from: l.from ?? null, reassigned: l.reassigned ?? null,
      skip: lootSkipReason(l, nowSec), excluded: isExcluded(raid.id, l, excluded),
      // Rempli à la main : auteur et façon, joueur de passage, même objet noté par l'addon chez quelqu'un d'autre
      manual: l.manual ?? null, outsider: !!l.outsider, also: l.also ?? null,
    };
  });
  // Persos de la guilde, pour « Changer le receveur » (ceux du raid d'abord côté site)
  const guildCharacters = rows.map(c => ({ id: c.id, name: c.name, cls: c.cls, inRaid: seen.has(c.id) }));
  return { comp: comp ?? 1, addon: log.addon, presence: log.presence, hasPresence: log.hasPresence, recorder: log.recorder, startedAt: log.startedAt, endedAt: log.endedAt, updatedAt: log.updatedAt, attendance, loot, guildCharacters };
}

/**
 * Compo d'un relevé (raid « 2 × 10 ») : l'addon ne la connaît pas, les joueurs vus la disent. D'abord la compo dont le bilan
 * déjà reçu montre les mêmes joueurs (nouvel envoi, autre addon du même raid : le choix d'un officier tient) ; sinon, parmi
 * les compos sans bilan (toutes, s'il n'en reste pas), celle qui a le plus de ses joueurs placés.
 */
async function compOfLog(db: Db, raid: LogRaid, attendees: readonly RaidLogAttendee[]): Promise<number> {
  if (raid.comps === 1) return 1;
  const first = (n: string) => gameName(n).toLowerCase();
  // Les joueurs du raid lui-même : tous peuvent s'être vus dans un même groupe avant de se séparer en deux
  const core = (list: readonly RaidLogAttendee[]) => {
    const most = Math.max(0, ...list.map(a => a.samples)), end = Math.max(0, ...list.map(a => a.last));
    const stayed = list.filter(a => a.samples * 2 >= most && a.last >= end - 600);
    return (stayed.length ? stayed : list).map(a => a.name);
  };
  const here = new Set(core(attendees).map(first));
  const common = (names: readonly string[]) => new Set(names.map(first).filter(n => here.has(n))).size;
  const logs = await db.select({ comp: raidLogs.comp, attendees: raidLogs.attendees }).from(raidLogs).where(eq(raidLogs.raidId, raid.id));
  const same = logs.map(l => ({ comp: l.comp, n: common(core(l.attendees)), of: Math.min(here.size, core(l.attendees).length) }))
    .filter(l => l.n > 0 && l.n * 2 >= l.of).sort((a, b) => b.n - a.n)[0];
  if (same) return same.comp;
  const ids = raid.slots.flatMap(s => (s.characterId ? [s.characterId] : [])), guests = raid.slots.flatMap(s => (s.signupId ? [s.signupId] : []));
  const nameOf = new Map([
    ...(ids.length ? await db.select({ id: characters.id, name: characters.name }).from(characters).where(inArray(characters.id, ids)) : []),
    ...(guests.length ? await db.select({ id: raidSignups.id, name: raidSignups.displayName }).from(raidSignups).where(inArray(raidSignups.id, guests)) : []),
  ].map(x => [x.id, x.name]));
  const all = Array.from({ length: raid.comps }, (_, i) => i + 1), free = all.filter(c => !logs.some(l => l.comp === c));
  return (free.length ? free : all)
    .map(c => ({ c, n: common(raid.slots.filter(s => compOfGroup(s.group, raid) === c).map(s => nameOf.get((s.characterId ?? s.signupId)!) ?? "")) }))
    .sort((a, b) => b.n - a.n || a.c - b.c)[0]!.c;
}

/**
 * Enregistre le bilan relevé par l'addon (remplace le précédent). Réservé aux officiers du groupe et au créateur du raid :
 * le relevé de n'importe quel joueur présent ressemblerait, mais un seul fait foi. Les objectifs BiS reçus sont cochés « obtenu ».
 * auto (Roster Companion) : un bilan qui n'est pas celui du chef de raid ne remplace pas celui du chef (kept).
 * game : jeu du site où le bilan est collé ; un bilan d'un raid de l'autre jeu est refusé.
 */
export async function saveRaidLog(db: Db, userId: string, body: RaidLogInput, opts: { auto?: boolean; game?: Game } = {}) {
  const [raid] = await db.select({ id: raids.id, groupId: raids.groupId, name: raids.name, createdBy: raids.createdBy, size: raids.size, comps: raids.comps, slots: raids.slots, game: groups.game })
    .from(raids).innerJoin(groups, eq(groups.id, raids.groupId)).where(eq(raids.id, body.raidId));
  if (!raid) throw notFound("Raid introuvable (supprimé du site ?).");
  const role = await membership(db, raid.groupId, userId);
  if (role === "member" && raid.createdBy !== userId) throw forbidden("Seuls les officiers de la guilde enregistrent le bilan d'un raid.");
  if (body.end < body.start) throw badRequest("Heures du bilan incohérentes.");

  // Catalogue de butin appris (instance réelle, sinon le nom du raid) ; un nouveau collage ne recompte pas
  const comp = await compOfLog(db, raid, body.attendees);
  const [before] = await db.select({ loot: raidLogs.loot, lead: raidLogs.lead }).from(raidLogs).where(and(eq(raidLogs.raidId, raid.id), eq(raidLogs.comp, comp)));
  if (opts.auto && before?.lead && !body.lead) {
    return { status: "kept" as const, raid: { id: raid.id, groupId: raid.groupId, name: raid.name }, attendees: body.attendees.length, loot: body.loot.length, bis: 0, unknown: [] as string[] };
  }
  const call = body.consumableCall && await filterCall(db, raid.groupId, body.consumableCall);
  const values = {
    recordedBy: userId, recorder: body.recorder, startedAt: new Date(body.start * 1000), endedAt: new Date(body.end * 1000),
    attendees: body.attendees, loot: body.loot, kills: body.kills ?? [], lead: !!body.lead, updatedAt: new Date(),
    // Un bilan recollé sans appel garde l'appel déjà enregistré
    ...(call && { consumableCall: call }),
  };
  // Catalogue de butin (soft reserve, objets de la base de Forever)
  await learnLoot(db, body.instance || raid.name, body.loot, before?.loot ?? []);
  await db.insert(raidLogs).values({ raidId: raid.id, comp, ...values }).onConflictDoUpdate({ target: [raidLogs.raidId, raidLogs.comp], set: values });

  // Objectifs BiS reçus pendant le raid : cochés « obtenu » sur la fiche du perso
  const { find, rows } = await groupCharacters(db, raid.groupId);
  const signed = new Set((await db.select({ id: raidSignups.characterId }).from(raidSignups).where(eq(raidSignups.raidId, raid.id))).flatMap(s => (s.id ? [s.id] : [])));
  let bis = 0;
  const updated = new Map<string, Gear>();
  for (const l of (await raidBooks(db, { raidIds: [raid.id] }))[0]?.loot ?? []) {
    // Un objet gardé par le maître du butin (en attente, à remettre) n'est pas encore à son receveur ; une saisie à la main a déjà coché
    if (l.state || (l.manual && !l.manual.merged)) continue;
    const c = receiverIn(l, rows, id => signed.has(id));
    if (!c) continue;
    const gear = updated.get(c.id) ?? { ...c.gear };
    for (const [slot, g] of Object.entries(gear)) {
      if (g?.bisId === l.itemId && !g.got) { gear[slot] = { ...g, got: true }; bis++; updated.set(c.id, gear); }
    }
  }
  for (const [id, gear] of updated) await db.update(characters).set({ gear, updatedAt: new Date() }).where(eq(characters.id, id));
  const unknown = body.attendees.filter(a => !find(a.name).length).map(a => a.name);
  bus.group({ t: "raid", g: raid.groupId, r: raid.id });
  if (updated.size) bus.group({ t: "chars", g: raid.groupId });
  return { status: "saved" as const, raid: { id: raid.id, groupId: raid.groupId, name: raid.name }, attendees: body.attendees.length, loot: body.loot.length, bis, unknown };
}

export async function raidLogRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  /** Officiers : le site s'est trompé de compo ; les relevés de l'addon changent de place (échangés s'il y en a deux). */
  app.post("/groups/:id/raids/:raidId/swap-logs", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), raidId: z.uuid() }), req.params);
    if (await membership(db, p.id, u.id) === "member") throw forbidden("Réservé aux officiers de la guilde.");
    const [raid] = await db.select({ comps: raids.comps }).from(raids).where(and(eq(raids.id, p.raidId), eq(raids.groupId, p.id)));
    if (!raid) throw notFound("Raid introuvable.");
    if (raid.comps < 2) throw badRequest("Ce raid n'a qu'une compo.");
    // Une saisie à la main réunie à un objet de l'addon le suit : sinon il compterait dans les deux compos
    const merged = (await raidBooks(db, { raidIds: [p.raidId] })).flatMap(b => b.parts.map(x => ({ comp: x.comp, ids: x.loot.flatMap(l => (l.manual?.merged ? [l.manual.id] : [])) })));
    await db.transaction(async tx => {
      for (const m of merged) if (m.ids.length) await tx.update(manualLoot).set({ comp: 3 - m.comp }).where(and(eq(manualLoot.raidId, p.raidId), inArray(manualLoot.id, m.ids)));
      // Par un numéro de passage : la clé (raid, compo) est unique à tout moment
      const move = (from: number, to: number) => tx.update(raidLogs).set({ comp: to }).where(and(eq(raidLogs.raidId, p.raidId), eq(raidLogs.comp, from)));
      await move(1, 3); await move(2, 1); await move(3, 2);
    });
    await audit(db, req, "raid_logs_swapped", { userId: u.id, groupId: p.id, meta: { raidId: p.raidId } });
    bus.group({ t: "raid", g: p.id, r: p.raidId });
    return { ok: true };
  });

  app.post("/raid-logs", async (req) => {
    const u = currentUser(req);
    const r = await saveRaidLog(db, u.id, parse(logInput, req.body));
    return { raid: r.raid, attendees: r.attendees, loot: r.loot, bis: r.bis, unknown: r.unknown };
  });

  /** Présence et butin du groupe : les derniers raids relevés, et pour chaque perso ses statuts, son taux et ses objets. */
  app.get("/groups/:id/attendance", async (req) => {
    const u = currentUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    await membership(db, id, u.id);
    const logs = await raidBooks(db, { groupId: id, limit: 50 });
    // Un raid dont seul le butin est noté à la main n'a pas de présence : il n'entre pas dans les colonnes
    const recent = logs.filter(l => l.hasPresence).slice(0, RECENT_RAIDS);
    const { rows } = await groupCharacters(db, id);
    const signups = recent.length ? await db.select({ raidId: raidSignups.raidId, characterId: raidSignups.characterId, status: raidSignups.status })
      .from(raidSignups).where(inArray(raidSignups.raidId, recent.map(l => l.raidId))) : [];
    const signupOf = new Map(signups.filter(s => s.characterId).map(s => [`${s.raidId}:${s.characterId}`, s.status as SignupStatus]));

    const counts = await groupLootCounts(db, id, undefined, new Date(), reqLang(req));
    const countOf = new Map(counts.rows.map(r => [r.characterId, r]));
    const itemOf = await itemNames(db, logs.flatMap(l => l.loot.map(x => x.itemId)));

    const out = rows.filter(c => c.cls).map(c => {
      const cells = recent.map(l => bookStatus(l, l.attendees.find(x => isOf(x, c)) ?? null, signupOf.get(`${l.raidId}:${c.id}`) ?? null, [c.id]));
      // Objets relevés (et dernier objet) : pas ceux que le maître du butin garde encore (en attente, à remettre, gardé)
      const got = logs.flatMap(l => l.loot.filter(x => !x.state && isOf(x, c)).map(x => ({ ...x, raidName: l.name }))).sort((a, b) => b.at - a.at);
      const last = got[0];
      const kept = countOf.get(c.id);
      return {
        id: c.id, name: c.name, cls: c.cls, owner: c.owner, userId: c.userId, cells,
        attended: cells.filter(s => s && ATTENDED.includes(s)).length,
        loot: got.length,
        counted: kept?.count ?? 0,
        // Détail du compte (BiS, Upgrade, jets MS), même période et même façon de compter
        detail: { bis: kept?.bis ?? 0, upgrade: kept?.upgrade ?? 0, ms: kept?.ms ?? 0 },
        lastItem: last ? { id: last.itemId, name: itemOf.get(last.itemId)?.name ?? `Objet ${last.itemId}`, quality: itemOf.get(last.itemId)?.quality ?? 4, raidName: last.raidName } : null,
      };
    }).filter(c => c.cells.some(s => s) || c.loot > 0 || c.counted !== 0)
      .sort((a, b) => b.attended - a.attended || a.name.localeCompare(b.name));

    return { raids: recent.map(l => ({ id: l.raidId, name: l.name, scheduledAt: l.scheduledAt ?? l.startedAt })), characters: out, count: counts.summary };
  });

  /**
   * Fiche d'un joueur dans le groupe (visible par tous les membres) : ses persos joués ici, sa présence sur les
   * derniers raids relevés (le meilleur statut de ses persos), son passage sur le banc et le butin reçu.
   */
  app.get("/groups/:id/members/:userId/sheet", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), userId: z.uuid() }), req.params);
    const myRole = await membership(db, p.id, u.id);
    const [m] = await db.select({ userId: users.id, displayName: users.displayName, avatarId: users.avatarId, discordId: users.discordId, role: groupMembers.role, joinedAt: groupMembers.joinedAt })
      .from(groupMembers).innerJoin(users, eq(users.id, groupMembers.userId))
      .where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
    if (!m) throw notFound("Ce joueur n'est pas membre de la guilde.");

    const mine = await db.select({ c: characters, isMain: gc.isMain }).from(characters)
      .innerJoin(gc, and(eq(gc.characterId, characters.id), eq(gc.groupId, p.id)))
      .where(eq(characters.userId, p.userId)).orderBy(desc(gc.isMain), asc(characters.sortOrder));
    const itemIds = [...new Set(mine.flatMap(r => GEAR_SLOTS.map(s => r.c.gear[s]?.curId).filter((v): v is number => !!v)))];
    const levels = itemIds.length ? new Map((await db.select({ id: gameItems.id, lvl: gameItems.itemLevel }).from(gameItems).where(inArray(gameItems.id, itemIds))).map(x => [x.id, x.lvl])) : new Map<number, number>();
    const game = await groupGame(db, p.id);
    const isMine = (x: Parameters<typeof isOf>[0]) => mine.some(r => isOf(x, r.c));

    const logs = await raidBooks(db, { groupId: p.id, limit: 50 });
    // Un raid dont seul le butin est noté à la main n'a pas de présence : il n'entre pas dans les colonnes
    const recent = logs.filter(l => l.hasPresence).slice(0, RECENT_RAIDS);
    const signups = recent.length ? await db.select({ raidId: raidSignups.raidId, status: raidSignups.status }).from(raidSignups)
      .where(and(inArray(raidSignups.raidId, recent.map(l => l.raidId)), eq(raidSignups.userId, p.userId))) : [];
    const signupOf = new Map(signups.map(s => [s.raidId, s.status as SignupStatus]));
    const RANK: AttendanceStatus[] = ["present", "late", "left", "bench", "absent"];
    const cells = recent.map(l => {
      const seen = l.attendees.filter(isMine)
        .map(a => bookStatus(l, a, signupOf.get(l.raidId) ?? null)).filter((x): x is AttendanceStatus => !!x);
      const status = seen.length ? seen.sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b))[0]! : bookStatus(l, null, signupOf.get(l.raidId) ?? null, mine.map(r => r.c.id));
      return { raidId: l.raidId, name: l.name, scheduledAt: l.scheduledAt ?? l.startedAt, status };
    });
    const got = logs.flatMap(l => l.loot.filter(isMine).map(x => ({ ...x, raidName: l.name, raidId: l.raidId }))).sort((a, b) => b.at - a.at).slice(0, 12);
    const gotRaids = new Set(got.map(g => g.raidId));
    const excl = await raidExclusions(db, logs.filter(l => gotRaids.has(l.raidId)));
    const nowSec = Math.floor(Date.now() / 1000);
    const counts = await groupLootCounts(db, p.id, undefined, new Date(), reqLang(req));
    const myCounts = counts.rows.filter(r => r.userId === p.userId);
    // Détail du compte du joueur : par joueur, la ligne de n'importe lequel de ses persos ; par perso, leur somme (comme player)
    const sum = (k: "bis" | "upgrade" | "ms") => (counts.summary.by === "player" ? myCounts[0]?.[k] ?? 0 : myCounts.reduce((n, r) => n + r[k], 0));
    const corrections = myCounts.length ? await db.select({ id: lootCorrections.id, characterId: lootCorrections.characterId, delta: lootCorrections.delta, kind: lootCorrections.kind, note: lootCorrections.note, by: lootCorrections.createdByName, at: lootCorrections.createdAt })
      .from(lootCorrections).where(and(eq(lootCorrections.groupId, p.id), inArray(lootCorrections.characterId, myCounts.map(r => r.characterId))))
      .orderBy(desc(lootCorrections.createdAt)).limit(30) : [];
    const itemOf = await itemNames(db, got.map(g => g.itemId));
    const bisOf = new Set(mine.flatMap(r => Object.values(r.c.gear ?? {}).flatMap(g => (g?.bisId ? [`${charKey(game, r.c)}:${g.bisId}`] : []))));

    return {
      member: { userId: m.userId, displayName: m.displayName, avatarId: m.avatarId, role: m.role, joinedAt: m.joinedAt, discordLinked: !!m.discordId },
      characters: mine.map(r => ({ id: r.c.id, name: r.c.name, realm: r.c.realm, cls: r.c.cls, spec1: r.c.spec1, spec2: r.c.spec2, level: r.c.level, portraitId: r.c.portraitId, isMain: r.isMain,
        gearStats: gearStats(r.c.gear, GEAR_SLOTS, id => levels.get(id)) })),
      attendance: { raids: recent.length, cells, attended: cells.filter(c => c.status && ATTENDED.includes(c.status)).length, benched: cells.filter(c => c.status === "bench").length },
      // Absences déclarées à venir (lot F) : le motif selon le choix du joueur (officiers ou tout le groupe)
      absences: await sheetAbsences(db, p.userId, { id: u.id, officer: myRole !== "member" }),
      loot: got.map(g => ({ itemId: g.itemId, name: itemOf.get(g.itemId)?.name ?? `Objet ${g.itemId}`, quality: itemOf.get(g.itemId)?.quality ?? 4, character: g.name, boss: g.boss,
        raidName: g.raidName, raidId: g.raidId, at: g.at, bis: bisOf.has(`${logKey(game, g.name)}:${g.itemId}`),
        held: lootHeld(g, nowSec), reassigned: g.reassigned ?? null,
        skip: lootSkipReason(g, nowSec), excluded: isExcluded(g.raidId, g, excl) })),
      // Lot I : objets reçus sur la période du groupe (par joueur ou par perso), corrections des officiers
      lootCount: {
        ...counts.summary,
        player: myCounts[0]?.player ?? 0,
        detail: { bis: sum("bis"), upgrade: sum("upgrade"), ms: sum("ms") },
        characters: myCounts.map(r => ({ characterId: r.characterId, name: r.name, own: r.own })),
        corrections: corrections.map(c => ({ ...c, inPeriod: !counts.summary.since || c.at >= counts.summary.since })),
      },
    };
  });
}
