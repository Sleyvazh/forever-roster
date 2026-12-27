import { eq, inArray } from "drizzle-orm";
import { BIS_PROFILES, RAID_ITEMS_WEB } from "@forever/game-data";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { webItemsFor } from "../src/lib/bis-sources";
import { gameHotfixes, gameItems, gameRecipes, groupMembers, itemOverrides, lootCatalog, users } from "../src/db/schema";
import { TABLE_HASH } from "../src/gamedata/dbcache";
import { setup, signedIn, type TestEnv } from "./helpers";

/**
 * Module BiS (lot BiS-1) : objets candidats d'une spé, poids (défaut, guilde, joueur), corrections d'un admin du site.
 */
let env: TestEnv;
beforeAll(async () => {
  env = await setup();
  const db = env.app.ctx.db;
  const base = { quality: 3, itemLevel: 60, reqLevel: 55, kind: "", origin: "forever" as const };
  await db.insert(gameItems).values([
    // Cuir vu en jeu
    { ...base, id: 13404, name: "Mask of the Unforgiven", classId: 4, subclassId: 2, inventoryType: 1, details: { stats: [[7, 13], [32, 14], [31, 20]] } },
    // Jamais vu, sans source : sort des BiS (raid Classic)
    { ...base, id: 21693, name: "Guise of the Devourer", quality: 4, classId: 4, subclassId: 2, inventoryType: 1, details: { stats: [[3, 19]] } },
    // Graine web (Alterac exalté)
    { ...base, id: 19325, name: "Don Julio's Band", quality: 4, classId: 4, subclassId: 0, inventoryType: 11, details: { stats: [[31, 10]] } },
    // Fabriqué (recette) mais jamais vu : provenance « auto », pas obtenable à elle seule
    { ...base, id: 3, name: "Crafted Pants", classId: 4, subclassId: 2, inventoryType: 7, details: { stats: [[38, 46]] } },
    // JcJ : faction lue dans le nom
    { ...base, id: 16564, name: "General's Leather Legguards", quality: 4, classId: 4, subclassId: 2, inventoryType: 7, details: { pvpRank: 12, stats: [[3, 20]] } },
    // Plaques : jamais pour un Druide ; arme d'hast : oui, sur Forever (10/12/2026)
    { ...base, id: 1, name: "Plate Helm", classId: 4, subclassId: 4, inventoryType: 1, details: {} },
    { ...base, id: 19167, name: "Blackfury", classId: 2, subclassId: 6, inventoryType: 17, details: {} },
    // Idole (relique 8) et masse à deux mains
    { ...base, id: 220606, name: "Idol of the Dream", classId: 4, subclassId: 8, inventoryType: 28, details: { effects: [{ trigger: 1, text: "Rip +2 s." }] } },
    { ...base, id: 12796, name: "Hammer of the Titans", classId: 2, subclassId: 5, inventoryType: 17, details: { dmg: { min: 163, max: 246, speed: 3.8, dps: 53.9 } } },
    // Niveau trop bas
    { ...base, id: 2, name: "Low Cap", reqLevel: 20, itemLevel: 25, classId: 4, subclassId: 2, inventoryType: 1, details: {} },
    // Niveau requis bas mais objet de fin de jeu (récompense de quête de Forever, ilvl 62) : gardé ; ilvl 40 : écarté
    { ...base, id: 279910, name: "Beastslayer's Trident", reqLevel: 1, itemLevel: 62, classId: 2, subclassId: 6, inventoryType: 17, details: {} },
    { ...base, id: 5, name: "Low Quest Spear", reqLevel: 1, itemLevel: 40, classId: 2, subclassId: 6, inventoryType: 17, details: {} },
    // Sans niveau requis (récompense de quête, set de donjon de Forever) : gardé d'après son niveau d'objet
    { ...base, id: 226788, name: "Feralheart Bands", reqLevel: 0, itemLevel: 65, classId: 4, subclassId: 2, inventoryType: 9, details: { stats: [[4, 10], [3, 8]] } },
    { ...base, id: 4, name: "Low Quest Reward", reqLevel: 0, itemLevel: 30, classId: 4, subclassId: 2, inventoryType: 9, details: {} },
    // Provenance par nom (bis-sources-web) : seul l'homonyme vu en jeu la reçoit
    { ...base, id: 18420, name: "Bonecrusher", classId: 2, subclassId: 5, inventoryType: 17, details: {} },
    { ...base, id: 280420, name: "Bonecrusher", classId: 2, subclassId: 5, inventoryType: 17, details: {} },
  ]);
  await db.insert(gameHotfixes).values([
    { tableHash: TABLE_HASH.ItemSparse, rowId: 13404, push: 1, data: Buffer.from([1]), build: 71037 },
    { tableHash: TABLE_HASH.ItemSparse, rowId: 16564, push: 1, data: Buffer.from([1]), build: 71037 },
    { tableHash: TABLE_HASH.ItemSparse, rowId: 226788, push: 1, data: Buffer.from([1]), build: 71037 },
    { tableHash: TABLE_HASH.ItemSparse, rowId: 18420, push: 1, data: Buffer.from([1]), build: 71037 },
    // Retiré par le serveur : ne compte pas comme vu
    { tableHash: TABLE_HASH.ItemSparse, rowId: 21693, push: 1, removed: true, data: Buffer.alloc(0), build: 71037 },
  ]);
  await db.insert(gameRecipes).values({ spellId: 19107, skillLine: 165, name: "Crafted Pants", reqSkill: 300, trivialLow: 320, trivialHigh: 340, createdItemId: 3 });
  // Enchantements : une recette avec ses composants et son patron, un arcanum
  await db.insert(gameItems).values([
    { ...base, id: 16203, name: "Greater Eternal Essence", quality: 2, classId: 7, subclassId: 0, inventoryType: 0, details: { icon: "inv_enchant_essenceeternallarge" } },
    { ...base, id: 16204, name: "Illusion Dust", quality: 1, classId: 7, subclassId: 0, inventoryType: 0, details: {} },
    { ...base, id: 900001, name: "Formula: Enchant Bracer - Superior Agility", classId: 9, subclassId: 8, inventoryType: 0, details: { icon: "inv_misc_note_01" } },
    { ...base, id: 18330, name: "Lesser Arcanum of Voracity", classId: 0, subclassId: 0, inventoryType: 0, details: { icon: "inv_misc_gem_02" } },
  ]);
  await db.insert(gameRecipes).values({ spellId: 990001, skillLine: 333, name: "Enchant Bracer - Superior Agility", reqSkill: 300, trivialLow: 310, trivialHigh: 320,
    reagents: [{ id: 16203, n: 2 }, { id: 16204, n: 6 }], taughtBy: [900001], fromItem: true });
});
afterAll(async () => { await env.close(); });

const makeAdmin = (id: string) => env.app.ctx.db.update(users).set({ siteAdmin: true }).where(eq(users.id, id));

describe("objets candidats", () => {
  it("objets portables par le Félin, avec vu en jeu, provenance et faction", async () => {
    const { c } = await signedIn(env, "Tournicoti");
    const r = await c.get("/api/bis/druid-feral-cat/items");
    expect(r.statusCode).toBe(200);
    // Objets de la base seulement : ceux de RAID_ITEMS_WEB (stats « à confirmer ») ont leur propre test plus bas
    const items = (r.json().items as any[]).filter(i => !i.web);
    const by = Object.fromEntries(items.map(i => [i.name, i]));
    expect(Object.keys(by).sort()).toEqual([
      "Beastslayer's Trident", "Blackfury", "Bonecrusher", "Crafted Pants", "Don Julio's Band", "Feralheart Bands", "General's Leather Legguards", "Guise of the Devourer",
      "Hammer of the Titans", "Idol of the Dream", "Mask of the Unforgiven",
    ]);
    expect(by["Mask of the Unforgiven"]).toMatchObject({ seen: true, faction: null, source: { kind: "drop", where: "Stratholme", from: "seed" } });
    expect(by["Guise of the Devourer"]).toMatchObject({ seen: false, source: null });
    expect(by["Don Julio's Band"].source).toMatchObject({ kind: "reputation", standing: "exalted", from: "seed" });
    expect(by["Crafted Pants"].source).toEqual({ kind: "craft", profession: "Leatherworking", skill: 300, from: "auto" });
    expect(by["General's Leather Legguards"]).toMatchObject({ faction: "Horde", pvpRank: 12, seen: true });
    expect(by["Idol of the Dream"].source).toMatchObject({ kind: "craft", profession: "Enchanting", skill: 320, from: "seed" });
    const bone = items.filter(i => i.name === "Bonecrusher");
    expect(bone.find(i => i.id === 18420).source).toMatchObject({ kind: "quest", where: "Dire Maul West", npc: "The Treasure of the Shen'dralar", from: "seed" });
    expect(bone.find(i => i.id === 280420).source).toBeNull();
    expect(by["Feralheart Bands"].source).toMatchObject({ kind: "quest", npc: "An Earnest Proposition", from: "seed" });
    expect((await c.get("/api/bis/inconnu/items")).statusCode).toBe(404);
  });

  it("toutes les spés : armes, main gauche et classes autorisées (27/12)", async () => {
    const db = env.app.ctx.db;
    const base = { quality: 4, itemLevel: 65, reqLevel: 60, kind: "", origin: "forever" as const, details: {} };
    await db.insert(gameItems).values([
      { ...base, id: 910001, name: "Test Bow", classId: 2, subclassId: 2, inventoryType: 15 },
      { ...base, id: 910002, name: "Test Wand", classId: 2, subclassId: 19, inventoryType: 26 },
      { ...base, id: 910003, name: "Test Shield", classId: 4, subclassId: 6, inventoryType: 14 },
      { ...base, id: 910004, name: "Test Rogue Cowl", classId: 4, subclassId: 2, inventoryType: 1, details: { classes: 8 } },
      { ...base, id: 910005, name: "Test Leather Trio", classId: 4, subclassId: 2, inventoryType: 1, details: { classes: 8 | 1024 } },
      { ...base, id: 910006, name: "Test Totem", classId: 4, subclassId: 9, inventoryType: 28 },
    ]);
    const { c } = await signedIn(env, "Polyvalent");
    const names = async (key: string) => ((await c.get(`/api/bis/${key}/items`)).json().items as any[]).map(i => i.name as string).filter(n => n.startsWith("Test ")).sort();
    expect(await names("hunter-marksmanship")).toEqual(["Test Bow"]);
    expect(await names("mage-frostfire")).toEqual(["Test Wand"]);
    expect(await names("warrior-protection")).toEqual(["Test Bow", "Test Shield"]);
    expect(await names("rogue-combat")).toEqual(["Test Bow", "Test Leather Trio", "Test Rogue Cowl"]);
    expect(await names("druid-feral-cat")).toEqual(["Test Leather Trio"]);
    expect(await names("shaman-restoration")).toEqual(["Test Shield", "Test Totem"]);
    for (const p of BIS_PROFILES) {
      const w = (await c.get(`/api/bis/${p.key}/weights`)).json();
      expect(w, p.key).toMatchObject({ profile: p.key, defaults: p.weights });
    }
    expect((await c.put("/api/bis/mage-fire/weights/me", { weights: { fire: 1, spen: 2.4, rdps: 0.1 } })).statusCode).toBe(200);
    await db.delete(gameItems).where(inArray(gameItems.id, [910001, 910002, 910003, 910004, 910005, 910006]));
  });

  it("connexion requise", async () => {
    expect((await env.app.inject({ method: "GET", url: "/api/bis/druid-feral-cat/items" })).statusCode).toBe(401);
  });
});

describe("butin des nouveaux raids", () => {
  it("raid · boss, jeton du Tier 1, homonyme d'artisan, catalogue de nos raids, ordre des provenances", async () => {
    const db = env.app.ctx.db;
    const t1 = { quality: 4, itemLevel: 65, reqLevel: 60, kind: "", origin: "forever" as const, details: {} };
    await db.insert(gameItems).values([
      { ...t1, id: 278202, name: "Dreampiercer", classId: 2, subclassId: 6, inventoryType: 17 },
      { ...t1, id: 280992, name: "Grovekeeper Antlers", classId: 4, subclassId: 2, inventoryType: 1 },
      // Homonymes : pièce du set 2115 (raid) et pièce de Travail du cuir 300 (table par nom)
      { ...t1, id: 280995, name: "Grovekeeper Kilt", classId: 4, subclassId: 2, inventoryType: 7 },
      { ...t1, id: 273910, name: "Grovekeeper Kilt", itemLevel: 61, classId: 4, subclassId: 2, inventoryType: 7 },
      // Absent des tables, appris par les bilans
      { ...t1, id: 279901, name: "Test Bark Helm", classId: 4, subclassId: 2, inventoryType: 1 },
      // De la table relevée (Elder Tangleclaw), aussi vu sous un autre boss par les bilans ; un autre corrigé par l'admin
      { ...t1, id: 278958, name: "Greatbear Legguards", classId: 4, subclassId: 2, inventoryType: 7 },
      { ...t1, id: 278210, name: "Moonwake Bands", classId: 4, subclassId: 2, inventoryType: 9 },
    ]);
    await db.insert(gameHotfixes).values([280995, 273910].map(rowId => ({ tableHash: TABLE_HASH.ItemSparse, rowId, push: 1, data: Buffer.from([1]), build: 71037 })));
    await db.insert(lootCatalog).values([
      { instance: "hyjal summit", boss: "Ancient of Decay", itemId: 279901, seen: 3 },
      { instance: "hyjal summit", boss: "", itemId: 279901, seen: 5 },
      { instance: "barrow deeps", boss: "Chillhowl", itemId: 278958, seen: 9 },
    ]);
    await db.insert(itemOverrides).values({ itemId: 278210, source: { kind: "drop", where: "Somewhere", npc: "Someone" } });

    const { c } = await signedIn(env, "Sylvebois");
    const items = (await c.get("/api/bis/druid-feral-cat/items")).json().items as any[];
    const by = (id: number) => items.find(i => i.id === id);
    expect(by(278202).source).toEqual({ kind: "raid", where: "Hyjal Summit", npc: "Bandalar", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", from: "seed" });
    expect(by(280992).source).toMatchObject({ kind: "raid", where: "Onyxia's Lair", npc: "Onyxia", token: "Corrupted Helm of the Warden", from: "seed" });
    expect(by(280995).source).toMatchObject({ kind: "raid", token: "Corrupted Leggings of the Warden", from: "seed" });
    expect(by(273910).source).toMatchObject({ kind: "craft", profession: "Leatherworking", skill: 300, from: "seed" });
    expect(by(279901).source).toEqual({ kind: "raid", where: "Hyjal Summit", npc: "Ancient of Decay", from: "catalog" });
    expect(by(278958).source).toMatchObject({ where: "Barrow Deeps", npc: "Elder Tangleclaw", from: "seed" });
    expect(by(278210).source).toEqual({ kind: "drop", where: "Somewhere", npc: "Someone", from: "admin" });
    // Correction d'admin avec un jeton
    const admin = await signedIn(env, "AdminButin");
    await makeAdmin(admin.user.id);
    expect((await admin.c.put("/api/bis/items/279901", { source: { kind: "raid", where: "Hyjal Summit", npc: "Elder Minderel", token: "Corrupted Gloves of the Warden" } })).statusCode).toBe(200);
    const again = (await c.get("/api/bis/druid-feral-cat/items")).json().items as any[];
    expect(again.find(i => i.id === 279901).source).toMatchObject({ token: "Corrupted Gloves of the Warden", from: "admin" });
  });
});

describe("catalogue des bilans : partagé par tout le site, jamais de texte libre", () => {
  it("raid inconnu écarté ; boss inconnu : le raid seul ; égalité : le plus récent", async () => {
    const db = env.app.ctx.db;
    const t1 = { quality: 4, itemLevel: 65, reqLevel: 60, kind: "", origin: "forever" as const, details: {}, classId: 4, subclassId: 2 };
    await db.insert(gameItems).values([
      { ...t1, id: 279911, name: "Planted Hood", inventoryType: 1 },
      { ...t1, id: 279912, name: "Farm Gloves", inventoryType: 10 },
      { ...t1, id: 279913, name: "Tied Boots", inventoryType: 8 },
    ]);
    const old = new Date(Date.now() - 86400e3);
    await db.insert(lootCatalog).values([
      // Bilan forgé : un texte libre à la place du boss
      { instance: "hyjal summit", boss: "Ask Bob on Discord", itemId: 279911, seen: 50 },
      // Raid qui n'est pas une instance connue (bilan sans instance, nom du raid)
      { instance: "ma ferme du dimanche", boss: "Ragnaros", itemId: 279912, seen: 4 },
      // Deux boss connus, vus autant : le plus récent l'emporte, toujours
      { instance: "hyjal jeudi", boss: "Bandalar", itemId: 279913, seen: 2, lastSeenAt: old },
      { instance: "hyjal summit", boss: "Elder Minderel", itemId: 279913, seen: 2 },
    ]);
    const { c } = await signedIn(env, "Catalogue");
    for (let i = 0; i < 3; i++) {
      const items = (await c.get("/api/bis/druid-feral-cat/items")).json().items as any[];
      const by = (id: number) => items.find(x => x.id === id);
      expect(by(279911).source).toEqual({ kind: "raid", where: "Hyjal Summit", from: "catalog" });
      expect(by(279912).source?.from).not.toBe("catalog");
      expect(by(279913).source).toEqual({ kind: "raid", where: "Hyjal Summit", npc: "Elder Minderel", from: "catalog" });
    }
  });
});

describe("stats externes à confirmer", () => {
  const p = BIS_PROFILES.find(x => x.key === "druid-feral-cat")!;
  const helm = { id: 990001, name: "Test Helm", quality: 4, itemLevel: 70, reqLevel: 60, classId: 4, subclassId: 2, inventoryType: 1, details: {}, site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" };
  it("un objet qu'aucune base n'a, marqué à confirmer ; la base l'emporte ; le profil filtre", () => {
    expect(webItemsFor(p, new Set(), [helm])).toMatchObject([{ id: 990001, seen: false, web: { site: "CoachCarry", ref: helm.ref } }]);
    expect(webItemsFor(p, new Set([990001]), [helm])).toEqual([]);
    expect(webItemsFor(p, new Set(), [{ ...helm, subclassId: 4 }])).toEqual([]);
    expect(webItemsFor(p, new Set(), [{ ...helm, quality: 1 }])).toEqual([]);
    // Niveau requis bas : gardé dès l'ilvl 50 (comme la route)
    expect(webItemsFor(p, new Set(), [{ ...helm, reqLevel: 1, itemLevel: 62 }])).toHaveLength(1);
    expect(webItemsFor(p, new Set(), [{ ...helm, reqLevel: 1, itemLevel: 49 }])).toEqual([]);
    expect(webItemsFor(p, new Set(), [{ ...helm, id: 278202, classId: 2, subclassId: 6, inventoryType: 17 }])[0]?.source)
      .toMatchObject({ kind: "raid", where: "Hyjal Summit", npc: "Bandalar", from: "seed" });
    expect(RAID_ITEMS_WEB.every(i => i.site && i.ref.startsWith("https://"))).toBe(true);
  });
  it("objets à confirmer : seulement ceux de la table, jamais vus, avec leur page", async () => {
    const { c } = await signedIn(env, "Confirmeur");
    const items = (await c.get("/api/bis/druid-feral-cat/items")).json().items as { id: number; seen: boolean; web?: { site: string; ref: string } }[];
    const table = new Map(RAID_ITEMS_WEB.map(i => [i.id, i]));
    for (const i of items.filter(i => i.web)) {
      expect(table.has(i.id)).toBe(true);
      expect(i.seen).toBe(false);
      expect(i.web).toEqual({ site: table.get(i.id)!.site, ref: table.get(i.id)!.ref });
    }
  });
});

describe("enchantements conseillés", () => {
  it("recette avec ses composants et l'icône de son patron, arcanum, recette introuvable", async () => {
    const { c } = await signedIn(env, "Enchanteur");
    const r = (await c.get("/api/bis/druid-feral-cat/enchants")).json();
    const wrist = r.slots.Wrist.best;
    expect(wrist.recipe).toEqual({ spellId: 990001, name: "Enchant Bracer - Superior Agility", reqSkill: 300 });
    expect(wrist.item.details.icon).toBe("inv_misc_note_01");
    expect(wrist.reagents.map((g: any) => [g.n, g.item.name])).toEqual([[2, "Greater Eternal Essence"], [6, "Illusion Dust"]]);
    expect(r.slots.Head.best.item.name).toBe("Lesser Arcanum of Voracity");
    expect(r.slots.Feet.best).toMatchObject({ recipe: null, item: null, reagents: [], fr: "Agilité supérieure (+7)" });
    expect((await c.get("/api/bis/druid-feral-bear/enchants")).json().slots).toEqual({});
  });
});

describe("poids", () => {
  it("défaut, guilde (officiers) et joueur", async () => {
    const gm = await signedIn(env, "Officier");
    const member = await signedIn(env, "Membre");
    const g = (await gm.c.post("/api/groups", { name: "Les Félins" })).json().group;
    await env.app.ctx.db.insert(groupMembers).values({ groupId: g.id, userId: member.user.id, role: "member" });

    const first = (await member.c.get(`/api/bis/druid-feral-cat/weights?groupId=${g.id}`)).json();
    expect(first).toMatchObject({ profile: "druid-feral-cat", group: null, me: null, canEditGroup: false });
    expect(first.defaults).toMatchObject({ ap: 1, str: 2.442, hit: 23.493 });

    // Un membre ne règle pas les poids de la guilde
    expect((await member.c.put(`/api/bis/druid-feral-cat/weights/group/${g.id}`, { weights: { hit: 15 } })).statusCode).toBe(403);
    expect((await gm.c.put(`/api/bis/druid-feral-cat/weights/group/${g.id}`, { weights: { hit: 15 } })).statusCode).toBe(200);
    // Mes poids à moi, et une clé inconnue refusée
    expect((await member.c.put("/api/bis/druid-feral-cat/weights/me", { weights: { agi: 2.5 } })).statusCode).toBe(200);
    expect((await member.c.put("/api/bis/druid-feral-cat/weights/me", { weights: { foo: 1 } })).statusCode).toBe(400);
    const after = (await member.c.get(`/api/bis/druid-feral-cat/weights?groupId=${g.id}`)).json();
    expect(after).toMatchObject({ group: { hit: 15 }, me: { agi: 2.5 } });
    expect((await gm.c.get(`/api/bis/druid-feral-cat/weights?groupId=${g.id}`)).json()).toMatchObject({ canEditGroup: true, me: null });

    // Revenir aux valeurs de la guilde / de la spé
    await member.c.put("/api/bis/druid-feral-cat/weights/me", { weights: null });
    await gm.c.put(`/api/bis/druid-feral-cat/weights/group/${g.id}`, { weights: null });
    expect((await member.c.get(`/api/bis/druid-feral-cat/weights?groupId=${g.id}`)).json()).toMatchObject({ group: null, me: null });

    // Guilde dont on n'est pas membre
    const other = await signedIn(env, "Ailleurs");
    expect((await other.c.get(`/api/bis/druid-feral-cat/weights?groupId=${g.id}`)).statusCode).toBe(404);
  });
});

describe("avis sur les effets des objets", () => {
  const IDOL = 220606, url = "/api/bis/druid-feral-cat/effects";
  it("chacun le sien, par spé ; la guilde n'en voit que le nombre", async () => {
    const gm = await signedIn(env, "ChefEffets"), member = await signedIn(env, "MembreEffets"), gone = await signedIn(env, "PartiEffets");
    const g = (await gm.c.post("/api/groups", { name: "Effets" })).json().group;
    await env.app.ctx.db.insert(groupMembers).values([{ groupId: g.id, userId: member.user.id, role: "member" }, { groupId: g.id, userId: gone.user.id, role: "member" }]);
    expect((await gm.c.get(`${url}?groupId=${g.id}`)).json()).toEqual({ profile: "druid-feral-cat", me: {}, guild: {} });

    expect((await gm.c.put(`${url}/${IDOL}`, { rating: 2 })).statusCode).toBe(200);
    expect((await member.c.put(`${url}/${IDOL}`, { rating: 0 })).statusCode).toBe(200);
    expect((await gone.c.put(`${url}/${IDOL}`, { rating: 1 })).statusCode).toBe(200);
    const seen = await member.c.get(`${url}?groupId=${g.id}`);
    expect(seen.json()).toEqual({ profile: "druid-feral-cat", me: { [IDOL]: 0 }, guild: { [IDOL]: { useful: 2, total: 3 } } });
    expect(seen.body).not.toContain(gm.user.id);
    // Une autre spé a ses propres avis
    expect((await gm.c.get(`/api/bis/druid-feral-bear/effects?groupId=${g.id}`)).json()).toMatchObject({ me: {}, guild: {} });

    // Parti de la guilde : son avis ne compte plus
    await env.app.ctx.db.delete(groupMembers).where(eq(groupMembers.userId, gone.user.id));
    expect((await gm.c.get(`${url}?groupId=${g.id}`)).json().guild).toEqual({ [IDOL]: { useful: 1, total: 2 } });
    expect((await gone.c.get(`${url}?groupId=${g.id}`)).statusCode).toBe(404);
    expect((await gone.c.get(url)).json()).toMatchObject({ me: { [IDOL]: 1 }, guild: {} });

    // Changer d'avis, puis le retirer
    await gm.c.put(`${url}/${IDOL}`, { rating: 1 });
    expect((await gm.c.get(url)).json().me).toEqual({ [IDOL]: 1 });
    await gm.c.put(`${url}/${IDOL}`, { rating: null });
    expect((await gm.c.get(url)).json().me).toEqual({});
  });

  it("avis inconnu, objet inconnu ou visiteur sans compte : refusés ; objet « à confirmer » accepté", async () => {
    const { c } = await signedIn(env, "AvisRefus");
    expect((await c.put(`${url}/${IDOL}`, { rating: 3 })).statusCode).toBe(400);
    expect((await c.put(`${url}/${IDOL}`, {})).statusCode).toBe(400);
    expect((await c.put(`${url}/999999999`, { rating: 1 })).statusCode).toBe(404);
    expect((await c.put(`${url}/${RAID_ITEMS_WEB[0]!.id}`, { rating: 1 })).statusCode).toBe(200);
    expect((await env.app.inject({ method: "GET", url })).statusCode).toBe(401);
  });
});

describe("corrections d'un admin du site", () => {
  it("non obtenable, faction et provenance ; réservé aux admins", async () => {
    const admin = await signedIn(env, "AdminBis");
    const player = await signedIn(env, "JoueurBis");
    expect((await player.c.put("/api/bis/items/13404", { unobtainable: true })).statusCode).toBe(403);
    await makeAdmin(admin.user.id);
    expect((await admin.c.put("/api/bis/items/13404", { unobtainable: true })).statusCode).toBe(200);
    expect((await admin.c.put("/api/bis/items/21693", { source: { kind: "raid", where: "Ahn'Qiraj" }, faction: "both" })).statusCode).toBe(200);
    expect((await admin.c.put("/api/bis/items/16564", { faction: "Alliance" })).statusCode).toBe(200);
    expect((await admin.c.put("/api/bis/items/999999", { unobtainable: true })).statusCode).toBe(404);
    expect((await admin.c.put("/api/bis/items/13404", { source: { kind: "drop", ref: "javascript:alert(1)" } })).statusCode).toBe(400);

    const items = (await player.c.get("/api/bis/druid-feral-cat/items")).json().items as any[];
    const by = Object.fromEntries(items.map(i => [i.id, i]));
    expect(by[13404].unobtainable).toBe(true);
    expect(by[21693].source).toEqual({ kind: "raid", where: "Ahn'Qiraj", from: "admin" });
    expect(by[16564].faction).toBe("Alliance");

    // Tout remis à zéro : la correction disparaît
    await admin.c.put("/api/bis/items/13404", { unobtainable: false });
    const again = (await player.c.get("/api/bis/druid-feral-cat/items")).json().items as any[];
    expect(again.find(i => i.id === 13404).unobtainable).toBe(false);
  });
});

describe("import : rang JcJ, réputation et races (module BiS)", () => {
  it("lus dans ItemSparse et gardés dans l'infobulle", async () => {
    const { buildScales, computeDetails, rawFromSparse } = await import("../src/gamedata/details");
    const sc = buildScales({});
    const raw = (extra: Record<string, string>) => ({ ...rawFromSparse({ ItemLevel: "60", OverallQualityID: "4", InventoryType: "7", ...extra }), classId: 4, subclassId: 2 });
    // General's Leather Legguards : rang 12 rangé 16 par le jeu ; toutes les races (-1)
    expect(computeDetails(raw({ RequiredPVPRank: "16", AllowableRace_0: "-1" }), sc)).toMatchObject({ pvpRank: 12 });
    expect(computeDetails(raw({ RequiredPVPRank: "16", AllowableRace_0: "-1" }), sc).races).toBeUndefined();
    // Warden's Signet of Ferocity : faction 2819 exalté (7)
    expect(computeDetails(raw({ MinFactionID: "2819", MinReputation: "7" }), sc).rep).toEqual({ factionId: 2819, standing: 7 });
    expect(computeDetails(raw({ AllowableRace_0: "77" }), sc).races).toBe(77);
    expect(computeDetails(raw({}), sc)).not.toHaveProperty("pvpRank");
  });
});
