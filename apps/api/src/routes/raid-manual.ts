import { closestName, compOfGroup, gameName, instanceKey, instanceKeys, LOOT_HOWS, parseLootLines, RAID_ITEMS_WEB, RAID_LOOT, RAID_TOKENS, type LootHow } from "@forever/game-data";
import { and, asc, count, desc, eq, gte, ilike, inArray, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/client";
import { characters, gameItems, groupCharacters, lootCatalog, manualLoot, manualPresence, raidLogs, raids, raidSignups, users } from "../db/schema";
import { audit } from "../lib/audit";
import { bus } from "../lib/events";
import { requireRole } from "../lib/groups";
import { badRequest, HttpError, notFound, parse } from "../lib/http";
import { N } from "../lib/i18n";
import { itemNames } from "../lib/raid-books";
import { currentUser, requireAuth } from "../lib/session";
import { likeContains } from "./gamedata";

/**
 * Bilan rempli à la main (22/12/2026) : un officier note après coup le butin et la présence d'un raid que personne n'a relevé
 * (ou complète le bilan de l'addon). Gardé à part du bilan de l'addon, réuni à lui à la lecture (lib/raid-books.ts).
 */
const MAX_ITEMS = 200;
const rid = z.object({ id: z.uuid(), raidId: z.uuid() });
const itemInput = z.object({
  itemId: z.int().min(1), boss: z.string().trim().max(60).default(""), how: z.enum(LOOT_HOWS),
  /** Un perso de la guilde, ou le nom d'un joueur de passage. */
  characterId: z.uuid().optional(), name: z.string().trim().min(1).max(40).optional(),
}).refine(x => !!x.characterId !== !!x.name, N("Choisis un perso de la guilde ou écris le nom d'un joueur de passage."));
type ItemInput = z.infer<typeof itemInput>;
/** Compo du bilan rempli (raid « 2 × 10 ») ; 1 pour les autres raids. */
const compInput = z.coerce.number().int().min(1).max(2).default(1);
type Member = { id: string; name: string; cls: string };

const guildCharacters = (db: Db, groupId: string): Promise<Member[]> => db.select({ id: characters.id, name: characters.name, cls: characters.cls }).from(characters)
  .innerJoin(groupCharacters, and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.groupId, groupId))).orderBy(asc(characters.name));

/** Butin connu de ce raid, par boss : tables relevées des nouveaux raids, jetons, puis ce que les bilans ont appris. */
async function raidTable(db: Db, raidName: string) {
  const keys = instanceKeys(raidName);
  const byBoss = new Map<string, Set<number>>();
  const put = (boss: string, id: number) => { (byBoss.get(boss) ?? byBoss.set(boss, new Set()).get(boss)!).add(id); };
  for (const e of RAID_LOOT) if (keys.includes(instanceKey(e.instance))) for (const id of e.items) put(e.boss, id);
  for (const [id, t] of Object.entries(RAID_TOKENS)) if (t.instance && keys.includes(instanceKey(t.instance))) put(t.boss ?? "", Number(id));
  for (const c of await db.select({ boss: lootCatalog.boss, id: lootCatalog.itemId }).from(lootCatalog).where(inArray(lootCatalog.instance, keys)).orderBy(asc(lootCatalog.boss), desc(lootCatalog.seen)).limit(500)) put(c.boss, c.id);
  const names = await itemNames(db, [...byBoss.values()].flatMap(s => [...s]));
  return [...byBoss].map(([boss, ids]) => ({ boss, items: [...ids].flatMap(id => { const n = names.get(id); return n ? [{ id, ...n }] : []; }).sort((a, b) => a.name.localeCompare(b.name)) }))
    .filter(b => b.items.length).sort((a, b) => Number(!a.boss) - Number(!b.boss));
}

/** Case BiS « obtenu » des receveurs (le site coche, il ne décoche jamais tout seul). */
async function tickBis(db: Db, got: { characterId?: string; itemId: number }[]) {
  const ids = [...new Set(got.flatMap(g => (g.characterId ? [g.characterId] : [])))];
  if (!ids.length) return false;
  let any = false;
  for (const c of await db.select({ id: characters.id, gear: characters.gear }).from(characters).where(inArray(characters.id, ids))) {
    const items = new Set(got.filter(g => g.characterId === c.id).map(g => g.itemId));
    const gear = { ...c.gear };
    let hit = false;
    for (const [slot, g] of Object.entries(gear)) if (g?.bisId && items.has(g.bisId) && !g.got) { gear[slot] = { ...g, got: true }; hit = true; }
    if (hit) { await db.update(characters).set({ gear, updatedAt: new Date() }).where(eq(characters.id, c.id)); any = true; }
  }
  return any;
}

export async function raidManualRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  /** Le raid, pour un officier de sa guilde ; `past` : son heure est passée. */
  async function open(req: Parameters<typeof currentUser>[0], past = true) {
    const u = currentUser(req), p = parse(rid.loose(), req.params);
    await requireRole(db, p.id, u.id, "officer");
    const [raid] = await db.select().from(raids).where(and(eq(raids.id, p.raidId), eq(raids.groupId, p.id)));
    if (!raid) throw notFound("Raid introuvable.");
    if (past && raid.scheduledAt && raid.scheduledAt.getTime() > Date.now()) throw badRequest(N("Ce raid n'a pas encore commencé."));
    return { u, raid, groupId: p.id };
  }
  const compFor = (raid: { comps: number }, input: unknown) => {
    const { comp } = parse(z.object({ comp: compInput }), input ?? {});
    if (comp > raid.comps) throw badRequest("Ce raid n'a qu'une compo.");
    return comp;
  };
  const nameOf = async (userId: string) => (await db.select({ name: users.displayName }).from(users).where(eq(users.id, userId)))[0]?.name ?? "?";
  /** Objets connus et persos de la guilde ; renvoie le nom à garder pour chaque ligne. */
  async function checked(groupId: string, items: ItemInput[]) {
    const known = await itemNames(db, items.map(i => i.itemId));
    if (items.some(i => !known.has(i.itemId))) throw badRequest(N("Objet inconnu."));
    const chars = new Map((await guildCharacters(db, groupId)).map(c => [c.id, c]));
    return items.map(i => {
      const c = i.characterId ? chars.get(i.characterId) : null;
      if (i.characterId && !c) throw badRequest("Ce perso n'est pas dans la guilde.");
      return { itemId: i.itemId, characterId: c?.id ?? null, name: c?.name ?? i.name!, boss: i.boss, how: i.how };
    });
  }

  /** De quoi remplir les fenêtres : persos (et leur inscription), présence déjà notée (null : aucune), butin connu par boss. */
  app.get("/:id/raids/:raidId/manual", async (req) => {
    const { raid, groupId } = await open(req, false);
    const comp = compFor(raid, req.query);
    const signups = new Map((await db.select({ id: raidSignups.characterId, status: raidSignups.status }).from(raidSignups).where(eq(raidSignups.raidId, raid.id))).flatMap(s => (s.id ? [[s.id, s.status] as const] : [])));
    const present = (await db.select({ id: manualPresence.characterId }).from(manualPresence).where(and(eq(manualPresence.raidId, raid.id), eq(manualPresence.comp, comp)))).map(p => p.id);
    // Un perso noté présent puis sorti de la guilde reste montré, pour pouvoir le décocher
    const guild = await guildCharacters(db, groupId), here = new Set(guild.map(c => c.id)), gone = present.filter(id => !here.has(id));
    const left = gone.length ? await db.select({ id: characters.id, name: characters.name, cls: characters.cls }).from(characters).where(inArray(characters.id, gone)) : [];
    return {
      characters: [...guild.map(c => ({ ...c, left: false })), ...left.map(c => ({ ...c, left: true }))].map(c => ({ ...c, signup: signups.get(c.id) ?? null })),
      // Raid à deux compos : ceux placés dans celle-ci (cochés d'avance), sinon les inscrits
      placed: raid.comps > 1 ? raid.slots.flatMap(s => (s.characterId && here.has(s.characterId) && compOfGroup(s.group, raid) === comp ? [s.characterId] : [])) : null,
      present: present.length ? present : null, bosses: await raidTable(db, raid.name),
    };
  });

  app.get("/:id/raids/:raidId/manual/items", async (req) => {
    await open(req, false);
    const { q } = parse(z.object({ q: z.string().trim().min(2).max(60) }), req.query);
    const items = await db.select({ id: gameItems.id, name: gameItems.name, quality: gameItems.quality }).from(gameItems)
      .where(and(ilike(gameItems.name, likeContains(q)), gte(gameItems.quality, 2))).orderBy(desc(gameItems.quality), asc(gameItems.name)).limit(20);
    const has = new Set(items.map(i => i.id)), needle = q.toLowerCase();
    const web = RAID_ITEMS_WEB.filter(i => !has.has(i.id) && i.name.toLowerCase().includes(needle)).map(i => ({ id: i.id, name: i.name, quality: i.quality }));
    return { items: [...items, ...web].slice(0, 20) };
  });

  app.post("/:id/raids/:raidId/manual-loot", async (req, reply) => {
    const { u, raid, groupId } = await open(req);
    const { items } = parse(z.object({ items: z.array(itemInput).min(1).max(MAX_ITEMS) }), req.body);
    const comp = compFor(raid, req.body);
    const rows = await checked(groupId, items);
    const [n] = await db.select({ n: count() }).from(manualLoot).where(eq(manualLoot.raidId, raid.id));
    if ((n?.n ?? 0) + rows.length > MAX_ITEMS) throw badRequest(N("200 objets au plus par raid."));
    const by = await nameOf(u.id), now = Date.now();
    // Une milliseconde d'écart : l'ordre de saisie est gardé
    const ids = (await db.insert(manualLoot).values(rows.map((r, i) => ({ ...r, raidId: raid.id, comp, createdBy: u.id, createdByName: by, createdAt: new Date(now + i) }))).returning({ id: manualLoot.id })).map(r => r.id);
    const bis = await tickBis(db, items);
    await audit(db, req, "manual_loot_added", { userId: u.id, groupId, meta: { raidId: raid.id, items: rows.length } });
    bus.group({ t: "raid", g: groupId, r: raid.id });
    if (bis) bus.group({ t: "chars", g: groupId });
    return reply.code(201).send({ ids });
  });

  const one = rid.extend({ entryId: z.uuid() });
  app.patch("/:id/raids/:raidId/manual-loot/:entryId", async (req) => {
    const { u, raid, groupId } = await open(req);
    const { entryId } = parse(one, req.params);
    const body = parse(itemInput, req.body);
    const [row] = await checked(groupId, [body]);
    const [r] = await db.update(manualLoot).set(row!).where(and(eq(manualLoot.id, entryId), eq(manualLoot.raidId, raid.id))).returning({ id: manualLoot.id });
    if (!r) throw notFound(N("Cet objet n'est plus dans le bilan."));
    const bis = await tickBis(db, [body]);
    await audit(db, req, "manual_loot_changed", { userId: u.id, groupId, meta: { raidId: raid.id, itemId: body.itemId } });
    bus.group({ t: "raid", g: groupId, r: raid.id });
    if (bis) bus.group({ t: "chars", g: groupId });
    return { id: r.id };
  });

  app.delete("/:id/raids/:raidId/manual-loot/:entryId", async (req) => {
    const { u, raid, groupId } = await open(req, false);
    const { entryId } = parse(one, req.params);
    const [r] = await db.delete(manualLoot).where(and(eq(manualLoot.id, entryId), eq(manualLoot.raidId, raid.id))).returning({ itemId: manualLoot.itemId });
    if (!r) throw notFound(N("Cet objet n'est plus dans le bilan."));
    await audit(db, req, "manual_loot_removed", { userId: u.id, groupId, meta: { raidId: raid.id, itemId: r.itemId } });
    bus.group({ t: "raid", g: groupId, r: raid.id });
    return { ok: true };
  });

  /** Persos venus (liste vide : présence retirée). Refusé quand l'addon a relevé la présence : la sienne fait foi. */
  app.put("/:id/raids/:raidId/manual-presence", async (req) => {
    const { u, raid, groupId } = await open(req);
    const ids = [...new Set(parse(z.object({ characterIds: z.array(z.uuid()).max(80) }), req.body).characterIds)];
    const comp = compFor(raid, req.body);
    const [log] = await db.select({ id: raidLogs.raidId }).from(raidLogs).where(and(eq(raidLogs.raidId, raid.id), eq(raidLogs.comp, comp)));
    if (log) throw new HttpError(409, N("L'addon a relevé la présence de ce raid : elle ne se modifie pas."));
    // Les persos déjà notés restent permis, même sortis de la guilde depuis
    const mine = new Set([...(await guildCharacters(db, groupId)).map(c => c.id), ...(await db.select({ id: manualPresence.characterId }).from(manualPresence).where(eq(manualPresence.raidId, raid.id))).map(c => c.id)]);
    if (ids.some(id => !mine.has(id))) throw badRequest("Ce perso n'est pas dans la guilde.");
    const by = await nameOf(u.id);
    await db.transaction(async tx => {
      // Un perso n'est venu que dans une compo : noté ici, il quitte l'autre
      await tx.delete(manualPresence).where(and(eq(manualPresence.raidId, raid.id), ids.length ? or(eq(manualPresence.comp, comp), inArray(manualPresence.characterId, ids)) : eq(manualPresence.comp, comp)));
      if (ids.length) await tx.insert(manualPresence).values(ids.map(characterId => ({ raidId: raid.id, comp, characterId, createdBy: u.id, createdByName: by }))).onConflictDoNothing();
    });
    await audit(db, req, "manual_presence_set", { userId: u.id, groupId, meta: { raidId: raid.id, present: ids.length } });
    bus.group({ t: "raid", g: groupId, r: raid.id });
    return { present: ids.length };
  });

  /** Liste collée : ce que le site a compris, ligne par ligne ; rien n'est enregistré. */
  app.post("/:id/raids/:raidId/manual-loot/parse", async (req) => {
    const { raid, groupId } = await open(req, false);
    const lines = parseLootLines(parse(z.object({ text: z.string().max(40_000) }), req.body).text);
    const chars = await guildCharacters(db, groupId);
    const signed = new Set((await db.select({ id: raidSignups.characterId }).from(raidSignups).where(eq(raidSignups.raidId, raid.id))).map(s => s.id));
    // Inscrits d'abord : deux persos du même prénom, celui du raid l'emporte
    const people = [...chars].sort((a, b) => Number(signed.has(b.id)) - Number(signed.has(a.id)));
    const full = people.map(c => c.name), first = people.map(c => gameName(c.name));
    const same = (a: string, b: string) => instanceKey(a) === instanceKey(b);
    /** Nom entier, sinon prénom exact (plusieurs, sans inscrit pour trancher : `several`), sinon le plus proche (`near`). */
    const person = (s: string): { c: Member; how: "exact" | "several" | "near" } | null => {
      if (!instanceKey(s)) return null;
      // Nom entier écrit : sans doute possible. Un prénom seul passe par les homonymes, même si une fiche n'a que ce prénom
      const whole = people.filter(c => same(c.name, s) && !same(gameName(c.name), s));
      if (whole.length === 1) return { c: whole[0]!, how: "exact" };
      const homonyms = people.filter((_, i) => same(first[i]!, s));
      if (homonyms.length) return { c: homonyms[0]!, how: homonyms.length > 1 && signed.has(homonyms[0]!.id) === signed.has(homonyms[1]!.id) ? "several" : "exact" };
      const near = closestName(s, first) ?? closestName(s, full);
      return near ? { c: people[near.index]!, how: "near" } : null;
    };
    const known = (s: string) => { const p = person(s); return !!p && p.how !== "near"; };
    const table = (await raidTable(db, raid.name)).flatMap(b => b.items.map(i => ({ ...i, boss: b.boss })));
    const tidy = (s: string) => s.replace(/[’`]/g, "'").replace(/^\[|\]$/g, "").trim();
    const texts = [...new Set(lines.flatMap(l => [l.a, l.b]).map(s => tidy(s).toLowerCase()).filter(Boolean))];
    const exact = new Map<string, { id: number; name: string; quality: number }>();
    if (texts.length) for (const i of await db.select({ id: gameItems.id, name: gameItems.name, quality: gameItems.quality }).from(gameItems)
      .where(inArray(sql`lower(${gameItems.name})`, texts)).orderBy(asc(gameItems.quality), asc(gameItems.itemLevel))) exact.set(i.name.toLowerCase(), i);
    const item = async (s: string): Promise<{ id: number; name: string; quality: number; exact: boolean } | null> => {
      const t = tidy(s), near = closestName(t, table.map(i => i.name));
      if (near?.exact) return { ...table[near.index]!, exact: true };
      const e = exact.get(t.toLowerCase());
      if (e) return { ...e, exact: true };
      if (near) return { ...table[near.index]!, exact: false };
      if (t.length < 5) return null;
      const part = await db.select({ id: gameItems.id, name: gameItems.name, quality: gameItems.quality }).from(gameItems).where(and(ilike(gameItems.name, likeContains(t)), gte(gameItems.quality, 2))).limit(2);
      return part.length === 1 ? { ...part[0]!, exact: false } : null;
    };
    const linked = await itemNames(db, lines.flatMap(l => (l.itemId ? [l.itemId] : [])));
    const already = new Set((await db.select({ itemId: manualLoot.itemId, characterId: manualLoot.characterId, name: manualLoot.name }).from(manualLoot).where(eq(manualLoot.raidId, raid.id)))
      .map(m => `${m.itemId}:${m.characterId ?? m.name.toLowerCase()}`));
    const rows = [];
    // Nom de l'objet écrit à côté de son lien (« [Onslaught Girdle](https://…) ») : pas du texte en trop
    const extra = (rest: string, name?: string) => (name && instanceKey(rest) === instanceKey(name) ? "" : rest.slice(0, 120));
    for (const l of lines) {
      let who = l.a, what = l.b;
      // Écrit « objet - perso » : le second est un perso connu, ou le premier un objet connu
      if (l.itemId !== null) who = l.a || l.b;
      else if (l.b && !known(l.a) && (known(l.b) || (await item(l.a))?.exact)) { who = l.b; what = l.a; }
      const n = l.itemId !== null ? linked.get(l.itemId) : undefined;
      const it = l.itemId !== null ? (n ? { id: l.itemId, ...n, exact: true } : null) : what ? await item(what) : null;
      const p = who ? person(who) : null, c = p?.c ?? null;
      const bosses = it ? [...new Set(table.filter(x => x.id === it.id).map(x => x.boss))] : [];
      const status = !who || (l.itemId === null && !what) ? "format" as const : !it ? "noitem" as const : c ? "ok" as const : "outsider" as const;
      rows.push({
        line: l.line, status, characterId: c?.id ?? null, name: c?.name ?? who.slice(0, 40), cls: c?.cls ?? "",
        itemId: it?.id ?? null, itemName: it?.name ?? what, quality: it?.quality ?? 1, boss: bosses.length === 1 ? bosses[0]! : "", how: l.how as LootHow,
        /** Nom d'objet corrigé par le site : à vérifier. */
        fixed: !!it && !it.exact,
        /** Perso pas sûr (nom approchant, ou plusieurs du même prénom) et texte en trop : la ligne n'est pas cochée d'avance. */
        who: p?.how ?? null, rest: extra(l.rest, it?.name),
        /** Déjà noté à la main pour ce joueur (liste collée deux fois). */
        dup: !!it && already.has(`${it.id}:${c?.id ?? who.toLowerCase()}`),
      });
    }
    return { rows };
  });
}
