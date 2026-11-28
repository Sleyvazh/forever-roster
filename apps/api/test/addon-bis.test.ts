import { canonicalGroupBlock, groupBlockSignature } from "@forever/game-data";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { characters, gameItems, groupCharacters, itemOverrides } from "../src/db/schema";
import { parseSigningKey } from "../src/lib/sync-signing";
import { groupExport } from "../src/routes/addon";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * BiS et quêtes de guilde en jeu (addon 1.7.8) : le FRG porte la liste BiS de chaque perso joué dans la guilde (W), la
 * provenance des objets visés (V), les quêtes ouvertes (J) et leurs preneurs (K). Noms inventés.
 */

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../addon/tests/fixtures");
let env: TestEnv;
beforeAll(async () => {
  env = await setup();
  await db().insert(gameItems).values([
    { id: 13340, name: "Cape of the Black Baron", quality: 4, itemLevel: 63, reqLevel: 58, classId: 4, subclassId: 1, inventoryType: 16 },
    { id: 8345, name: "Wolfshead Helm", quality: 3, itemLevel: 45, reqLevel: 40, classId: 4, subclassId: 2, inventoryType: 1 },
    { id: 15138, name: "Onyxia Scale Cloak", quality: 4, itemLevel: 60, reqLevel: 0, classId: 4, subclassId: 1, inventoryType: 16 },
    { id: 4304, name: "Thick Leather", quality: 1, itemLevel: 40, reqLevel: 0, classId: 7, subclassId: 6, inventoryType: 0 },
  ]).onConflictDoNothing();
});
afterAll(async () => { await env.close(); });
const db = () => env.app.ctx.db;
const lines = (text: string, type: string) => text.split("\n").filter(l => l.startsWith(`${type};`));

/** Une guilde : Thalwen (main, avec objectifs) et son alt sans objectif, chez le chef ; Gorrak chez un membre. */
async function world(slug: string) {
  const chef = await signedIn(env, `${slug}Chef`);
  const g = (await chef.c.post("/api/groups", { name: `Les ${slug}` })).json().group as { id: string };
  const inv = (await chef.c.post(`/api/groups/${g.id}/invites`, { maxUses: 20, expiresInHours: 24 })).json().invite;
  const gor = await signedIn(env, `${slug}Gor`);
  await gor.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const make = async (s: typeof chef, name: string, cls: string, spec1: string) => {
    const r = await s.c.post("/api/characters", { name, race: cls === "Druid" ? "Tauren" : "Troll", cls, spec1, level: 60 });
    expect(r.statusCode, r.body).toBe(201);
    const c = r.json().character as { id: string };
    const a = await s.c.put(`/api/groups/${g.id}/characters/${c.id}`, { assigned: true });
    expect(a.statusCode, a.body).toBe(200);
    return c.id;
  };
  const thal = await make(chef, "Thalwen", "Druid", "Feral Cat");
  const alt = await make(chef, "Brumeline", "Mage", "Frost");
  const gorrak = await make(gor, "Gorrak", "Warrior", "Fury");
  await db().update(characters).set({ gear: {
    Head: { bisId: 8345, bis: "Wolfshead Helm", curId: 8345 },
    Back: { bisId: 13340, bis: "Cape of the Black Baron", curId: 15138 },
  } }).where(eq(characters.id, thal));
  await db().update(groupCharacters).set({ isMain: true }).where(and(eq(groupCharacters.groupId, g.id), eq(groupCharacters.characterId, thal)));
  return { chef, gor, g, thal, alt, gorrak };
}

describe("FRG : listes BiS et provenances", () => {
  it("le FRG porte la liste W de chaque perso avec objectif, et V pour ses objets", async () => {
    const w = await world("Lanternes");
    const text = (await groupExport(db(), w.g.id, w.chef.user.id, null)).text;
    expect(lines(text, "W")).toEqual(["W;Thalwen;m;Feral Cat;0:8345:8345:0,3:13340:15138:0"]);
    const v = lines(text, "V");
    expect(v).toContain("V;13340;drop;329;Stratholme;Baron Rivendare;");
    // Wolfshead Helm : provenance par nom (table web) si elle existe, sinon aucune ligne
    expect(v.every(l => /^V;(13340|8345);/.test(l))).toBe(true);
  });

  it("une provenance corrigée par un admin l'emporte sur la table de départ", async () => {
    const w = await world("Veilleurs");
    await db().insert(itemOverrides).values({ itemId: 13340, source: { kind: "drop", where: "Scholomance", npc: "Darkmaster Gandling" } })
      .onConflictDoUpdate({ target: itemOverrides.itemId, set: { source: { kind: "drop", where: "Scholomance", npc: "Darkmaster Gandling" } } });
    try {
      const text = (await groupExport(db(), w.g.id, w.chef.user.id, null)).text;
      expect(lines(text, "V")).toContain("V;13340;drop;289;Scholomance;Darkmaster Gandling;");
    } finally {
      await db().delete(itemOverrides).where(eq(itemOverrides.itemId, 13340));
    }
  });
});

describe("FRG : quêtes de guilde", () => {
  it("J et K : quête ouverte avec son preneur nommé par ses persos ; quête annulée absente", async () => {
    const w = await world("Brumes");
    const base = `/api/groups/${w.g.id}/quests`;
    const q = (await w.chef.c.post(base, { type: "collect", title: "Du cuir pour mes sacoches", objectiveItemId: 4304, objectiveQty: 20, rewardCopper: 50000, places: 2 })).json();
    const quest = q.quest ?? q;
    expect((await w.gor.c.post(`${base}/${quest.id}/take`, {})).statusCode).toBe(200);
    const gone = (await w.chef.c.post(base, { type: "help", title: "Escorte annulée", objectiveText: "M'escorter", rewardText: "Une bière" })).json();
    expect((await w.chef.c.del(`${base}/${(gone.quest ?? gone).id}`)).statusCode).toBe(200);

    const text = (await groupExport(db(), w.g.id, w.gor.user.id, null)).text;
    const j = lines(text, "J");
    expect(j).toHaveLength(1);
    expect(j[0]).toMatch(new RegExp(`^J;${quest.id};collect;Du cuir pour mes sacoches;Thalwen;5 po;0;1;2;4304;20;;0$`));
    expect(lines(text, "K")).toEqual([`K;${quest.id};taken;Gorrak`]);
  });
});

describe("FRG : grosse guilde", () => {
  it("les mains d'abord, le bloc reste signé et sous 60 000 octets", async () => {
    const w = await world("Legion");
    // 60 joueurs fictifs, un perso chacun : les 30 premiers marqués alts, les 30 suivants mains
    const slots = ["Head", "Neck", "Shoulder", "Back", "Chest", "Wrist", "Hands", "Waist", "Legs", "Feet", "Finger 1", "Finger 2", "Trinket 1", "Trinket 2", "Main Hand", "Off Hand", "Ranged / Relic"];
    const gear = (n: number) => Object.fromEntries(slots.map((s, i) => [s, { bisId: 200_000 + n * 100 + i, bis: `Objet ${n}-${i}`, curId: 100_000 + i }]));
    const ids: string[] = [];
    for (let n = 0; n < 60; n++) {
      const p = await signedIn(env, `LegionP${n}`);
      const inv = (await w.chef.c.post(`/api/groups/${w.g.id}/invites`, { maxUses: 1, expiresInHours: 24 })).json().invite;
      await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
      const c = (await p.c.post("/api/characters", { name: `Perso${String(n).padStart(2, "0")}`, race: "Orc", cls: "Warrior", spec1: "Fury", level: 60 })).json().character as { id: string };
      await p.c.put(`/api/groups/${w.g.id}/characters/${c.id}`, { assigned: true });
      await db().update(characters).set({ gear: gear(n) }).where(eq(characters.id, c.id));
      await db().update(groupCharacters).set({ isMain: n >= 30 }).where(and(eq(groupCharacters.groupId, w.g.id), eq(groupCharacters.characterId, c.id)));
      ids.push(c.id);
    }
    const signer = parseSigningKey(Buffer.from(readFileSync(path.join(FIXTURES, "site-test-key.pem"), "utf8")).toString("base64"));
    const text = (await groupExport(db(), w.g.id, w.chef.user.id, signer)).text;
    expect(text.length).toBeLessThan(60_000);
    expect(groupBlockSignature(text)).not.toBeNull();
    expect(canonicalGroupBlock(text, "FRG")).toContain("\nW;");
    const kinds = lines(text, "W").map(l => l.split(";")[2]);
    const firstAlt = kinds.indexOf("a");
    // Tous les mains (30 + Thalwen) passent avant le premier alt
    expect(kinds.filter(k => k === "m")).toHaveLength(31);
    if (firstAlt >= 0) expect(kinds.slice(firstAlt).every(k => k === "a")).toBe(true);
  }, 60_000);
});
