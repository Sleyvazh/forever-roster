import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { gameItems, groupCharacters, raids } from "../src/db/schema";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/** Liste de Softres.it collée par un officier (28/12/2026) : joueurs reconnus ou de passage, export pour l'addon, SR+. */
let env: TestEnv;
const A = 19137, B = 19138, X = 99999991;
beforeAll(async () => {
  env = await setup();
  await env.app.ctx.db.insert(gameItems).values([[A, "Onslaught Girdle"], [B, "Band of Accuria"]]
    .map(([id, name]) => ({ id: id as number, name: name as string, quality: 4, itemLevel: 70, reqLevel: 60, classId: 4, subclassId: 0, inventoryType: 6 }))).onConflictDoNothing();
});
afterAll(async () => { await env.close(); });

const HEAD = "Item,ItemId,From,Name,Class,Spec,Note,Plus,Date";
const csv = (...rows: [number, string, string?, string?][]) => [HEAD, ...rows.map(([id, name, cls = "", note = ""]) => `"Objet de la liste","${id}","Boss","${name}","${cls}","","${note}","0","2026-12-28"`)].join("\n");

/** Greta (officière) et Tournicoti Ventfeuille (membre) ; raid en soft reserve dans 2 jours. */
async function guild(extra: object = {}) {
  const gm = await signedIn(env, "Maitre"), p = await signedIn(env, "Joueur");
  const g = (await gm.c.post("/api/groups", { name: "Kill Brill" })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 5, expiresInHours: 24 })).json().invite;
  await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const char = async (c: typeof gm.c, name: string, cls: string, spec1: string, race = "Orc") => (await c.post("/api/characters", { name, race, cls, spec1 })).json().character as { id: string; name: string };
  const greta = await char(gm.c, "Greta", "Warrior", "Protection"), tour = await char(p.c, "Tournicoti Ventfeuille", "Druid", "Feral Cat", "Tauren");
  const raid = async (days: number) => {
    const r = (await gm.c.post(`/api/groups/${g.id}/raids`, { name: "Barrow Deeps", scheduledAt: new Date(Date.now() + days * 86400e3).toISOString(), lootMode: "softres", ...extra })).json().raid;
    const url = `/api/groups/${g.id}/raids/${r.id}`;
    // S'inscrire range le perso dans la guilde
    await gm.c.put(`${url}/signup`, { status: "present", characterId: greta.id });
    await p.c.put(`${url}/signup`, { status: "present", characterId: tour.id });
    return { id: r.id as string, url };
  };
  return { gm, p, g, greta, tour, raid };
}
const who = (v: { items: { item: { id: number }; reservers: { name: string }[] }[] }, id: number) => v.items.find(i => i.item.id === id)?.reservers.map(r => r.name) ?? [];

describe("liste de Softres.it", () => {
  it("vérifier puis enregistrer : persos reconnus, nom approchant, joueur de passage, objet inconnu", async () => {
    const t = await guild(), r = await t.raid(2);
    const text = csv([A, "Greta", "Warrior"], [B, "Tournicotti", "Druid"], [A, "Zog", "Rogue", "si dispo"], [X, "Zog", "Rogue"], [A, "Greta", "Warrior"]);
    const seen = (await t.gm.c.post(`${r.url}/softres`, { text })).json();
    expect(seen).toMatchObject({ reserves: 4, duplicates: 1, ignored: [] });
    expect(seen.players.map((p: { name: string; how: string; characterId: string | null }) => [p.name, p.how, p.characterId])).toEqual([["Greta", "exact", t.greta.id], ["Tournicotti", "near", t.tour.id], ["Zog", "none", null]]);
    expect(seen.players[2].items[1]).toMatchObject({ id: X, name: "Objet de la liste", known: false });
    expect((await t.gm.c.get(`${r.url}/soft-reserves`)).json().softres).toBeNull(); // rien d'enregistré

    const v = (await t.gm.c.post(`${r.url}/softres`, { text, apply: true, links: { Tournicotti: t.tour.id } })).json().view;
    expect(v).toMatchObject({ total: 4, players: 3, softres: { by: "Maitre" } });
    expect(who(v, A).sort()).toEqual(["Greta", "Zog"]);
    expect(who(v, B)).toEqual(["Tournicoti Ventfeuille"]);
    expect(v.items.find((i: { item: { id: number } }) => i.item.id === X).item.name).toBe("Objet de la liste");
    // Le joueur voit la sienne, et ne réserve plus sur le site
    const mine = (await t.p.c.get(`${r.url}/soft-reserves`)).json();
    expect(mine.items.find((i: { item: { id: number } }) => i.item.id === B).reservers[0].mine).toBe(true);
    expect((await t.p.c.put(`${r.url}/soft-reserves`, { characterId: t.tour.id, itemId: A })).json().error).toMatch(/Softres\.it/);
  });

  it("l'addon reçoit la liste, joueurs de passage compris (prénoms)", async () => {
    const t = await guild(), r = await t.raid(1);
    await t.gm.c.post(`${r.url}/softres`, { text: csv([A, "Zog Dunmore", "Rogue"], [A, "Tournicoti", "Druid"]), apply: true });
    const frg = (await t.gm.c.get("/api/addon/export")).body as string;
    const line = frg.split(/\\n|\n/).find(l => l.startsWith(`S;${r.id};${A};`));
    expect(line!.split(";")[3]!.split(",").sort()).toEqual(["Tournicoti:0", "Zog:0"]);
  });

  it("prénom en minuscules écrit comme en jeu ; même prénom, autre classe : à vérifier", async () => {
    const t = await guild(), r = await t.raid(1);
    const text = csv([A, "zog", "Rogue"], [A, "Greta", "Priest"]);
    expect((await t.gm.c.post(`${r.url}/softres`, { text })).json().players.map((p: { how: string }) => p.how)).toEqual(["none", "class"]);
    const v = (await t.gm.c.post(`${r.url}/softres`, { text, apply: true, links: { Greta: null } })).json().view;
    expect(v.items[0].reservers.map((x: { name: string; characterId: string | null }) => [x.name, x.characterId]).sort()).toEqual([["Greta", null], ["Zog", null]]);
  });

  it("SR+ : objet donné à la main à un joueur de passage ; joueur de passage devenu membre", async () => {
    const t = await guild(), old = await t.raid(1), next = await t.raid(8);
    await t.gm.c.post(`${old.url}/softres`, { text: csv([A, "Zog"], [B, "Zog"], [A, "Mira"]), apply: true });
    await env.app.ctx.db.update(raids).set({ scheduledAt: new Date(Date.now() - 86400e3) }).where(eq(raids.id, old.id));
    expect((await t.gm.c.post(`${old.url}/manual-loot`, { items: [{ itemId: B, name: "Zog", how: "sr" }] })).statusCode).toBe(201);
    const mira = (await t.gm.c.post("/api/characters", { name: "Mira", race: "Undead", cls: "Priest", spec1: "Holy" })).json().character;
    await env.app.ctx.db.insert(groupCharacters).values({ groupId: t.g.id, characterId: mira.id, userId: t.gm.user.id, isMain: false }).onConflictDoNothing();
    await t.gm.c.post(`${next.url}/softres`, { text: csv([A, "Zog"], [B, "Zog"], [A, "Mira"]), apply: true });
    const v = (await t.gm.c.get(`${next.url}/soft-reserves`)).json();
    expect(v.items.flatMap((i: { item: { id: number }; reservers: { name: string; bonus: number; characterId: string | null }[] }) => i.reservers.map(x => [i.item.id, x.name, !!x.characterId, x.bonus])).sort())
      .toEqual([[A, "Mira", true, 10], [A, "Zog", false, 10], [B, "Zog", false, 0]]);
  });

  it("remplacer, ajouter une seconde feuille, retirer une ligne, retirer la liste : les réservations du site reviennent", async () => {
    const t = await guild(), r = await t.raid(2);
    await t.p.c.put(`${r.url}/soft-reserves`, { characterId: t.tour.id, itemId: A });
    const send = async (text: string, mode: string) => (await t.gm.c.post(`${r.url}/softres`, { text, mode, apply: true })).json().view;
    expect(who(await send(csv([B, "Greta"]), "replace"), A)).toEqual([]);
    expect((await send(csv([B, "Greta"], [B, "Zog"]), "add")).total).toBe(2);
    let v = await send(csv([B, "Zog"]), "replace");
    expect(who(v, B)).toEqual(["Zog"]);
    v = (await t.gm.c.del(`${r.url}/softres?entryId=${v.items[0].reservers[0].entryId}`)).json();
    expect([v.total, !!v.softres]).toEqual([0, true]);
    v = (await t.gm.c.del(`${r.url}/softres`)).json();
    expect([v.softres, who(v, A)]).toEqual([null, ["Tournicoti Ventfeuille"]]);
  });

  it("réservations cachées : un membre ne voit que les siennes ; SR+ d'un raid à l'autre, joueur de passage compris", async () => {
    const t = await guild({ srHidden: true }), old = await t.raid(1), next = await t.raid(8);
    await t.gm.c.post(`${old.url}/softres`, { text: csv([A, "Greta"], [A, "Zog"], [B, "Zog"]), apply: true });
    await env.app.ctx.db.update(raids).set({ scheduledAt: new Date(Date.now() - 86400e3) }).where(eq(raids.id, old.id));
    expect((await t.gm.c.post("/api/raid-logs", { raidId: old.id, start: 1000, end: 9000, recorder: "Greta", attendees: [{ name: "Greta", first: 1000, last: 9000, samples: 80 }, { name: "Zog", first: 1000, last: 9000, samples: 80 }],
      loot: [{ itemId: B, name: "Zog", at: 3000, boss: "", method: "sr" }] })).statusCode).toBe(200);
    await t.gm.c.post(`${next.url}/softres`, { text: csv([A, "Greta"], [A, "Zog"], [B, "Zog"], [B, "Tournicoti"]), apply: true });
    const v = (await t.gm.c.get(`${next.url}/soft-reserves`)).json();
    const bonus = v.items.flatMap((i: { item: { id: number }; reservers: { name: string; bonus: number }[] }) => i.reservers.map(x => [i.item.id, x.name, x.bonus])).sort();
    expect(bonus).toEqual([[A, "Greta", 10], [A, "Zog", 10], [B, "Tournicoti Ventfeuille", 0], [B, "Zog", 0]]);
    expect((await t.p.c.get(`${next.url}/soft-reserves`)).json()).toMatchObject({ hidden: true, total: 4, items: [{ item: { id: B }, reservers: [{ mine: true }] }] });
  });

  it("refus : membre, mauvais mode, code Gargul, autre texte, perso hors de la guilde", async () => {
    const t = await guild(), r = await t.raid(2), text = csv([A, "Greta"]);
    expect((await t.p.c.post(`${r.url}/softres`, { text, apply: true })).statusCode).toBe(403);
    expect((await t.p.c.del(`${r.url}/softres`)).statusCode).toBe(403);
    expect((await t.gm.c.post(`${r.url}/softres`, { text: "eNqVkE1qwzAQha8SZm2DZMd27F1KoYtAKW2zKl2M5YkjIktGkkNC" })).json().error).toMatch(/Gargul/);
    expect((await t.gm.c.post(`${r.url}/softres`, { text: "Greta : ceinture" })).json().error).toMatch(/CSV/);
    expect((await t.gm.c.post(`${r.url}/softres`, { text, apply: true, links: { Greta: "00000000-0000-4000-8000-000000000000" } })).statusCode).toBe(400);
    await t.gm.c.patch(`${r.url}/loot`, { lootMode: "council" });
    expect((await t.gm.c.post(`${r.url}/softres`, { text, apply: true })).statusCode).toBe(400);
  });
});
