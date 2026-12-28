import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, groupCharacters, groupMembers, groups, raidLogs, raids } from "../db/schema";
import { logKey } from "./log-names";

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;

/**
 * Suivi des consommables par l'addon (allègement du 08/12/2026) : un réglage de la guilde, coupé d'office
 * (groups.consumables_tracking), et l'accord de chaque membre (group_members.consumables_consent : true accepte, false
 * refuse, null pas encore répondu). Une quantité n'est gardée que pour un perso rangé dans une guilde où le suivi est
 * allumé, et dont le joueur y a accepté ; tout le reste est écarté, même s'il vient d'un ancien addon.
 */

/** Le suivi est-il allumé dans cette guilde ? */
export async function trackingOf(db: Tx, groupId: string): Promise<boolean> {
  const [g] = await db.select({ on: groups.consumablesTracking }).from(groups).where(eq(groups.id, groupId));
  return !!g?.on;
}

/** Persos rangés dans la guilde dont le joueur a accepté (rien si le suivi est coupé), triés par nom. */
export async function sharingCharacters(db: Tx, groupId: string): Promise<{ id: string; name: string; userId: string }[]> {
  if (!(await trackingOf(db, groupId))) return [];
  return db.select({ id: characters.id, name: characters.name, userId: characters.userId }).from(groupCharacters)
    .innerJoin(characters, eq(characters.id, groupCharacters.characterId))
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, groupCharacters.groupId), eq(groupMembers.userId, groupCharacters.userId)))
    .where(and(eq(groupCharacters.groupId, groupId), eq(groupMembers.consumablesConsent, true)))
    .orderBy(characters.name);
}

/** Les quantités comptées de ce perso peuvent-elles être gardées (rangé dans une guilde au suivi allumé, joueur d'accord) ? */
export async function mayStoreCounts(db: Tx, characterId: string): Promise<boolean> {
  const [row] = await db.select({ id: groupCharacters.groupId }).from(groupCharacters)
    .innerJoin(groups, eq(groups.id, groupCharacters.groupId))
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, groupCharacters.groupId), eq(groupMembers.userId, groupCharacters.userId)))
    .where(and(eq(groupCharacters.characterId, characterId), eq(groups.consumablesTracking, true), eq(groupMembers.consumablesConsent, true)))
    .limit(1);
  return !!row;
}

/**
 * Efface ce qui a été compté dans la guilde : quantités des persos qui y sont rangés (ceux d'un joueur, ou de tous) et
 * leurs entrées dans les appels en raid des bilans de ses raids (tous les appels quand userId est absent).
 */
export async function clearCounts(db: Tx, groupId: string, userId?: string) {
  const chars = await db.select({ id: characters.id, name: characters.name }).from(groupCharacters)
    .innerJoin(characters, eq(characters.id, groupCharacters.characterId))
    .where(and(eq(groupCharacters.groupId, groupId), ...(userId ? [eq(groupCharacters.userId, userId)] : [])));
  if (chars.length) {
    await db.update(characters).set({ consumables: {}, consumablesAt: null }).where(inArray(characters.id, chars.map(c => c.id)));
  }
  const raidIds = (await db.select({ id: raids.id }).from(raids).where(eq(raids.groupId, groupId))).map(r => r.id);
  if (!raidIds.length) return;
  if (!userId) {
    await db.update(raidLogs).set({ consumableCall: null }).where(and(inArray(raidLogs.raidId, raidIds), isNotNull(raidLogs.consumableCall)));
    return;
  }
  const names = new Set(chars.map(c => logKey("forever", c.name)));
  if (!names.size) return;
  const logs = await db.select({ raidId: raidLogs.raidId, comp: raidLogs.comp, call: raidLogs.consumableCall }).from(raidLogs)
    .where(and(inArray(raidLogs.raidId, raidIds), isNotNull(raidLogs.consumableCall)));
  for (const l of logs) {
    const counts = l.call!.counts.filter(c => !names.has(logKey("forever", c.name)));
    if (counts.length !== l.call!.counts.length) {
      await db.update(raidLogs).set({ consumableCall: { ...l.call!, counts } }).where(and(eq(raidLogs.raidId, l.raidId), eq(raidLogs.comp, l.comp)));
    }
  }
}

/** Appel en raid d'un bilan, réduit aux joueurs d'accord de la guilde ; undefined si le suivi est coupé (rien n'est gardé). */
export async function filterCall<T extends { counts: { name: string }[] }>(db: Tx, groupId: string, call: T): Promise<T | undefined> {
  if (!(await trackingOf(db, groupId))) return undefined;
  const ok = new Set((await sharingCharacters(db, groupId)).map(c => logKey("forever", c.name)));
  return { ...call, counts: call.counts.filter(c => ok.has(logKey("forever", c.name))) };
}
