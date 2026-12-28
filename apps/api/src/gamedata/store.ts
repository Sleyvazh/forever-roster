import { count, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { characterRecipes, gameItems, gameMeta, gameRecipes, gameTalents } from "../db/schema";
import type { ItemRow, RecipeRow } from "./extract";
import type { TalentRow } from "./details";

const chunk = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/**
 * Version de ce que l'import calcule. À augmenter quand il lit ou calcule autre chose (`details.ts`, `extract.ts`) : l'import de
 * la nuit refait alors la base, même sans correctif ni nouvelle version du client. 2 : classes autorisées, DPS à distance.
 */
export const IMPORT_FORMAT = 2;

/** Remplace le contenu des tables du jeu en une seule transaction : l'application ne voit jamais une base à moitié importée. */
export async function storeGameData(db: Db, data: { items: ItemRow[]; recipes: RecipeRow[]; talents?: TalentRow[] }, build: string,
  extra: { eraBuild?: string | null; cacheBuild?: string | null; cacheItems?: number; replacedRecipes?: Map<number, number>; hotfixesAt?: Date } = {}) {
  await db.transaction(async tx => {
    // Patrons cochés sur une recette écartée comme doublon : reportés sur celle qui la remplace
    for (const [from, to] of extra.replacedRecipes ?? []) {
      await tx.execute(sql`INSERT INTO character_recipes (character_id, spell_id, status, updated_at)
        SELECT character_id, ${to}, status, updated_at FROM character_recipes WHERE spell_id = ${from}
        ON CONFLICT (character_id, spell_id) DO NOTHING`);
      await tx.delete(characterRecipes).where(eq(characterRecipes.spellId, from));
    }
    await tx.delete(gameItems);
    const rows = data.items.map(i => ({
      id: i.id, name: i.name, quality: i.quality, itemLevel: i.itemLevel, reqLevel: i.reqLevel, classId: i.classId, subclassId: i.subclassId,
      inventoryType: i.inventoryType, kind: i.kind, origin: i.origin, details: i.details ?? {},
    }));
    for (const part of chunk(rows, 1000)) await tx.insert(gameItems).values(part);
    await tx.delete(gameRecipes);
    for (const part of chunk(data.recipes, 1000)) await tx.insert(gameRecipes).values(part);
    // Talents : remplacés seulement si l'import les a lus (sinon on garde ceux déjà en base)
    if (data.talents?.length) {
      await tx.delete(gameTalents);
      for (const part of chunk(data.talents.map(({ id, cls, tree, tier, col, linkIndex, maxRank, name, spellId, icon, iconId, prereq, description }) =>
        ({ id, cls, tree, tier, col, linkIndex, maxRank, name, spellId, icon: icon ?? null, iconId, prereq, description })), 500)) await tx.insert(gameTalents).values(part);
    }
    const eraItems = data.items.filter(i => i.origin === "era").length;
    const meta = {
      build, importedAt: new Date().toISOString(), source: "wago.tools", eraBuild: extra.eraBuild ?? "", eraItems: String(eraItems),
      cacheBuild: extra.cacheBuild ?? "", cacheItems: String(extra.cacheItems ?? 0),
      // Correctifs gardés par le site lus jusqu'à cette heure (début de l'import) : ceux arrivés après seront pour le suivant
      hotfixesAt: (extra.hotfixesAt ?? new Date()).toISOString(), format: String(IMPORT_FORMAT),
    };
    for (const [key, value] of Object.entries(meta)) {
      await tx.insert(gameMeta).values({ key, value }).onConflictDoUpdate({ target: gameMeta.key, set: { value: sql`excluded.value` } });
    }
  });
}

export async function gameDataStatus(db: Db) {
  const meta = Object.fromEntries((await db.select().from(gameMeta)).map(r => [r.key, r.value]));
  const [[items], [recipes]] = await Promise.all([db.select({ n: count() }).from(gameItems), db.select({ n: count() }).from(gameRecipes)]);
  return {
    build: meta.build ?? null, importedAt: meta.importedAt ?? null, items: items?.n ?? 0, recipes: recipes?.n ?? 0,
    eraBuild: meta.eraBuild || null, eraItems: Number(meta.eraItems ?? 0),
    cacheBuild: meta.cacheBuild || null, cacheItems: Number(meta.cacheItems ?? 0),
    hotfixesAt: meta.hotfixesAt || meta.importedAt || null,
    /** Base calculée par un import d'avant : à refaire. */
    outdated: Number(meta.format ?? 1) < IMPORT_FORMAT,
  };
}
