import { BIS_SOURCE_BY_NAME, BIS_SOURCE_SEED, catalogPlace, classBit, itemFaction, RAID_ITEMS_WEB, raidSource, tierSource, type BisItem, type BisProfile, type BisSource, type RaidItemWeb } from "@forever/game-data";
import { inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { lootCatalog } from "../db/schema";

/**
 * Provenance d'un objet, à un seul endroit (module BiS et ligne V du FRG) : correction d'admin, puis tables relevées par
 * numéro (graines, butin des nouveaux raids, pièces du Tier 1), puis table par nom, puis catalogue appris par les bilans
 * de nos raids, puis données du jeu (`autoSource`, dans la route du module BiS).
 */

/** Tables relevées : graine par numéro, butin des raids, jeton du Tier 1, puis par nom (si l'objet gagne son nom). */
export function staticSource(item: { id: number; name: string; inventoryType: number }, nameWinner: boolean): BisSource | undefined {
  return BIS_SOURCE_SEED[item.id] ?? raidSource(item.id) ?? tierSource(item.id, item.inventoryType)
    ?? (nameWinner ? BIS_SOURCE_BY_NAME[item.name] : undefined);
}

/**
 * Objet qui a sa provenance par numéro : il ne concourt pas pour la provenance par nom (« Grovekeeper Kilt » du Tier 1
 * de raid ne prend pas celle de la pièce de Travail du cuir du même nom).
 */
export function hasNumberedSource(id: number, inventoryType: number): boolean {
  return !!(BIS_SOURCE_SEED[id] ?? raidSource(id) ?? tierSource(id, inventoryType));
}

/**
 * Provenance apprise par les bilans des raids (`loot_catalog`, tous les groupes du site, texte venu de l'addon) : seulement
 * un raid connu, et le boss seulement s'il est l'un des siens (`catalogPlace` : un bilan forgé n'affiche jamais de texte
 * libre). Par objet : un boss nommé avant le trash, puis le plus vu, puis le plus récent, puis le nom (résultat stable).
 */
export async function catalogSources(db: Db, itemIds: number[]): Promise<Map<number, BisSource>> {
  const out = new Map<number, BisSource>();
  if (!itemIds.length) return out;
  const rows = await db.select({ instance: lootCatalog.instance, boss: lootCatalog.boss, itemId: lootCatalog.itemId, seen: lootCatalog.seen, lastSeenAt: lootCatalog.lastSeenAt })
    .from(lootCatalog).where(inArray(lootCatalog.itemId, itemIds));
  type Cand = { itemId: number; where: string; npc?: string; seen: number; at: number };
  const better = (a: Cand, b: Cand) =>
    (a.npc ? 1 : 0) - (b.npc ? 1 : 0) || a.seen - b.seen || a.at - b.at || (b.npc ?? "").localeCompare(a.npc ?? "") || b.where.localeCompare(a.where);
  const best = new Map<number, Cand>();
  for (const r of rows) {
    const place = catalogPlace(r.instance, r.boss);
    if (!place) continue;
    const cand: Cand = { itemId: r.itemId, ...place, seen: r.seen, at: r.lastSeenAt.getTime() };
    const cur = best.get(r.itemId);
    if (!cur || better(cand, cur) > 0) best.set(r.itemId, cand);
  }
  for (const [id, c] of best) out.set(id, { kind: "raid", where: c.where, ...(c.npc ? { npc: c.npc } : {}), from: "catalog" });
  return out;
}

/**
 * Objet que la spé peut viser : la règle du filtre SQL de la route du module BiS (armure hors relique de ses types,
 * relique de son type, armes de ses types ; qualité Inhabituel et plus ; niveau requis 40 à 60, ou plus bas avec un
 * niveau d'objet de 50 et plus).
 */
export function profileMatches(p: BisProfile, it: Pick<BisItem, "classId" | "subclassId" | "inventoryType" | "quality" | "reqLevel" | "itemLevel"> & { details?: BisItem["details"] }): boolean {
  const armor = it.classId === 4 && it.inventoryType !== 28 && p.armor.includes(it.subclassId);
  const relic = p.relic !== undefined && it.classId === 4 && it.inventoryType === 28 && it.subclassId === p.relic;
  const weapon = it.classId === 2 && p.weapons.includes(it.subclassId);
  const level = (it.reqLevel >= 40 && it.reqLevel <= 60) || (it.reqLevel < 40 && it.itemLevel >= 50);
  return (armor || relic || weapon) && it.quality >= 2 && level && !(it.details?.classes && !(it.details.classes & classBit(p.cls)));
}

/**
 * Objets « à confirmer » (stats lues sur un site externe) que la spé peut viser et qu'aucune base n'a : `inBase` donne
 * les numéros déjà dans `game_items` (la base l'emporte). Pas de correction d'admin sur eux : ils ne sont pas dans la base.
 */
export function webItemsFor(p: BisProfile, inBase: Set<number>, list: RaidItemWeb[] = RAID_ITEMS_WEB): BisItem[] {
  return list.filter(i => !inBase.has(i.id) && profileMatches(p, i)).map(i => {
    const src = staticSource(i, false);
    return {
      id: i.id, name: i.name, quality: i.quality, itemLevel: i.itemLevel, reqLevel: i.reqLevel, kind: i.kind, classId: i.classId, subclassId: i.subclassId,
      inventoryType: i.inventoryType, details: i.details, faction: itemFaction(i.name, i.details.races), pvpRank: i.details.pvpRank ?? 0, seen: false,
      source: src ? { ...src, from: "seed" as const } : null, unobtainable: false, web: { site: i.site, ref: i.ref },
    };
  });
}
