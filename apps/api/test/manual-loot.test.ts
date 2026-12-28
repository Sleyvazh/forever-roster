import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lootSettings } from "@forever/game-data";
import { eq } from "drizzle-orm";
import { characters, gameItems, groupCharacters, manualLoot, raids, softReserves } from "../src/db/schema";
import { srBonuses } from "../src/lib/loot";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

let env: TestEnv;
const GIRDLE = 19137, RING = 19138, CLOAK = 17102;
beforeAll(async () => {
  env = await setup();
  await env.app.ctx.db.insert(gameItems).values([[GIRDLE, "Onslaught Girdle"], [RING, "Band of Accuria"], [CLOAK, "Cloak of the Shrouded Mists"], [19019, "Thunderfury, Blessed Blade of the Windseeker"]]
    .map(([id, name]) => ({ id: id as number, name: name as string, quality: 4, itemLevel: 70, reqLevel: 60, classId: 4, subclassId: 0, inventoryType: 6 }))).onConflictDoNothing();
});
afterAll(async () => { await env.close(); });

type Count = { name: string; own: number; bis: number; upgrade: number; ms: number };

/** Guilde : Maitre (officier, sans perso), Greta et Vex (persos de deux membres). Raid commencé il y a 5 h, sans bilan. */
async function guild(opts: { hoursAgo?: number; signup?: Record<string, string> } = {}) {
  const gm = await signedIn(env, "Maitre"), p1 = await signedIn(env, "JoueurUn"), p2 = await signedIn(env, "JoueurDeux");
  const g = (await gm.c.post("/api/groups", { name: "Les Oublieux" })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 5, expiresInHours: 24 })).json().invite;
  for (const p of [p1, p2]) await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const mk = async (p: typeof p1, name: string, cls: string, spec: string) => (await p.c.post("/api/characters", { name, race: "Orc", cls, spec1: spec })).json().character;
  const greta = await mk(p1, "Greta", "Warrior", "Fury"), vex = await mk(p2, "Vex", "Rogue", "Combat");
  const at = Math.floor(Date.now() / 1000) - (opts.hoursAgo ?? 5) * 3600;
  const raid = (await gm.c.post(`/api/groups/${g.id}/raids`, { name: "Molten Core", scheduledAt: new Date(at * 1000).toISOString() })).json().raid;
  const db = env.app.ctx.db;
  await p1.c.put(`/api/groups/${g.id}/raids/${raid.id}/signup`, { status: opts.signup?.greta ?? "present", characterId: greta.id });
  await p2.c.put(`/api/groups/${g.id}/raids/${raid.id}/signup`, { status: opts.signup?.vex ?? "present", characterId: vex.id });
  const url = `/api/groups/${g.id}/raids/${raid.id}`;
  const counts = async () => Object.fromEntries(((await gm.c.get(`/api/groups/${g.id}/loot-counts`)).json().rows as Count[]).map(r => [r.name, r]));
  const add = (items: object[], who = gm) => who.c.post(`${url}/manual-loot`, { items });
  const view = async () => (await p1.c.get(url)).json().log;
  const addon = async (loot: object[], attendees: string[] = ["Greta"]) => {
    const r = await gm.c.post("/api/raid-logs", { raidId: raid.id, start: at - 60, end: at + 7200, recorder: "Maitre", attendees: attendees.map(name => ({ name, first: at - 60, last: at + 7200, samples: 120 })), loot });
    expect(r.statusCode).toBe(200);
  };
  const attendance = async () => (await gm.c.get(`/api/groups/${g.id}/attendance`)).json();
  return { gm, p1, p2, g, raid, greta, vex, at, url, counts, add, view, addon, attendance, db };
}

describe("butin noté à la main, sans bilan de l'addon", () => {
  it("compte partout, avec l'auteur ; OS et joueur de passage ne comptent pas", async () => {
    const t = await guild();
    expect(await t.view()).toBeNull();
    const r = await t.add([
      { itemId: GIRDLE, characterId: t.greta.id, boss: "Ragnaros", how: "bis" },
      { itemId: RING, characterId: t.vex.id, how: "ms" },
      { itemId: CLOAK, characterId: t.vex.id, how: "os" },
      { itemId: CLOAK, name: "Zorglub", how: "none" },
    ]);
    expect(r.statusCode).toBe(201);
    const c = await t.counts();
    expect(c.Greta).toMatchObject({ own: 1, bis: 1 });
    expect(c.Vex).toMatchObject({ own: 1, ms: 1 });
    const v = await t.view();
    expect(v).toMatchObject({ addon: false, hasPresence: false, presence: null });
    expect(v.loot).toHaveLength(4);
    expect(v.loot[0]).toMatchObject({ itemName: "Onslaught Girdle", name: "Greta", characterId: t.greta.id, boss: "Ragnaros", method: "council", response: "bis", skip: null, manual: { by: "Maitre", how: "bis", merged: false }, outsider: false });
    expect(v.loot[2].skip).toBe("jet OS");
    expect(v.loot[3]).toMatchObject({ name: "Zorglub", characterId: null, outsider: true });
    const sheet = (await t.gm.c.get(`/api/groups/${t.g.id}/members/${t.p1.user.id}/sheet`)).json();
    expect(sheet.loot).toMatchObject([{ itemId: GIRDLE, name: "Onslaught Girdle", character: "Greta" }]);
    expect(sheet.lootCount.player).toBe(1);
    const att = await t.attendance();
    expect(att.raids).toHaveLength(0); // butin seul : pas de colonne de présence
    expect(att.characters.find((x: { name: string }) => x.name === "Greta")).toMatchObject({ loot: 1, counted: 1, lastItem: { name: "Onslaught Girdle" } });
  });

  it("un joueur de passage du même prénom qu'un perso de la guilde ne compte pas pour lui", async () => {
    const t = await guild();
    await t.add([{ itemId: GIRDLE, name: "Greta", how: "bis" }]);
    expect((await t.counts()).Greta!.own).toBe(0);
    expect((await t.view()).loot[0]).toMatchObject({ outsider: true, characterId: null });
  });

  it("modifier, supprimer", async () => {
    const t = await guild();
    const id = (await t.add([{ itemId: GIRDLE, characterId: t.greta.id, how: "bis" }])).json().ids[0];
    expect((await t.gm.c.patch(`${t.url}/manual-loot/${id}`, { itemId: RING, characterId: t.vex.id, boss: "Garr", how: "upgrade" })).statusCode).toBe(200);
    let c = await t.counts();
    expect([c.Greta!.own, c.Vex!.upgrade]).toEqual([0, 1]);
    expect((await t.view()).loot).toMatchObject([{ itemId: RING, name: "Vex", boss: "Garr" }]);
    expect((await t.gm.c.del(`${t.url}/manual-loot/${id}`)).statusCode).toBe(200);
    c = await t.counts();
    expect(c.Vex!.own).toBe(0);
    expect(await t.view()).toBeNull();
    expect((await t.gm.c.del(`${t.url}/manual-loot/${id}`)).statusCode).toBe(404);
  });

  it("coche la case BiS du receveur", async () => {
    const t = await guild();
    await t.db.update(characters).set({ gear: { waist: { bisId: GIRDLE, got: false } } as never }).where(eq(characters.id, t.greta.id));
    await t.add([{ itemId: GIRDLE, characterId: t.greta.id, how: "none" }]);
    const [g] = await t.db.select({ gear: characters.gear }).from(characters).where(eq(characters.id, t.greta.id));
    expect((g!.gear as Record<string, { got?: boolean }>).waist!.got).toBe(true);
    expect((await t.view()).loot[0].bis).toBe(true);
  });

  it("officiers seulement, raid commencé, objet et perso connus, un seul receveur", async () => {
    const t = await guild();
    const ok = { itemId: GIRDLE, characterId: t.greta.id, how: "bis" };
    expect((await t.add([ok], t.p1)).statusCode).toBe(403);
    expect((await t.p1.c.get(`${t.url}/manual`)).statusCode).toBe(403);
    expect((await t.add([{ ...ok, itemId: 999999999 }])).statusCode).toBe(400);
    expect((await t.add([{ ...ok, name: "Zorglub" }])).statusCode).toBe(400);
    expect((await t.add([{ itemId: GIRDLE, how: "bis" }])).statusCode).toBe(400);
    const other = await guild();
    expect((await t.add([{ ...ok, characterId: other.greta.id }])).statusCode).toBe(400);
    expect((await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [other.greta.id] })).statusCode).toBe(400);
    const id = (await other.add([{ itemId: GIRDLE, characterId: other.greta.id, how: "bis" }])).json().ids[0];
    expect((await t.gm.c.del(`${t.url}/manual-loot/${id}`)).statusCode).toBe(404);
    await t.db.update(raids).set({ scheduledAt: new Date(Date.now() + 3600e3) }).where(eq(raids.id, t.raid.id));
    expect((await t.add([ok])).statusCode).toBe(400);
    expect(await t.db.select().from(manualLoot).where(eq(manualLoot.raidId, t.raid.id))).toHaveLength(0);
  });

  it("SR+ : reçu à la main, le bonus s'arrête", async () => {
    const t = await guild({ hoursAgo: 48 });
    await t.db.update(raids).set({ lootMode: "softres" }).where(eq(raids.id, t.raid.id));
    await t.db.insert(softReserves).values({ raidId: t.raid.id, characterId: t.greta.id, itemId: GIRDLE, userId: t.p1.user.id });
    const next = { id: crypto.randomUUID(), groupId: t.g.id, name: "Molten Core", scheduledAt: new Date() };
    const bonus = async () => (await srBonuses(t.db, next, [{ characterId: t.greta.id, name: "Greta", itemId: GIRDLE }], lootSettings({}))).get(`id:${t.greta.id}:${GIRDLE}`);
    expect(await bonus()).toBe(10);
    await t.add([{ itemId: GIRDLE, characterId: t.greta.id, how: "sr" }]);
    expect(await bonus()).toBe(0);
  });
});

describe("saisie à la main et bilan de l'addon", () => {
  it("bilan reçu après : le même objet compte une fois, la façon saisie l'emporte, le reste s'ajoute", async () => {
    const t = await guild();
    await t.add([{ itemId: GIRDLE, characterId: t.greta.id, how: "bis" }, { itemId: RING, characterId: t.vex.id, how: "ms" }]);
    await t.addon([{ itemId: GIRDLE, name: "Greta", at: t.at + 100, boss: "Ragnaros" }]);
    const c = await t.counts();
    expect(c.Greta).toMatchObject({ own: 1, bis: 1 });
    expect(c.Vex).toMatchObject({ own: 1, ms: 1 });
    const v = await t.view();
    expect(v).toMatchObject({ addon: true });
    expect(v.loot).toHaveLength(2);
    expect(v.loot[0]).toMatchObject({ boss: "Ragnaros", method: "council", response: "bis", manual: { merged: true } });
  });

  it("joueur de passage du même prénom qu'un perso de la guilde : la ligne de l'addon reste au perso", async () => {
    const t = await guild();
    await t.addon([{ itemId: GIRDLE, name: "Greta", at: t.at, boss: "" }, { itemId: RING, name: "Zorglub", at: t.at, boss: "" }]);
    await t.add([{ itemId: GIRDLE, name: "Greta", how: "none" }, { itemId: RING, name: "Zorglub", how: "none" }]);
    expect((await t.counts()).Greta!.own).toBe(1);
    const v = await t.view();
    expect(v.loot.map((l: { name: string; outsider: boolean; also: string | null }) => [l.name, l.outsider, l.also])).toEqual([["Greta", false, null], ["Zorglub", true, null], ["Greta", true, "Greta"]]);
  });

  it("sans précision : la façon relevée par l'addon reste", async () => {
    const t = await guild();
    await t.addon([{ itemId: GIRDLE, name: "Greta", at: t.at, boss: "", method: "roll", detail: "MS 87" }]);
    await t.add([{ itemId: GIRDLE, characterId: t.greta.id, how: "none" }]);
    expect((await t.counts()).Greta).toMatchObject({ own: 1, ms: 1 });
  });

  it("deux exemplaires au même perso, un seul vu par l'addon : deux comptés", async () => {
    const t = await guild();
    await t.add([{ itemId: RING, characterId: t.greta.id, how: "none" }, { itemId: RING, characterId: t.greta.id, how: "none" }]);
    await t.addon([{ itemId: RING, name: "Greta", at: t.at, boss: "" }]);
    expect((await t.counts()).Greta!.own).toBe(2);
  });

  it("noté chez un autre par l'addon : les deux lignes, avec « aussi »", async () => {
    const t = await guild();
    await t.addon([{ itemId: GIRDLE, name: "Vex", at: t.at, boss: "" }]);
    await t.add([{ itemId: GIRDLE, characterId: t.greta.id, how: "bis" }]);
    const v = await t.view();
    expect(v.loot.map((l: { name: string; also: string | null }) => [l.name, l.also])).toEqual([["Vex", null], ["Greta", "Vex"]]);
  });

  it("objet à remettre à Greta, saisi pour Greta : remis, compté une fois", async () => {
    const t = await guild();
    await t.addon([{ itemId: GIRDLE, name: "Vex", at: t.at, boss: "", method: "council", response: "bis", state: "hand", want: "Greta" }]);
    await t.add([{ itemId: GIRDLE, characterId: t.greta.id, how: "none" }]);
    const c = await t.counts();
    expect([c.Greta!.bis, c.Vex!.own]).toEqual([1, 0]);
    expect((await t.view()).loot).toMatchObject([{ name: "Greta", held: null, gameName: "Vex" }]);
  });

  it("une exclusion de la ligne de l'addon tient, la saisie supprimée rend la ligne de l'addon", async () => {
    const t = await guild();
    await t.addon([{ itemId: GIRDLE, name: "Greta", at: t.at, boss: "" }]);
    const id = (await t.add([{ itemId: GIRDLE, characterId: t.greta.id, how: "bis" }])).json().ids[0];
    const l = (await t.view()).loot[0];
    await t.gm.c.put(`${t.url}/loot-exclusions`, { itemId: GIRDLE, name: l.gameName, at: l.at, excluded: true });
    expect((await t.counts()).Greta!.own).toBe(0);
    await t.gm.c.put(`${t.url}/loot-exclusions`, { itemId: GIRDLE, name: l.gameName, at: l.at, excluded: false });
    await t.gm.c.del(`${t.url}/manual-loot/${id}`);
    expect((await t.counts()).Greta).toMatchObject({ own: 1, bis: 0 });
  });
});

describe("présence notée à la main", () => {
  it("coché présent (même au banc), inscrit non coché absent ; le bilan de l'addon la remplace", async () => {
    const t = await guild({ signup: { greta: "bench", vex: "present" } });
    const m = (await t.gm.c.get(`${t.url}/manual`)).json();
    expect(m.present).toBeNull();
    expect(Object.fromEntries(m.characters.map((c: { name: string; signup: string | null }) => [c.name, c.signup]))).toEqual({ Greta: "bench", Vex: "present" });
    expect((await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [t.greta.id] })).statusCode).toBe(200);
    const of = (a: { characters: { name: string; cells: (string | null)[] }[] }) => Object.fromEntries(a.characters.map(c => [c.name, c.cells[0]]));
    expect(of(await t.attendance())).toEqual({ Greta: "present", Vex: "absent" });
    const v = await t.view();
    expect(v).toMatchObject({ addon: false, hasPresence: true, presence: { by: "Maitre" }, loot: [] });
    expect(v.attendance.map((a: { name: string; status: string; first: number | null }) => [a.name, a.status, a.first])).toEqual([["Greta", "present", null], ["Vex", "absent", null]]);
    const sheet = (await t.gm.c.get(`/api/groups/${t.g.id}/members/${t.p1.user.id}/sheet`)).json();
    expect(sheet.attendance).toMatchObject({ raids: 1, attended: 1 });
    await t.addon([], ["Vex"]);
    expect((await t.view()).presence).toBeNull();
    expect(of(await t.attendance()).Vex).toBe("present");
    expect((await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [t.vex.id] })).statusCode).toBe(409);
  });
  it("un perso noté puis sorti de la guilde : montré, et la présence reste modifiable", async () => {
    const t = await guild();
    await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [t.greta.id, t.vex.id] });
    await t.db.delete(groupCharacters).where(eq(groupCharacters.characterId, t.vex.id));
    const m = (await t.gm.c.get(`${t.url}/manual`)).json();
    expect(m.characters.map((c: { name: string }) => c.name)).toContain("Vex");
    expect(m.characters.find((c: { name: string }) => c.name === "Vex").left).toBe(true);
    expect((await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [t.greta.id, t.vex.id] })).statusCode).toBe(200);
    expect((await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [t.greta.id] })).statusCode).toBe(200);
    expect((await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [t.vex.id] })).statusCode).toBe(400);
  });
  it("liste vide : la présence est retirée", async () => {
    const t = await guild();
    await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [t.greta.id, t.greta.id] });
    expect((await t.gm.c.get(`${t.url}/manual`)).json().present).toEqual([t.greta.id]);
    await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [] });
    expect(await t.view()).toBeNull();
  });
});

describe("liste collée", () => {
  it("reconnaît, corrige, signale", async () => {
    const t = await guild();
    await t.add([{ itemId: RING, characterId: t.vex.id, how: "ms" }]);
    const r = (await t.gm.c.post(`${t.url}/manual-loot/parse`, { text: [
      "Greta - Onslaught Girdle - BiS",
      "band of accuria - vex - MS",
      "Greta - Cloak of the Shrouded Mist",
      "Zorglub - Thunderfury, Blessed Blade of the Windseeker",
      "Greta - Épée inconnue",
      "n'importe quoi",
      "Vex - https://www.wowhead.com/forever/item=17102/cloak",
    ].join("\n") })).json().rows;
    expect(r).toMatchObject([
      { status: "ok", characterId: t.greta.id, name: "Greta", itemId: GIRDLE, itemName: "Onslaught Girdle", how: "bis", fixed: false, dup: false },
      { status: "ok", characterId: t.vex.id, itemId: RING, how: "ms", dup: true },
      { status: "ok", itemId: CLOAK, itemName: "Cloak of the Shrouded Mists", fixed: true },
      { status: "outsider", characterId: null, name: "Zorglub", itemId: 19019 },
      { status: "noitem", name: "Greta", itemId: null },
      { status: "format" },
      { status: "ok", characterId: t.vex.id, itemId: CLOAK },
    ]);
  });
  it("persos : prénom exact d'abord, homonymes et noms approchants signalés", async () => {
    const t = await guild();
    for (const name of ["Greta Vale", "Marina Stone", "Marina Vale", "Karina", "Thoral"]) {
      const [c] = await t.db.insert(characters).values({ userId: t.p1.user.id, name, race: "Orc", cls: "Shaman", spec1: "Restoration" } as never).returning({ id: characters.id });
      await t.db.insert(groupCharacters).values({ groupId: t.g.id, characterId: c!.id, userId: t.p1.user.id });
    }
    const parse = async (text: string) => (await t.gm.c.post(`${t.url}/manual-loot/parse`, { text })).json().rows;
    expect(await parse("Marina - Onslaught Girdle\nMarina Vale - Onslaught Girdle\nThoran - Onslaught Girdle\nVex - https://www.wowhead.com/forever/item=19137 - désenchanté\nVex - [Onslaught Girdle](https://www.wowhead.com/forever/item=19137)\nGreta - Onslaught Girdle")).toMatchObject([
      { name: "Marina Stone", who: "several" }, { name: "Marina Vale", who: "exact" }, { name: "Thoral", who: "near" }, { name: "Vex", who: "exact", rest: "désenchanté" }, { name: "Vex", itemId: GIRDLE, rest: "" },
      { name: "Greta", who: "exact" }, // inscrite au raid : elle l'emporte sur Greta Vale
    ]);
  });
  it("recherche d'objet : base du jeu, et butin connu du raid", async () => {
    const t = await guild();
    expect((await t.gm.c.get(`${t.url}/manual/items?q=onslau`)).json().items).toMatchObject([{ id: GIRDLE, name: "Onslaught Girdle", quality: 4 }]);
    await t.db.update(raids).set({ name: "Barrow Deeps" }).where(eq(raids.id, t.raid.id));
    const m = (await t.gm.c.get(`${t.url}/manual`)).json();
    expect(m.bosses.map((b: { boss: string }) => b.boss)).toContain("Chillhowl");
    expect(m.bosses.find((b: { boss: string }) => b.boss === "Chillhowl").items.length).toBeGreaterThan(0);
  });
});
