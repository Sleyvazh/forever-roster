import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lootSettings } from "@forever/game-data";
import { eq, inArray } from "drizzle-orm";
import { characters, lootExclusions, lootReceivers, raids, softReserves } from "../src/db/schema";
import { srBonuses } from "../src/lib/loot";
import { findDrop, matchDrops } from "../src/lib/loot-receivers";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });

type Row = { name: string; own: number; count: number; bis: number; upgrade: number; ms: number };
const NOW = () => Math.floor(Date.now() / 1000);

/** Une guilde : Maître (officier), Thalion (membre 1), Vex (membre 2), Pikou (membre 3). Un raid relevé avec le butin donné. */
async function guild(loot: (at: number) => object[], opts: { ago?: number } = {}) {
  const gm = await signedIn(env, "Maitre"), p1 = await signedIn(env, "JoueurUn"), p2 = await signedIn(env, "JoueurDeux"), p3 = await signedIn(env, "JoueurTrois");
  const g = (await gm.c.post("/api/groups", { name: "Les Receveurs" })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 5, expiresInHours: 24 })).json().invite;
  await p1.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  await p2.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  await p3.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const mk = async (p: typeof p1, name: string, cls: string, spec: string, race = "Orc") => { const r = await p.c.post("/api/characters", { name, race, cls, spec1: spec }); if (r.statusCode >= 300) throw new Error(r.body); return r.json().character; };
  const thalion = await mk(p1, "Thalion", "Warrior", "Protection"), pikou = await mk(p3, "Pikou", "Priest", "Holy", "Undead"), vex = await mk(p2, "Vex", "Rogue", "Combat");
  const at = NOW() - (opts.ago ?? 600);
  const raid = (await gm.c.post(`/api/groups/${g.id}/raids`, { name: "Molten Core", scheduledAt: new Date(at * 1000).toISOString() })).json().raid;
  for (const [p, c] of [[p1, thalion], [p2, vex], [p3, pikou]] as const) await p.c.put(`/api/groups/${g.id}/raids/${raid.id}/signup`, { status: "present", characterId: c.id });
  const send = async (items: object[]) => {
    const r = await gm.c.post("/api/raid-logs", { raidId: raid.id, start: at - 60, end: at + 3600, recorder: "Maitre", attendees: [], loot: items });
    expect(r.statusCode).toBe(200);
  };
  const items = loot(at);
  await send(items);
  const url = `/api/groups/${g.id}/raids/${raid.id}`;
  const counts = async () => {
    const r = (await p2.c.get(`/api/groups/${g.id}/loot-counts`)).json();
    return Object.fromEntries(r.rows.map((x: Row) => [x.name, x])) as Record<string, Row>;
  };
  const change = (body: object, who = gm) => who.c.put(`${url}/loot-receiver`, body);
  const view = async () => (await p2.c.get(url)).json().log;
  return { gm, p1, p2, g, raid, thalion, pikou, vex, at, items, send, url, counts, change, view };
}

describe("changement de receveur (suivi du butin)", () => {
  it("un objet en attente chez le ML ne compte pour personne", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml", state: "wait" }]);
    expect((await t.counts()).Thalion).toMatchObject({ own: 0, count: 0 });
    const l = (await t.view()).loot[0];
    expect(l).toMatchObject({ held: "wait", skip: "en attente", want: null, from: null, reassigned: null });
  });

  it("Changer le receveur : compté pour le nouveau, plus pour l'ancien", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "council", response: "bis" }]);
    let c = await t.counts();
    expect([c.Thalion!.own, c.Vex!.own]).toEqual([1, 0]);
    const r = await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id });
    expect(r.statusCode).toBe(200);
    c = await t.counts();
    expect([c.Thalion!.own, c.Vex!.own]).toEqual([0, 1]);
    expect(c.Vex).toMatchObject({ bis: 1 });
    const l = (await t.view()).loot[0];
    expect(l).toMatchObject({ name: "Vex", characterId: t.vex.id, reassigned: { by: "Maitre", previous: "Thalion" } });
  });

  it("à remettre donné au gagnant prévu : prend l'attribution", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "council", response: "bis", state: "hand", want: "Pikou" }]);
    expect((await t.counts()).Pikou).toMatchObject({ own: 0 });
    expect((await t.view()).loot[0]).toMatchObject({ held: "hand", want: "Pikou", skip: "à remettre" });
    await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.pikou.id });
    expect((await t.counts()).Pikou).toMatchObject({ own: 1, bis: 1 });
    expect((await t.view()).loot[0]).toMatchObject({ held: null, want: null, skip: null, method: "council", response: "bis" });
  });

  it("à remettre donné à un autre : maître du butin, sans catégorie", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "council", response: "bis", detail: "x", state: "hand", want: "Pikou" }]);
    await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id });
    expect((await t.counts()).Vex).toMatchObject({ own: 1, count: 1, bis: 0, upgrade: 0, ms: 0 });
    expect((await t.view()).loot[0]).toMatchObject({ method: "ml", response: null, detail: "", held: null });
  });

  it("survit à un nouvel envoi du bilan, heure décalée d'une seconde", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml", state: "wait" }]);
    await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id });
    await t.send([{ itemId: 16833, name: "Thalion", at: t.at + 1, boss: "Lucifron", method: "ml", state: "wait" }]);
    expect((await t.counts()).Vex).toMatchObject({ own: 1 });
    expect((await t.counts()).Thalion).toMatchObject({ own: 0 });
    expect((await t.view()).loot[0]).toMatchObject({ name: "Vex", at: t.at + 1 });
  });

  it("characterId null annule le changement", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml" }]);
    await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id });
    expect((await t.counts()).Vex).toMatchObject({ own: 1 });
    expect((await t.change({ itemId: 16833, at: t.at, name: "Vex", characterId: null })).statusCode).toBe(200);
    const c = await t.counts();
    expect([c.Thalion!.own, c.Vex!.own]).toEqual([1, 0]);
    expect((await t.view()).loot[0].reassigned).toBeNull();
  });

  it("réservé aux officiers", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml" }]);
    expect((await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id }, t.p1)).statusCode).toBe(403);
  });

  it("objet introuvable → 404 ; perso hors de la guilde → 400", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml" }]);
    const nope = await t.change({ itemId: 99999, at: t.at, name: "Thalion", characterId: t.vex.id });
    expect(nope.statusCode).toBe(404);
    expect(nope.json().error ?? nope.json().message).toMatch(/Objet introuvable/);
    expect((await t.change({ itemId: 16833, at: t.at + 5, name: "Thalion", characterId: t.vex.id })).statusCode).toBe(404);
    const stranger = await signedIn(env, "Etranger");
    const ghost = (await stranger.c.post("/api/characters", { name: "Orvane", race: "Orc", cls: "Mage", spec1: "Fire" })).json().character;
    const out = await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: ghost.id });
    expect(out.statusCode).toBe(400);
    expect(out.json().error ?? out.json().message).toMatch(/pas dans la guilde/);
  });

  it("l'exclusion suit l'objet quand il change de main", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml" }, { itemId: 16834, name: "Thalion", at: at + 1, boss: "Lucifron", method: "ml" }]);
    expect((await t.gm.c.put(`${t.url}/loot-exclusions`, { itemId: 16833, name: "Thalion", at: t.at, excluded: true })).statusCode).toBe(200);
    expect((await t.counts()).Thalion).toMatchObject({ own: 1 });
    // Bilan renvoyé avec un autre receveur : l'exclusion suit l'objet
    await t.send([{ itemId: 16833, name: "Vex", at: t.at, boss: "Lucifron", method: "ml" }, { itemId: 16834, name: "Thalion", at: t.at + 1, boss: "Lucifron", method: "ml" }]);
    let c = await t.counts();
    expect([c.Vex!.own, c.Thalion!.own]).toEqual([0, 1]);
    expect((await t.view()).loot.map((l: { excluded: boolean }) => l.excluded)).toEqual([true, false]);
    // Et après un changement de receveur
    await t.change({ itemId: 16834, at: t.at + 1, name: "Thalion", characterId: t.pikou.id });
    await t.change({ itemId: 16833, at: t.at, name: "Vex", characterId: t.pikou.id });
    c = await t.counts();
    expect([c.Pikou!.own, c.Vex!.own, c.Thalion!.own]).toEqual([1, 0, 0]);
  });

  it("coche la case BiS du nouveau receveur", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml" }]);
    await t.p2.c.patch(`/api/characters/${t.vex.id}`, { gear: { Head: { bis: "Casque", bisId: 16833 } } });
    const got = async () => (await t.p2.c.get(`/api/characters/${t.vex.id}`)).json().character.gear.Head?.got;
    expect(await got()).toBeFalsy();
    await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id });
    expect(await got()).toBe(true);
    expect((await t.view()).loot[0].bis).toBe(true);
  });

  it("un objet en attente ne coche pas la case BiS du ML qui le garde", async () => {
    const t = await guild(() => []);
    await t.p1.c.patch(`/api/characters/${t.thalion.id}`, { gear: { Head: { bis: "Casque", bisId: 16833 } } });
    await t.send([{ itemId: 16833, name: "Thalion", at: t.at, boss: "Lucifron", method: "ml", state: "wait" }]);
    expect((await t.p1.c.get(`/api/characters/${t.thalion.id}`)).json().character.gear.Head?.got).toBeFalsy();
  });

  it("bilan : held 'kept' après 2 h, guildCharacters avec inRaid", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml", state: "hand", want: "Pikou", from: "Vex" }], { ago: 7300 });
    const log = await t.view();
    expect(log.loot[0]).toMatchObject({ held: "kept", skip: "gardé", want: "Pikou", from: "Vex" });
    expect((await t.counts()).Thalion).toMatchObject({ own: 0 });
    expect(log.guildCharacters.map((c: { name: string }) => c.name).sort()).toEqual(["Pikou", "Thalion", "Vex"]);
    expect(log.guildCharacters[0]).toEqual(expect.objectContaining({ id: expect.any(String), cls: expect.any(String), inRaid: expect.any(Boolean) }));
  });

  it("Présence et fiche du joueur montrent l'objet au nouveau receveur", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "council", response: "bis" }]);
    await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id });
    const att = (await t.p2.c.get(`/api/groups/${t.g.id}/attendance`)).json();
    const by = Object.fromEntries(att.characters.map((c: { name: string; loot: number; counted: number }) => [c.name, c]));
    expect([by.Vex.loot, by.Vex.counted]).toEqual([1, 1]);
    expect(by.Thalion?.loot ?? 0).toBe(0);
    const vexUser = (await t.p2.c.get("/api/auth/me")).json().user.id;
    const sheet = (await t.gm.c.get(`/api/groups/${t.g.id}/members/${vexUser}/sheet`)).json();
    expect(sheet.loot).toHaveLength(1);
    expect(sheet.loot[0]).toMatchObject({ itemId: 16833, character: "Vex", skip: null });
    const mine = (await t.p1.c.get(`/api/groups/${t.g.id}/members/${(await t.p1.c.get("/api/auth/me")).json().user.id}/sheet`)).json();
    expect(mine.loot).toHaveLength(0);
  });

  it("après un nouvel envoi, annuler puis changer de nouveau ne laisse qu'une ligne", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml", state: "wait" }]);
    const rows = async () => (await env.app.ctx.db.select().from(lootReceivers).where(eq(lootReceivers.raidId, t.raid.id))).length;
    await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id });
    await t.send([{ itemId: 16833, name: "Thalion", at: t.at + 1, boss: "Lucifron", method: "ml", state: "wait" }]);
    // Changer encore : la ligne existante est remplacée, pas doublée
    expect((await t.change({ itemId: 16833, at: t.at + 1, name: "Thalion", characterId: t.pikou.id })).statusCode).toBe(200);
    expect(await rows()).toBe(1);
    let c = await t.counts();
    expect([c.Pikou!.own, c.Vex!.own, c.Thalion!.own]).toEqual([1, 0, 0]);
    // Annuler avec le nom affiché, puis avec le nom du bilan
    expect((await t.change({ itemId: 16833, at: t.at + 1, name: "Pikou", characterId: null })).statusCode).toBe(200);
    expect(await rows()).toBe(0);
    c = await t.counts();
    expect([c.Pikou!.own, c.Vex!.own, c.Thalion!.own]).toEqual([0, 0, 0]);
    // Un envoi qui renomme l'objet (échange suivi) : annuler tient aussi
    await t.change({ itemId: 16833, at: t.at + 1, name: "Thalion", characterId: t.vex.id });
    await t.send([{ itemId: 16833, name: "Pikou", at: t.at + 1, boss: "Lucifron", method: "ml", from: "Thalion" }]);
    expect((await t.counts()).Vex).toMatchObject({ own: 1 });
    await t.change({ itemId: 16833, at: t.at + 1, name: "Vex", characterId: null });
    expect(await rows()).toBe(0);
    expect((await t.counts()).Pikou).toMatchObject({ own: 1 });
  });

  it("l'exclusion se retire après un changement de receveur ou un nouvel envoi, sans doublon", async () => {
    const t = await guild(at => [{ itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml" }]);
    const rows = async () => (await env.app.ctx.db.select().from(lootExclusions).where(eq(lootExclusions.raidId, t.raid.id))).length;
    const excl = (body: object) => t.gm.c.put(`${t.url}/loot-exclusions`, { itemId: 16833, ...body });
    await excl({ name: "Thalion", at: t.at, excluded: true });
    await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id });
    const l = (await t.view()).loot[0];
    // gameName reste le nom du bilan, même après un changement de receveur
    expect(l).toMatchObject({ name: "Vex", gameName: "Thalion", excluded: true });
    // le site envoie gameName ; le nom affiché passe aussi
    expect((await excl({ name: l.gameName, at: t.at, excluded: true })).statusCode).toBe(200);
    expect(await rows()).toBe(1);
    await t.send([{ itemId: 16833, name: "Thalion", at: t.at + 1, boss: "Lucifron", method: "ml" }]);
    expect((await t.view()).loot[0].excluded).toBe(true);
    await excl({ name: "Vex", at: t.at + 1, excluded: false });
    expect(await rows()).toBe(0);
    expect((await t.view()).loot[0].excluded).toBe(false);
    expect((await t.counts()).Vex).toMatchObject({ own: 1 });
  });

  it("deux exemplaires gardés, nouvel envoi décalé d'une seconde : chacun reste à son receveur", async () => {
    const t = await guild(at => [
      { itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml", state: "wait" },
      { itemId: 16833, name: "Thalion", at: at + 1, boss: "Lucifron", method: "ml", state: "wait" }]);
    await t.change({ itemId: 16833, at: t.at, name: "Thalion", characterId: t.vex.id });
    await t.change({ itemId: 16833, at: t.at + 1, name: "Thalion", characterId: t.pikou.id });
    let c = await t.counts();
    expect([c.Vex!.own, c.Pikou!.own, c.Thalion!.own]).toEqual([1, 1, 0]);
    await t.send([
      { itemId: 16833, name: "Thalion", at: t.at + 1, boss: "Lucifron", method: "ml", state: "wait" },
      { itemId: 16833, name: "Thalion", at: t.at + 2, boss: "Lucifron", method: "ml", state: "wait" }]);
    c = await t.counts();
    expect([c.Vex!.own, c.Pikou!.own, c.Thalion!.own]).toEqual([1, 1, 0]);
    const log = await t.view();
    expect(log.loot.map((l: { name: string }) => l.name).sort()).toEqual(["Pikou", "Vex"]);
    expect(log.loot.every((l: { held: string | null }) => l.held === null)).toBe(true);
  });

  it("Présence & butin : un objet gardé par le ML n'est ni dans ses objets relevés ni son dernier objet", async () => {
    const t = await guild(at => [
      { itemId: 16834, name: "Thalion", at, boss: "Lucifron", method: "council", response: "bis" },
      { itemId: 16833, name: "Thalion", at: at + 10, boss: "Lucifron", method: "ml", state: "wait" },
      { itemId: 16835, name: "Thalion", at: at + 20, boss: "Lucifron", method: "sr", state: "hand", want: "Pikou" }]);
    const att = (await t.p2.c.get(`/api/groups/${t.g.id}/attendance`)).json();
    const thalion = att.characters.find((c: { name: string }) => c.name === "Thalion");
    expect(thalion).toMatchObject({ loot: 1, counted: 1, lastItem: { id: 16834 } });
  });

  it("historique SR+ : le receveur changé par un officier compte, un objet gardé par le ML non", async () => {
    const t = await guild(at => [
      { itemId: 16833, name: "Thalion", at, boss: "Lucifron", method: "ml", state: "wait" },
      { itemId: 16834, name: "Thalion", at: at + 1, boss: "Lucifron", method: "ml" },
      { itemId: 16835, name: "Pikou", at: at + 2, boss: "Lucifron", method: "sr" }]);
    const db = env.app.ctx.db;
    await db.update(raids).set({ lootMode: "softres" }).where(eq(raids.id, t.raid.id));
    const owner = new Map((await db.select({ id: characters.id, userId: characters.userId }).from(characters)
      .where(inArray(characters.id, [t.thalion.id, t.vex.id, t.pikou.id]))).map(c => [c.id, c.userId]));
    const reserves = [
      { characterId: t.thalion.id, name: "Thalion", itemId: 16833 },
      { characterId: t.vex.id, name: "Vex", itemId: 16834 },
      { characterId: t.pikou.id, name: "Pikou", itemId: 16835 }];
    await db.insert(softReserves).values(reserves.map(r => ({ raidId: t.raid.id, characterId: r.characterId, userId: owner.get(r.characterId)!, itemId: r.itemId })));
    // Le casque gardé par Thalion est remis à Vex, le collier noté pour Pikou est changé pour Vex
    expect((await t.change({ itemId: 16834, at: t.at + 1, name: "Thalion", characterId: t.vex.id })).statusCode).toBe(200);
    expect((await t.change({ itemId: 16835, at: t.at + 2, name: "Pikou", characterId: t.vex.id })).statusCode).toBe(200);
    const next = { id: t.raid.id, groupId: t.g.id, name: "Molten Core", scheduledAt: new Date(Date.now() + 86400e3) };
    const bonus = await srBonuses(db, next, reserves, lootSettings({ srPlus: true, srPlusStep: 10 }));
    expect(bonus.get(`id:${t.thalion.id}:16833`)).toBe(10); // en attente chez le ML : pas reçu
    expect(bonus.get(`id:${t.vex.id}:16834`)).toBe(0); // reçu par Vex (changement de receveur)
    expect(bonus.get(`id:${t.pikou.id}:16835`)).toBe(10); // plus à Pikou
  });

  it("matchDrops : un à un, heure exacte d'abord", () => {
    const loot = [{ itemId: 5, name: "A", at: 101 }, { itemId: 5, name: "A", at: 102 }];
    expect(matchDrops(loot, [{ itemId: 5, at: 100 }, { itemId: 5, at: 101 }])).toEqual([1, 0]);
    expect(matchDrops(loot, [{ itemId: 5, at: 101 }, { itemId: 5, at: 101 }])).toEqual([0, 1]);
    expect(matchDrops(loot, [{ itemId: 5, at: 90 }])).toEqual([-1]);
  });

  it("findDrop : heure exacte, puis prénom, 2 s au plus", () => {
    const loot = [{ itemId: 5, name: "Thalion-Royaume", at: 100 }, { itemId: 5, name: "Vex", at: 101 }, { itemId: 6, name: "Vex", at: 100 }];
    expect(findDrop(loot, 5, 100)).toBe(0);
    expect(findDrop(loot, 5, 101)).toBe(1);
    expect(findDrop(loot, 5, 100, "vex")).toBe(0); // l'heure exacte passe avant le prénom
    expect(findDrop(loot, 5, 102, "Vex")).toBe(1);
    expect(findDrop(loot, 5, 103)).toBe(1);
    expect(findDrop(loot, 5, 104)).toBe(-1);
    expect(findDrop(loot, 7, 100)).toBe(-1);
  });
});
