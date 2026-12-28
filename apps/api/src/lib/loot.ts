import { gameName, instanceKey, instanceKeys, lootSettings, raidSource, srPlusBonus, type LootSettings } from "@forever/game-data";
import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, groupCharacters, groups, lootCatalog, raids, softReserves, softresEntries, users, type RaidLogLoot } from "../db/schema";
import { itemNames, raidBooks, type BookLoot } from "./raid-books";

/** Butin des raids (lot C2) : réglages du groupe, soft reserve (avec SR+) et catalogue appris par les bilans. */

export async function groupLootSettings(db: Db, groupId: string): Promise<LootSettings> {
  const [g] = await db.select({ s: groups.lootSettings }).from(groups).where(eq(groups.id, groupId));
  return lootSettings(g?.s);
}

/** Heure de fermeture des réservations (null : raid sans date, jamais fermé). */
export function srClosesAt(scheduledAt: Date | null, s: LootSettings) {
  return scheduledAt ? new Date(scheduledAt.getTime() - s.srCloseMinutes * 60_000) : null;
}

const key = (name: string) => gameName(name).toLowerCase();

/**
 * Objets reçus dans le bilan d'un raid, tel qu'il compte : receveur changé par un officier (clé du perso forcé), sinon
 * prénom en jeu ; un objet que le maître du butin garde encore (en attente, à remettre, gardé) n'est reçu par personne.
 */
function receivedBy(loot: readonly BookLoot[]) {
  const got = new Set<string>();
  for (const l of loot) {
    if (l.state) continue;
    if (l.outsider) { got.add(`guest:${key(l.name)}:${l.itemId}`); continue; } // joueur de passage noté à la main : pas un membre du même prénom
    got.add(l.characterId ? `id:${l.characterId}:${l.itemId}` : `name:${key(l.name)}:${l.itemId}`);
  }
  return got;
}

/** Une réservation qui compte pour un raid : celle du site, ou celle de la liste Softres.it quand il y en a une. */
export interface Reserve {
  raidId: string; itemId: number; name: string; cls: string;
  /** null : joueur de passage de la liste Softres.it. */
  characterId: string | null; userId: string | null; owner: string; isMain: boolean;
  /** Ligne de la liste Softres.it. */
  entryId: string | null; itemName: string; note: string;
}

/** Réservations de ces raids. Une liste Softres.it remplace celles du site (qui restent en base, et reviennent si on la retire). */
export async function raidReserves(db: Db, groupId: string, raidIds: readonly string[]): Promise<Map<string, Reserve[]>> {
  const out = new Map<string, Reserve[]>(raidIds.map(id => [id, []]));
  if (!raidIds.length) return out;
  const listed = new Set((await db.select({ id: raids.id }).from(raids).where(and(inArray(raids.id, [...raidIds]), isNotNull(raids.softres)))).map(r => r.id));
  const inGroup = and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.groupId, groupId));
  const site = raidIds.filter(id => !listed.has(id));
  if (site.length) {
    for (const r of await db.select({ raidId: softReserves.raidId, characterId: softReserves.characterId, itemId: softReserves.itemId, userId: softReserves.userId,
      name: characters.name, cls: characters.cls, owner: users.displayName, isMain: groupCharacters.isMain })
      .from(softReserves).innerJoin(characters, eq(characters.id, softReserves.characterId)).innerJoin(users, eq(users.id, softReserves.userId))
      .leftJoin(groupCharacters, inGroup).where(inArray(softReserves.raidId, site)).orderBy(asc(softReserves.createdAt)))
      out.get(r.raidId)!.push({ ...r, isMain: !!r.isMain, entryId: null, itemName: "", note: "" });
  }
  if (listed.size) {
    for (const r of await db.select({ raidId: softresEntries.raidId, entryId: softresEntries.id, characterId: softresEntries.characterId, itemId: softresEntries.itemId, itemName: softresEntries.itemName,
      listed: softresEntries.name, cls: softresEntries.cls, note: softresEntries.note, char: characters.name, charCls: characters.cls, userId: characters.userId, owner: users.displayName, isMain: groupCharacters.isMain })
      .from(softresEntries).leftJoin(characters, eq(characters.id, softresEntries.characterId)).leftJoin(users, eq(users.id, characters.userId))
      .leftJoin(groupCharacters, inGroup).where(inArray(softresEntries.raidId, [...listed])).orderBy(asc(softresEntries.name), asc(softresEntries.itemId)))
      out.get(r.raidId)!.push({ raidId: r.raidId, itemId: r.itemId, name: r.char ?? properName(r.listed), cls: r.charCls ?? r.cls, characterId: r.characterId, userId: r.userId, owner: r.owner ?? "", isMain: !!r.isMain,
        entryId: r.entryId, itemName: r.itemName, note: r.note });
  }
  return out;
}

/** Prénom d'un joueur de passage tel que le jeu l'écrit : l'addon compare les noms à la lettre près. */
const properName = (s: string) => { const n = gameName(s); return n.charAt(0).toLocaleUpperCase("fr") + n.slice(1).toLocaleLowerCase("fr"); };

/** Qui réserve : le perso de la guilde, sinon le prénom (joueur de passage). */
const whoOf = (r: Pick<Reserve, "characterId" | "name">) => (r.characterId ? `id:${r.characterId}` : `name:${key(r.name)}`);
export const reserveKey = (r: Pick<Reserve, "characterId" | "name" | "itemId">) => `${whoOf(r)}:${r.itemId}`;

/**
 * Bonus SR+ des réservations d'un raid (par `reserveKey`) : raids précédents du groupe en soft reserve, même instance (nom du
 * raid), du plus récent au plus ancien ; chaque raid où le joueur avait réservé l'objet sans le recevoir ajoute un pas.
 */
export async function srBonuses(db: Db, raid: { id: string; groupId: string; name: string; scheduledAt: Date | null }, reserves: Pick<Reserve, "characterId" | "name" | "itemId">[], s: LootSettings) {
  const out = new Map<string, number>();
  if (!s.srPlus || !reserves.length || !raid.scheduledAt) return out;
  const prev = (await db.select({ id: raids.id, name: raids.name }).from(raids)
    .where(and(eq(raids.groupId, raid.groupId), eq(raids.lootMode, "softres"), lt(raids.scheduledAt, raid.scheduledAt)))
    .orderBy(desc(raids.scheduledAt)).limit(30))
    .filter(r => instanceKey(r.name) === instanceKey(raid.name)).slice(0, 10);
  if (!prev.length) return out;
  const ids = prev.map(r => r.id);
  // Joueur de passage un soir, membre un autre (ou l'inverse) : retrouvé par son prénom
  const reserved = new Map([...await raidReserves(db, raid.groupId, ids)].map(([id, list]) => [id, new Set(list.flatMap(x => [reserveKey(x), ...(x.characterId ? [`was:${key(x.name)}:${x.itemId}`] : [])]))]));
  const logs = new Map((await raidBooks(db, { raidIds: ids })).map(b => [b.raidId, receivedBy(b.loot)]));
  for (const r of reserves) {
    const history = prev.map(p => {
      const got = logs.get(p.id), had = reserved.get(p.id)!, first = `${key(r.name)}:${r.itemId}`;
      return {
        reserved: had.has(reserveKey(r)) || had.has(`${r.characterId ? "name" : "was"}:${first}`),
        received: !!got && (got.has(reserveKey(r)) || got.has(`name:${first}`) || (!r.characterId && got.has(`guest:${first}`))),
      };
    });
    out.set(reserveKey(r), srPlusBonus(history, s.srPlusStep));
  }
  return out;
}

/** Réservations d'un raid, telles qu'un membre les voit (cachées jusqu'à la fermeture si l'organisateur l'a choisi). */
export async function softReserveView(db: Db, raid: typeof raids.$inferSelect, viewer: { id: string; officer: boolean }) {
  const s = await groupLootSettings(db, raid.groupId);
  const closesAt = srClosesAt(raid.scheduledAt, s);
  const open = !closesAt || closesAt.getTime() > Date.now();
  const rows = (await raidReserves(db, raid.groupId, [raid.id])).get(raid.id)!;
  const [now] = await db.select({ softres: raids.softres }).from(raids).where(eq(raids.id, raid.id));
  const hidden = raid.srHidden && open && !viewer.officer;
  const visible = hidden ? rows.filter(r => r.userId === viewer.id) : rows;
  const bonus = await srBonuses(db, raid, visible, s);
  const ids = [...new Set(visible.map(r => r.itemId))];
  const itemOf = await itemNames(db, ids);
  const bossOf = new Map((ids.length ? await db.select({ itemId: lootCatalog.itemId, boss: lootCatalog.boss }).from(lootCatalog)
    .where(and(inArray(lootCatalog.instance, instanceKeys(raid.name)), inArray(lootCatalog.itemId, ids))) : []).map(b => [b.itemId, b.boss]));
  const byItem = new Map<number, Reserve[]>();
  for (const r of visible) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r]);
  return {
    settings: { count: s.srCount, srPlus: s.srPlus, step: s.srPlusStep, mainsFirst: s.mainsFirst },
    closesAt, open, hidden, total: rows.length,
    softres: now?.softres ?? null, players: new Set(rows.map(whoOf)).size,
    items: [...byItem.entries()].map(([itemId, rs]) => ({
      item: { id: itemId, ...(itemOf.get(itemId) ?? { name: rs.find(r => r.itemName)?.itemName ?? `Objet ${itemId}`, quality: 4 }) },
      boss: bossOf.get(itemId) || raidSource(itemId)?.npc || "",
      reservers: rs.map(r => ({
        characterId: r.characterId, entryId: r.entryId, name: r.name, cls: r.cls, owner: r.owner, isMain: r.isMain, mine: r.userId === viewer.id,
        note: r.note, bonus: bonus.get(reserveKey(r)) ?? 0,
      })).sort((a, b) => (s.mainsFirst ? Number(b.isMain) - Number(a.isMain) : 0) || b.bonus - a.bonus),
    })).sort((a, b) => b.reservers.length - a.reservers.length || a.item.name.localeCompare(b.item.name)),
  };
}

/**
 * Apprend le butin d'un bilan : chaque objet vu, par instance et boss. `previous` : objets du bilan remplacé
 * (un nouveau collage du même raid ne compte pas deux fois les mêmes objets).
 */
export async function learnLoot(db: Db, instance: string, loot: RaidLogLoot[], previous: RaidLogLoot[] = []) {
  const inst = instanceKey(instance);
  if (!inst) return;
  const already = new Set(previous.map(l => `${l.boss}:${l.itemId}`));
  const fresh = new Map<string, { boss: string; itemId: number }>();
  for (const l of loot) {
    const k = `${l.boss}:${l.itemId}`;
    if (!already.has(k)) fresh.set(k, { boss: l.boss.slice(0, 60), itemId: l.itemId });
  }
  for (const f of fresh.values()) {
    await db.insert(lootCatalog).values({ instance: inst, boss: f.boss, itemId: f.itemId })
      .onConflictDoUpdate({ target: [lootCatalog.instance, lootCatalog.boss, lootCatalog.itemId], set: { seen: sql`${lootCatalog.seen} + 1`, lastSeenAt: new Date() } });
  }
}
