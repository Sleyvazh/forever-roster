import { gameName, type PvpExport, type PvpSummary, pvpTally } from "@forever/game-data";
import { and, desc, eq, getTableColumns, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { characterPvp, characterPvpGames, characters, groupCharacters, groupMembers, groups } from "../db/schema";

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;

/**
 * Suivi JcJ (addon 1.14.0, 01/01/2027) : il vit dans la Taverne. Un officier l'ouvre pour la guilde (groups.pvp_enabled),
 * chaque joueur l'active pour lui (group_members.pvp_since) et choisit de montrer ses persos à la guilde (pvp_visible).
 * Rien n'est gardé pour un perso sans ces deux accords ; arrêter efface tout. Un perso est rangé dans une seule guilde.
 * Taverne coupée : rien n'est montré, envoyé ni reçu, mais rien n'est effacé.
 */

/** Parties gardées par perso, les plus récentes. */
export const PVP_KEEP_GAMES = 2000;
/** Parties rendues avec la fiche. */
export const PVP_SHOWN_GAMES = 200;

/** Guilde du perso, et où en est son suivi. */
export async function trackingOfCharacter(db: Tx, characterId: string) {
  const [row] = await db.select({
    groupId: groups.id, group: groups.name, open: sql<boolean>`${groups.tavernEnabled} and ${groups.pvpEnabled}`,
    since: groupMembers.pvpSince, visible: groupMembers.pvpVisible,
  }).from(groupCharacters)
    .innerJoin(groups, eq(groups.id, groupCharacters.groupId))
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, groupCharacters.groupId), eq(groupMembers.userId, groupCharacters.userId)))
    .where(eq(groupCharacters.characterId, characterId));
  return row ?? null;
}

/** Persos dont le joueur a activé le suivi, pour la ligne PV de l'addon ; null tant que le JcJ est fermé (ou la Taverne coupée). */
export async function pvpPlayers(db: Tx, groupId: string): Promise<{ name: string; since: number }[] | null> {
  const [g] = await db.select({ tavern: groups.tavernEnabled, pvp: groups.pvpEnabled }).from(groups).where(eq(groups.id, groupId));
  if (!g?.tavern || !g.pvp) return null;
  const rows = await db.select({ name: characters.name, since: groupMembers.pvpSince }).from(groupCharacters)
    .innerJoin(characters, eq(characters.id, groupCharacters.characterId))
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, groupCharacters.groupId), eq(groupMembers.userId, groupCharacters.userId)))
    .where(and(eq(groupCharacters.groupId, groupId), isNotNull(groupMembers.pvpSince)))
    .orderBy(characters.name);
  return rows.map(r => ({ name: gameName(r.name), since: Math.floor(r.since!.getTime() / 1000) }));
}

/** Range ce que l'addon a envoyé pour ce perso, si son joueur a activé le suivi ; renvoie le nombre de nouvelles parties. */
export async function applyPvp(db: Db, characterId: string, d: PvpExport): Promise<number> {
  if (!d.summary && !d.games.length) return 0;
  return db.transaction(async tx => {
    // Appartenance verrouillée : « Arrêter » passe avant (rien n'est gardé) ou après (tout est effacé), jamais au milieu
    const [gc] = await tx.select({ g: groupCharacters.groupId, u: groupCharacters.userId }).from(groupCharacters).where(eq(groupCharacters.characterId, characterId));
    if (!gc) return 0;
    await tx.select({ u: groupMembers.userId }).from(groupMembers).where(and(eq(groupMembers.groupId, gc.g), eq(groupMembers.userId, gc.u))).for("update");
    const t = await trackingOfCharacter(tx, characterId);
    if (!t?.open || !t.since) return 0;
    if (d.summary) {
      const { season, ...s } = d.summary;
      const values = { ...s, updatedAt: new Date() };
      await tx.insert(characterPvp).values({ characterId, season, ...values })
        .onConflictDoUpdate({ target: [characterPvp.characterId, characterPvp.season], set: values });
    }
    if (!d.games.length) return 0;
    const added = await tx.insert(characterPvpGames).values(d.games.map(g => ({ characterId, ...g }))).onConflictDoNothing().returning({ at: characterPvpGames.at });
    const [limit] = await tx.select({ at: characterPvpGames.at }).from(characterPvpGames).where(eq(characterPvpGames.characterId, characterId))
      .orderBy(desc(characterPvpGames.at)).offset(PVP_KEEP_GAMES).limit(1);
    if (limit) await tx.delete(characterPvpGames).where(and(eq(characterPvpGames.characterId, characterId), sql`${characterPvpGames.at} <= ${limit.at}`));
    return added.length;
  });
}

/** Efface tout ce que le site a gardé pour ces persos. */
export async function clearPvp(db: Tx, characterIds: string[]) {
  if (!characterIds.length) return;
  await db.delete(characterPvp).where(inArray(characterPvp.characterId, characterIds));
  await db.delete(characterPvpGames).where(inArray(characterPvpGames.characterId, characterIds));
}

const guildCharacters = async (db: Tx, groupId: string, userId?: string) =>
  (await db.select({ id: groupCharacters.characterId }).from(groupCharacters)
    .where(and(eq(groupCharacters.groupId, groupId), ...(userId ? [eq(groupCharacters.userId, userId)] : [])))).map(r => r.id);

/** Officier : ouvrir ou fermer le JcJ de la guilde. Fermer retire les activations et efface les parties. False si rien n'a changé. */
export async function setPvp(db: Db, groupId: string, open: boolean): Promise<boolean> {
  return db.transaction(async tx => {
    const [g] = await tx.select({ on: groups.pvpEnabled }).from(groups).where(eq(groups.id, groupId)).for("update");
    if (!g || g.on === open) return false;
    await tx.update(groups).set({ pvpEnabled: open }).where(eq(groups.id, groupId));
    if (!open) {
      await tx.update(groupMembers).set({ pvpSince: null, pvpVisible: false }).where(eq(groupMembers.groupId, groupId));
      await clearPvp(tx, await guildCharacters(tx, groupId));
    }
    return true;
  });
}

/** Joueur : activer, arrêter (tout est effacé), montrer ou cacher ses persos à la guilde. Renvoie true si le suivi a été activé ou arrêté. */
export async function setMyPvp(db: Db, groupId: string, userId: string, set: { on?: boolean; visible?: boolean }, now = new Date()): Promise<boolean> {
  return db.transaction(async tx => {
    const mine = and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId));
    const [m] = await tx.select({ since: groupMembers.pvpSince }).from(groupMembers).where(mine).for("update");
    if (!m) return false;
    const changed = set.on !== undefined && set.on !== !!m.since;
    const on = set.on ?? !!m.since;
    await tx.update(groupMembers).set({
      ...(changed && { pvpSince: on ? now : null }),
      // Arrêté : plus rien à montrer, et une prochaine activation repart cachée
      ...(!on ? { pvpVisible: false } : set.visible !== undefined && { pvpVisible: set.visible }),
    }).where(mine);
    if (changed && !on) await clearPvp(tx, await guildCharacters(tx, groupId, userId));
    return changed;
  });
}

const toSummary = (r: typeof characterPvp.$inferSelect): PvpSummary =>
  ({ season: r.season, level: r.level, total: r.total, cap: r.cap, max: r.max, steps: r.steps, ups: r.ups, left: r.left, maps: r.maps, names: r.names });

/** Résumé de la dernière saison de chaque perso. */
async function latest(db: Tx, characterIds: string[]) {
  const out = new Map<string, typeof characterPvp.$inferSelect>();
  if (!characterIds.length) return out;
  for (const r of await db.select().from(characterPvp).where(inArray(characterPvp.characterId, characterIds)).orderBy(desc(characterPvp.season))) {
    if (!out.has(r.characterId)) out.set(r.characterId, r);
  }
  return out;
}

/** Page JcJ de la Taverne : réglage de la guilde, le mien, et les persos montrés à la guilde, du plus haut rang au plus bas. */
export async function pvpPage(db: Tx, groupId: string, userId: string, role: string) {
  const [g] = await db.select({ tavern: groups.tavernEnabled, open: groups.pvpEnabled }).from(groups).where(eq(groups.id, groupId));
  const [me] = await db.select({ since: groupMembers.pvpSince, visible: groupMembers.pvpVisible }).from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  const tavern = !!g?.tavern, open = tavern && !!g?.open, canManage = role !== "member";
  if (!open) return { tavern, open, canManage, me: { on: false, visible: false, lastSync: null }, characters: [] };

  const shown = await db.select({ id: characters.id, name: characters.name, cls: characters.cls, race: characters.race, userId: characters.userId }).from(groupCharacters)
    .innerJoin(characters, eq(characters.id, groupCharacters.characterId))
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, groupCharacters.groupId), eq(groupMembers.userId, groupCharacters.userId)))
    .where(and(eq(groupCharacters.groupId, groupId), isNotNull(groupMembers.pvpSince), eq(groupMembers.pvpVisible, true)));
  const own = me?.since ? await latest(db, await guildCharacters(db, groupId, userId)) : new Map<string, typeof characterPvp.$inferSelect>();
  const last = Math.max(0, ...[...own.values()].map(r => r.updatedAt.getTime()));
  const rows = await latest(db, shown.map(c => c.id));
  return {
    tavern, open, canManage,
    me: { on: !!me?.since, visible: !!me?.visible, lastSync: last ? new Date(last).toISOString() : null },
    characters: shown.flatMap(c => {
      const r = rows.get(c.id);
      if (!r) return [];
      const { w, l } = pvpTally(r.maps);
      return [{ id: c.id, name: c.name, cls: c.cls, race: c.race, mine: c.userId === userId, level: r.level, total: r.total, steps: r.steps, wins: w, losses: l }];
    }).sort((a, b) => b.level - a.level || b.total - a.total || a.name.localeCompare(b.name)),
  };
}

/** Suivi d'un perso : complet pour son joueur ; pour les autres, seulement s'il est montré à la guilde (sinon : comme s'il n'existait pas). */
export async function characterPvpView(db: Tx, characterId: string, mine: boolean) {
  const t = await trackingOfCharacter(db, characterId);
  const on = !!t?.open && !!t.since;
  const base = { group: mine && t ? { id: t.groupId, name: t.group } : null, open: mine && !!t?.open, on: mine && on, visible: mine && !!t?.visible, lastSync: null as string | null, summary: null as PvpSummary | null, games: [] as Omit<typeof characterPvpGames.$inferSelect, "characterId">[] };
  if (!on || !(mine || t.visible)) return base;
  const row = (await latest(db, [characterId])).get(characterId);
  if (!row) return base;
  const { characterId: _, ...cols } = getTableColumns(characterPvpGames);
  const games = await db.select(cols).from(characterPvpGames).where(and(eq(characterPvpGames.characterId, characterId), eq(characterPvpGames.season, row.season)))
    .orderBy(desc(characterPvpGames.at)).limit(PVP_SHOWN_GAMES);
  return { ...base, on: true, lastSync: row.updatedAt.toISOString(), summary: toSummary(row), games };
}

/** Purge de l'heure : persos qui ne sont plus suivis (sortis de la guilde, joueur parti, fiche changée de main). Renvoie le nombre de persos vidés. */
export async function purgeOrphanPvp(db: Db): Promise<number> {
  const r = await db.execute(sql`
    WITH kept AS (
      SELECT gc.character_id FROM group_characters gc
        JOIN groups g ON g.id = gc.group_id AND g.pvp_enabled
        JOIN group_members m ON m.group_id = gc.group_id AND m.user_id = gc.user_id AND m.pvp_since IS NOT NULL
    ), a AS (
      DELETE FROM character_pvp p WHERE NOT EXISTS (SELECT 1 FROM kept k WHERE k.character_id = p.character_id) RETURNING p.character_id
    ), b AS (
      DELETE FROM character_pvp_games p WHERE NOT EXISTS (SELECT 1 FROM kept k WHERE k.character_id = p.character_id) RETURNING p.character_id
    )
    SELECT count(DISTINCT character_id)::int AS n FROM (SELECT character_id FROM a UNION ALL SELECT character_id FROM b) x`);
  return (r.rows[0] as { n: number } | undefined)?.n ?? 0;
}
