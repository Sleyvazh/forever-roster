import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseCsv } from "../src/gamedata/csv";
import { extract, fillFromEra, readItems } from "../src/gamedata/extract";
import { isEraBuild, isForeverBuild, latestBuild, latestEraBuild, readDetailTables, readItemTables, readTables } from "../src/gamedata/source";
import { gameDataStatus, IMPORT_FORMAT, storeGameData } from "../src/gamedata/store";
import { eq } from "drizzle-orm";
import { gameMeta } from "../src/db/schema";
import { buildForeverTalents, buildSpellTexts } from "../src/gamedata/details";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/gamedata");
const ERA = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/gamedata-era");
let env: TestEnv;
beforeAll(async () => {
  env = await setup();
  const tables = await readTables(FIXTURES);
  const data = extract(tables);
  data.items = fillFromEra(data.items, readItems({ ...(await readItemTables(ERA)), ItemClass: tables.ItemClass, ItemSubClass: tables.ItemSubClass }, "era").items);
  const detail = await readDetailTables(FIXTURES);
  const talents = buildForeverTalents(detail, tables, buildSpellTexts({ ...detail, SpellEffect: tables.SpellEffect }));
  await storeGameData(env.app.ctx.db, { ...data, talents }, "1.60.1.70009", { eraBuild: "1.15.9.69722" });
});
afterAll(async () => { await env.close(); });

describe("import des tables du client", () => {
  it("base faite par un import d'avant : l'import de la nuit la refait", async () => {
    const { db } = env.app.ctx;
    expect((await gameDataStatus(db)).outdated).toBe(false);
    await db.delete(gameMeta).where(eq(gameMeta.key, "format")); // bases d'avant le 28/12/2026
    expect((await gameDataStatus(db)).outdated).toBe(true);
    await db.insert(gameMeta).values({ key: "format", value: String(IMPORT_FORMAT) });
  });

  it("lit un CSV avec guillemets, virgules et retours à la ligne", () => {
    expect(parseCsv('ID,Name\n1,"a, ""b""\nc"\r\n2,d\n')).toEqual([{ ID: "1", Name: 'a, "b"\nc' }, { ID: "2", Name: "d" }]);
  });

  it("reconnaît les versions de Forever et choisit la plus récente", async () => {
    expect(isForeverBuild("1.60.1.70009")).toBe(true);
    expect(isForeverBuild("1.15.9.69722")).toBe(false);
    const fake = (async () => Response.json({
      wow_classic_era: [{ version: "1.15.9.69722" }],
      wow_classic_beta: [{ version: "1.60.1.69913" }, { version: "1.60.1.70009" }],
      wow: [{ version: "12.0.1.66000" }],
    })) as unknown as typeof fetch;
    expect(await latestBuild(fake)).toEqual({ product: "wow_classic_beta", version: "1.60.1.70009" });
    // Une bêta régionale plus récente n'est prise que s'il n'y a rien d'autre
    const withCn = (async () => Response.json({ wow_cn_beta: [{ version: "1.60.1.70178" }], wow_classic_beta: [{ version: "1.60.1.70124" }] })) as unknown as typeof fetch;
    expect(await latestBuild(withCn)).toEqual({ product: "wow_classic_beta", version: "1.60.1.70124" });
    const onlyCn = (async () => Response.json({ wow_cn_beta: [{ version: "1.60.1.70178" }] })) as unknown as typeof fetch;
    expect(await latestBuild(onlyCn)).toEqual({ product: "wow_cn_beta", version: "1.60.1.70178" });
  });

  it("joint les recettes : produit, composants, patron, compétence requise", async () => {
    const { recipes, items } = extract(await readTables(FIXTURES));
    const byId = new Map(recipes.map(r => [r.spellId, r]));
    // Le rang du métier (sans effet ni composant) et les sorts de classe sont ignorés
    expect(byId.has(2108)).toBe(false);
    expect(byId.has(78)).toBe(false);
    expect(byId.get(2152)).toMatchObject({ createdItemId: 2304, fromItem: false, reqSkill: 1, category: "Materials", reagents: [{ id: 2318, n: 1 }] });
    // Seuil requis lu sur l'objet Patron
    expect(byId.get(19080)).toMatchObject({ taughtBy: [15090], fromItem: true, reqSkill: 285, reagents: [{ id: 8170, n: 20 }, { id: 2318, n: 4 }] });
    // Patron qui passe par un sort « apprendre » (effet 36)
    expect(byId.get(19100)).toMatchObject({ taughtBy: [15091], reqSkill: 90 });
    expect(byId.get(7418)).toMatchObject({ enchant: "+5 Health", skillLine: 333 });
    expect(items.find(i => i.id === 19019)).toMatchObject({ name: "Thunderfury, Blessed Blade of the Windseeker", quality: 5, kind: "Weapon · Sword" });
  });

  it("complète avec Classic Era les objets absents du client Forever", async () => {
    const tables = await readTables(FIXTURES);
    const forever = extract(tables).items;
    const era = readItems({ ...(await readItemTables(ERA)), ItemClass: tables.ItemClass, ItemSubClass: tables.ItemSubClass }, "era").items;
    const all = fillFromEra(forever, era);
    // Ajouté : absent de Forever, objet d'origine
    expect(all.find(i => i.id === 5404)).toMatchObject({ name: "Serpent's Shoulders", inventoryType: 3, kind: "Armor · Leather", origin: "era", reqLevel: 18 });
    // Jamais remplacé : l'objet Forever reste la référence
    expect(all.find(i => i.id === 2318)).toMatchObject({ name: "Light Leather", origin: "forever" });
    // Saison de la Découverte exclue
    expect(all.some(i => i.id === 211385)).toBe(false);
    expect(all).toHaveLength(forever.length + 1);

    expect(isEraBuild("1.15.9.69722")).toBe(true);
    expect(isEraBuild("1.60.1.70124")).toBe(false);
    const fake = (async () => Response.json({
      wow_classic_era: [{ version: "1.15.8.60000" }, { version: "1.15.9.69722" }],
      wow_classic_era_ptr: [{ version: "1.15.10.70000" }],
      wow_classic_beta: [{ version: "1.60.1.70124" }],
    })) as unknown as typeof fetch;
    expect(await latestEraBuild(fake)).toEqual({ product: "wow_classic_era", version: "1.15.9.69722" });
  });

  it("refuse une table dont la structure a changé", async () => {
    const t = await readTables(FIXTURES);
    t.SpellReagents = t.SpellReagents.map(({ Reagent_0: _, ...rest }) => rest);
    expect(() => extract(t)).toThrow(/SpellReagents.*Reagent_0/);
  });
});

describe("API données du jeu", () => {
  it("donne l'état de l'import et cherche un objet par emplacement", async () => {
    const { c } = await signedIn(env);
    expect((await c.get("/api/gamedata/status")).json()).toMatchObject({ build: "1.60.1.70009", recipes: 4, eraBuild: "1.15.9.69722", eraItems: 1 });
    const shoulders = (await c.get("/api/gamedata/items?q=serpent&slot=Shoulder")).json().items;
    expect(shoulders).toEqual([expect.objectContaining({ id: 5404, name: "Serpent's Shoulders", origin: "era" })]);
    const head = (await c.get("/api/gamedata/items?q=helm&slot=Head")).json().items;
    expect(head.map((i: { name: string }) => i.name)).toEqual(["Helm of Might"]);
    expect((await c.get("/api/gamedata/items?q=hat&slot=Legs")).json().items).toEqual([]);
    // Les jokers SQL sont traités comme du texte
    expect((await c.get("/api/gamedata/items?q=%25%25")).json().items).toEqual([]);
    expect((await c.get("/api/gamedata/items?q=a")).statusCode).toBe(400);
    // Tous les objets d'un emplacement (feuille d'équipement, 15/11) : sans texte, filtrés par niveau requis et qualité
    const all = (await c.get("/api/gamedata/items/slot?slot=Head")).json();
    expect(all.truncated).toBe(false);
    expect(all.items.map((i: { name: string }) => i.name)).toContain("Helm of Might");
    expect(all.items.find((i: { name: string }) => i.name === "Helm of Might")).toMatchObject({ id: 16866, classId: 4, subclassId: 4, reqLevel: 60, quality: 4, details: expect.any(Object) });
    expect(all.items.every((i: { inventoryType: number }) => i.inventoryType === 1)).toBe(true);
    const levels = all.items.map((i: { itemLevel: number }) => i.itemLevel);
    expect(levels).toEqual([...levels].sort((a: number, b: number) => b - a));
    expect((await c.get("/api/gamedata/items/slot?slot=Head&maxReq=50")).json().items.map((i: { name: string }) => i.name)).not.toContain("Helm of Might");
    expect((await c.get("/api/gamedata/items/slot?slot=Head&minQuality=5")).json().items).toEqual([]);
    expect((await c.get("/api/gamedata/items/slot?slot=Tete")).statusCode).toBe(400);
    expect((await c.get("/api/gamedata/items/slot?slot=Head&maxReq=99")).statusCode).toBe(400);
    const lw = (await c.get("/api/gamedata/professions/Leatherworking/recipes")).json();
    expect(lw.recipes.map((r: { spellId: number }) => r.spellId)).toEqual([2152, 19100, 19080]);
    expect(lw.items[15090].name).toBe("Pattern: Warbear Woolies");
    const batch = (await c.get("/api/gamedata/items/batch?ids=16866,19019,424242")).json().items;
    expect(Object.keys(batch).sort()).toEqual(["16866", "19019"]);
    expect(batch[16866]).toMatchObject({ name: "Helm of Might", quality: 4, itemLevel: 66 });
    expect((await c.get("/api/gamedata/items/batch?ids=1;DROP")).statusCode).toBe(400);
  });

  it("donne les arbres de talents de Forever comme le calculateur ForeverChanges", async () => {
    const { c } = await signedIn(env);
    const { talents } = (await c.get("/api/gamedata/talents/Druid")).json();
    type T = { tree: number; tier: number; col: number; maxRank: number; name: string; linkIndex: number; prereq: number | null };
    const grid = (tree: number) => Array.from({ length: 7 }, (_, tier) => [0, 1, 2, 3].map(col =>
      (talents as T[]).find(t => t.tree === tree && t.tier === tier && t.col === col)?.maxRank ?? 0).join(""));
    // Rangs max par palier (colonnes 0 à 3), relevés sur le calculateur pour Balance et Feral Combat
    expect(grid(0)).toEqual(["0550", "3222", "3010", "1550", "2130", "0500", "0100"]);
    expect(grid(1)).toEqual(["0550", "2323", "0212", "3132", "2103", "5050", "0100"]);
    // Ordre du lien : palier puis colonne ; 19 talents dans Feral (lien …-5520002123032213051-…)
    const feral = (talents as T[]).filter(t => t.tree === 1).sort((a, b) => a.linkIndex - b.linkIndex);
    expect(feral).toHaveLength(19);
    expect(feral.slice(0, 2).map(t => t.name)).toEqual(["Ferocity", "Heart of the Wild"]);
    expect((talents as T[]).some(t => t.prereq)).toBe(true);
    expect((await c.get("/api/gamedata/talents/Paladin")).json()).toEqual({ talents: [] });
    expect((await c.get("/api/gamedata/talents/Murloc")).statusCode).toBe(400);
  });

  it("exige une session", async () => {
    const { Client } = await import("./helpers");
    expect((await new Client(env).get("/api/gamedata/status")).statusCode).toBe(401);
  });
});

describe("patrons des persos et « qui crafte quoi »", () => {
  it("coche un patron, le limite aux métiers du perso et le montre au groupe", async () => {
    const lw = await signedIn(env, "Tanneur"), other = await signedIn(env, "Guildeux"), outsider = await signedIn(env, "Inconnu");
    const ch = (await lw.c.post("/api/characters", {
      name: "Tournicoti", professions: { prof1: { name: "Leatherworking", skill: 300 }, prof2: { name: "Skinning", skill: 300 }, cooking: 0, fishing: 0, firstAid: 0 },
    })).json().character;

    expect((await lw.c.put(`/api/characters/${ch.id}/recipes/19080`, { status: "known" })).statusCode).toBe(200);
    expect((await lw.c.put(`/api/characters/${ch.id}/recipes/19100`, { status: "wanted" })).statusCode).toBe(200);
    // Enchanting n'est pas un métier de ce perso : accepté (le métier peut être en cours d'enregistrement),
    // mais ignoré par l'onglet Artisans tant que le perso n'a pas ce métier ; recette inconnue ; statut invalide
    expect((await lw.c.put(`/api/characters/${ch.id}/recipes/7418`, { status: "known" })).statusCode).toBe(200);
    expect((await lw.c.put(`/api/characters/${ch.id}/recipes/999999`, { status: "known" })).statusCode).toBe(400);
    expect((await lw.c.put(`/api/characters/${ch.id}/recipes/19080`, { status: "maybe" })).statusCode).toBe(400);
    // Personne d'autre ne peut modifier ni lire hors groupe
    expect((await other.c.put(`/api/characters/${ch.id}/recipes/2152`, { status: "known" })).statusCode).toBe(404);
    expect((await outsider.c.get(`/api/characters/${ch.id}/recipes`)).statusCode).toBe(404);

    const g = (await lw.c.post("/api/groups", { name: "Artisans" })).json().group;
    const inv = (await lw.c.post(`/api/groups/${g.id}/invites`, { maxUses: 1, expiresInHours: 24 })).json().invite;
    await other.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });

    expect((await other.c.get(`/api/characters/${ch.id}/recipes`)).json().recipes).toHaveLength(3);
    const found = (await other.c.get(`/api/groups/${g.id}/crafters?q=woolies`)).json();
    expect(found.recipes).toHaveLength(1);
    expect(found.recipes[0]).toMatchObject({ spellId: 19080, item: { name: "Warbear Woolies", quality: 4 }, known: [{ name: "Tournicoti", owner: "Tanneur" }], wanted: [] });
    const wanted = (await other.c.get(`/api/groups/${g.id}/crafters?profession=Leatherworking`)).json().recipes.find((r: { spellId: number }) => r.spellId === 19100);
    expect(wanted.wanted).toHaveLength(1);
    // « Où l'obtenir » : recette, patron et artisans des groupes du joueur (pas pour un inconnu)
    expect((await other.c.get("/api/gamedata/items/batch?ids=15065,16866")).json().items).toMatchObject({ 15065: { crafted: true }, 16866: { crafted: false } });
    const src = (await other.c.get("/api/gamedata/items/15065/sources")).json();
    expect(src.crafted).toEqual([{
      spellId: 19080, recipe: "Warbear Woolies", profession: "Leatherworking", reqSkill: 285, trainer: false,
      patterns: [{ id: 15090, name: "Pattern: Warbear Woolies", quality: 3 }], crafters: [{ name: "Tournicoti", owner: "Tanneur", mine: false }], wanted: [],
    }]);
    expect((await lw.c.get("/api/gamedata/items/15065/sources")).json().crafted[0].crafters).toEqual([{ name: "Tournicoti", owner: "Tanneur", mine: true }]);
    expect((await outsider.c.get("/api/gamedata/items/15065/sources")).json().crafted[0].crafters).toEqual([]);
    expect((await other.c.get("/api/gamedata/items/16866/sources")).json()).toEqual({ crafted: [] });
    // Patron recherché : affiché dans « Où l'obtenir » (à qui le donner si on le trouve)
    expect((await other.c.get("/api/gamedata/items/4000/sources")).json().crafted[0]).toMatchObject({ crafters: [], wanted: [{ name: "Tournicoti", owner: "Tanneur", mine: false }] });
    expect((await outsider.c.get(`/api/groups/${g.id}/crafters`)).statusCode).toBe(404);
    expect((await other.c.get(`/api/groups/${g.id}/crafters?q=bracer`)).json().recipes).toEqual([]);
    // Changer de métier retire ses patrons de l'onglet Artisans
    await lw.c.patch(`/api/characters/${ch.id}`, { professions: { prof1: { name: "Enchanting", skill: 300 }, prof2: { name: "Skinning", skill: 300 }, cooking: 0, fishing: 0, firstAid: 0 } });
    expect((await other.c.get(`/api/groups/${g.id}/crafters?q=bracer`)).json().recipes).toHaveLength(1);
    expect((await other.c.get(`/api/groups/${g.id}/crafters?q=woolies`)).json().recipes).toEqual([]);
    await lw.c.patch(`/api/characters/${ch.id}`, { professions: { prof1: { name: "Leatherworking", skill: 300 }, prof2: { name: "Skinning", skill: 300 }, cooking: 0, fishing: 0, firstAid: 0 } });

    // Décocher supprime ; supprimer le perso nettoie ses patrons
    await lw.c.put(`/api/characters/${ch.id}/recipes/19100`, { status: null });
    expect((await lw.c.get(`/api/characters/${ch.id}/recipes`)).json().recipes).toEqual(expect.arrayContaining([{ spellId: 19080, status: "known", skillLine: 165 }]));
    await lw.c.del(`/api/characters/${ch.id}`);
    expect((await other.c.get(`/api/groups/${g.id}/crafters`)).json().recipes).toEqual([]);
  });

  it("donne à l'addon les raids à venir et les patrons suivis du groupe (FRG)", async () => {
    const lw = await signedIn(env, "Pelletier"), other = await signedIn(env, "Curieux"), outsider = await signedIn(env, "Passant");
    const ch = (await lw.c.post("/api/characters", {
      name: "Greta Coulé", race: "Tauren", cls: "Druid", spec1: "Feral Cat",
      professions: { prof1: { name: "Leatherworking", skill: 300 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 },
    })).json().character;
    await lw.c.put(`/api/characters/${ch.id}/recipes/19080`, { status: "wanted" });
    // BiS choisi dans la base, pas encore obtenu ; un autre déjà porté (ignoré)
    await lw.c.patch(`/api/characters/${ch.id}`, { gear: { Head: { bis: "Helm of Might", bisId: 16866 }, Legs: { cur: "Warbear Woolies", curId: 15065, bis: "Warbear Woolies", bisId: 15065 } } });
    const g = (await lw.c.post("/api/groups", { name: "Veilleurs" })).json().group;
    const inv = (await lw.c.post(`/api/groups/${g.id}/invites`, { maxUses: 1, expiresInHours: 24 })).json().invite;
    await other.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
    const soon = new Date(Date.now() + 86400e3).toISOString(), past = new Date(Date.now() - 7 * 86400e3).toISOString();
    const raid = (await lw.c.post(`/api/groups/${g.id}/raids`, { name: "Molten Core", scheduledAt: soon })).json().raid;
    await lw.c.post(`/api/groups/${g.id}/raids`, { name: "Ancien raid", scheduledAt: past });
    await lw.c.put(`/api/groups/${g.id}/raids/${raid.id}/signup`, { status: "present", characterId: ch.id });

    const mine = (await lw.c.get(`/api/groups/${g.id}/addon-export`)).json();
    const lines = mine.text.split("\n");
    expect(lines[0]).toMatch(new RegExp(`^FRG;1;${g.id};\\d+;Veilleurs$`));
    expect(lines).toContain(`R;${raid.id};${Math.floor(Date.parse(soon) / 1000)};Molten Core;present;Greta;journal`);
    expect(mine.text).not.toContain("Ancien raid");
    // Warbear Woolies : appris par le patron 15090, recherché par Greta (prénom seul)
    expect(lines).toContain("P;15090;Warbear Woolies;Greta;");
    expect(lines).toContain("B;16866;Greta");
    expect(mine.text).not.toContain("B;15065");
    // END compte les lignes R, P et B (les lignes S et O du lot C2 sont en plus, pour les anciens addons)
    expect(lines.at(-1)).toBe(`END;${lines.filter((l: string) => /^[RPB];/.test(l)).length}`);
    expect(lines).toContain("O;Greta");
    // Un autre membre : même patrons, sans inscription
    expect((await other.c.get(`/api/groups/${g.id}/addon-export`)).json().text).toContain(`R;${raid.id};${Math.floor(Date.parse(soon) / 1000)};Molten Core;;;journal`);
    expect((await outsider.c.get(`/api/groups/${g.id}/addon-export`)).statusCode).toBe(404);
    // Page Addon : tous mes groupes d'un coup
    const all = (await lw.c.get("/api/addon/export")).json();
    expect(all.groups).toEqual([{ name: "Veilleurs", raids: 1, patterns: 1, bis: 1 }]);
    expect(all.text.split("\n").slice(1)).toEqual(lines.slice(1));
    expect(all.text.startsWith(`FRG;1;${g.id};`)).toBe(true);
    expect((await outsider.c.get("/api/addon/export")).json()).toEqual({ text: "", groups: [] });
  });

  it("enregistre les patrons marqués « recherché » en jeu (par l'objet patron)", async () => {
    const { c } = await signedIn(env);
    const ch = (await c.post("/api/characters", {
      name: "Chercheuse", professions: { prof1: { name: "Leatherworking", skill: 300 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 },
    })).json().character;
    // 15090 enseigne Warbear Woolies (19080) ; 1 n'enseigne rien
    expect((await c.post(`/api/characters/${ch.id}/recipes/wanted`, { add: [15090, 1] })).json()).toEqual({ added: 1, removed: 0, unknown: 1 });
    expect((await c.get(`/api/characters/${ch.id}/recipes`)).json().recipes).toEqual([{ spellId: 19080, status: "wanted", skillLine: 165 }]);
    expect((await c.post(`/api/characters/${ch.id}/recipes/wanted`, { remove: [15090] })).json()).toMatchObject({ removed: 1 });
    expect((await c.get(`/api/characters/${ch.id}/recipes`)).json().recipes).toEqual([]);
    // Un patron connu n'est ni rétrogradé en « recherché » ni retiré
    await c.put(`/api/characters/${ch.id}/recipes/19080`, { status: "known" });
    await c.post(`/api/characters/${ch.id}/recipes/wanted`, { add: [15090] });
    await c.post(`/api/characters/${ch.id}/recipes/wanted`, { remove: [15090] });
    expect((await c.get(`/api/characters/${ch.id}/recipes`)).json().recipes).toEqual([{ spellId: 19080, status: "known", skillLine: 165 }]);
  });

  it("importe les patrons et les talents envoyés par l'addon", async () => {
    const { c } = await signedIn(env);
    const other = await signedIn(env);
    const ch = (await c.post("/api/characters", {
      name: "Addonnée", professions: { prof1: { name: "Leatherworking", skill: 300 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 },
    })).json().character;
    // 2152 par son sort, Warbear Woolies (19080) par l'objet fabriqué 15065, un identifiant inconnu
    const r = await c.post(`/api/characters/${ch.id}/recipes/import`, { spellIds: [2152], itemIds: [15065, 999999], professions: ["Leatherworking"] });
    expect(r.json()).toEqual({ known: 2, unknown: 1 });
    const mine = (await c.get(`/api/characters/${ch.id}/recipes`)).json().recipes.map((x: { spellId: number; status: string }) => [x.spellId, x.status]).sort();
    expect(mine).toEqual([[19080, "known"], [2152, "known"]]);
    expect((await other.c.post(`/api/characters/${ch.id}/recipes/import`, { spellIds: [2152] })).statusCode).toBe(404);
    const nodes = [{ id: 101, rank: 5, max: 5, x: 1200, y: 600, spell: 16934, sub: 0, tree: 7 }];
    expect((await c.patch(`/api/characters/${ch.id}`, { talentNodes: nodes })).json().character.talentNodes).toEqual(nodes);
    expect((await c.patch(`/api/characters/${ch.id}`, { talentNodes: [{ id: -1 }] })).statusCode).toBe(400);
    // Date de dernière synchro avec l'addon
    expect(ch.addonSyncedAt).toBeNull();
    const synced = (await c.patch(`/api/characters/${ch.id}`, { addonSynced: true })).json().character;
    expect(Date.now() - Date.parse(synced.addonSyncedAt)).toBeLessThan(60_000);
    expect((await c.patch(`/api/characters/${ch.id}`, { addonSynced: false })).statusCode).toBe(400);
  });

  it("patrons de l'addon : un métier que le perso n'a pas est ignoré ; un nouveau relevé du métier remplace l'ancien", async () => {
    const { c } = await signedIn(env);
    const ch = (await c.post("/api/characters", {
      name: "Remplacée", professions: { prof1: { name: "Leatherworking", skill: 300 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 },
    })).json().character;
    const mine = async () => (await c.get(`/api/characters/${ch.id}/recipes`)).json().recipes.map((x: { spellId: number; status: string }) => `${x.spellId}:${x.status}`).sort();
    // 7418 : Enchantement (relevé dans la fenêtre d'un autre) ; le perso est seulement travailleur du cuir : ignoré, pas « inconnu »
    expect((await c.post(`/api/characters/${ch.id}/recipes/import`, { spellIds: [2152, 19100, 7418], professions: ["Leatherworking"] })).json()).toEqual({ known: 2, unknown: 0 });
    expect(await mine()).toEqual(["19100:known", "2152:known"]);
    // Recherché en jeu, puis nouveau relevé du Travail du cuir : 19100 n'y est plus (relevé à tort), le recherché reste
    await c.post(`/api/characters/${ch.id}/recipes/wanted`, { add: [15090] });
    expect((await c.post(`/api/characters/${ch.id}/recipes/import`, { spellIds: [2152], professions: ["Leatherworking"] })).json()).toEqual({ known: 1, unknown: 0 });
    expect(await mine()).toEqual(["19080:wanted", "2152:known"]);
    // Sans patron d'un métier dans le relevé, ce métier ne bouge pas
    expect((await c.post(`/api/characters/${ch.id}/recipes/import`, { spellIds: [], professions: ["Leatherworking"] })).json()).toEqual({ known: 0, unknown: 0 });
    expect(await mine()).toEqual(["19080:wanted", "2152:known"]);
    // Deux métiers : le relevé du Travail du cuir ne touche pas à l'Enchantement
    const both = (await c.post("/api/characters", {
      name: "Deuxmetiers", professions: { prof1: { name: "Leatherworking", skill: 300 }, prof2: { name: "Enchanting", skill: 300 }, cooking: 0, fishing: 0, firstAid: 0 },
    })).json().character;
    await c.post(`/api/characters/${both.id}/recipes/import`, { spellIds: [2152, 19100, 7418], professions: ["Leatherworking", "Enchanting"] });
    await c.post(`/api/characters/${both.id}/recipes/import`, { spellIds: [2152], professions: ["Leatherworking", "Enchanting"] });
    expect((await c.get(`/api/characters/${both.id}/recipes`)).json().recipes.map((x: { spellId: number }) => x.spellId).sort()).toEqual([2152, 7418]);
  });

  it("enregistre l'objet choisi dans la base pour l'équipement", async () => {
    const { c } = await signedIn(env);
    const ch = (await c.post("/api/characters", { name: "Stuff" })).json().character;
    const r = await c.patch(`/api/characters/${ch.id}`, { gear: { Head: { cur: "Helm of Might", curId: 16866, q: 4, bis: "Helm of Might", bisId: 16866, bisQ: 4 } } });
    expect(r.statusCode).toBe(200);
    expect(r.json().character.gear.Head.curId).toBe(16866);
    // Progression affichée au survol dans la compo
    const g = (await c.post("/api/groups", { name: "Stuffés" })).json().group;
    await c.put(`/api/groups/${g.id}/characters/${ch.id}`, { assigned: true });
    const list = (await c.get(`/api/groups/${g.id}/characters`)).json().characters;
    expect(list[0].gearStats).toEqual({ ilvl: 66, filled: 1, got: 0, bis: 1, total: 17 });
  });
});
