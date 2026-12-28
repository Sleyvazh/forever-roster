import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { gameItems, groupCharacters, raids, raidLogs } from "../src/db/schema";
import { ensureRecurringRaids } from "../src/lib/recurring";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/** Raid « 2 × 10 » (28/12/2026) : une page d'inscription, deux compos, un bilan par compo, la soirée compte pour un raid. */
let env: TestEnv;
const A = 19137, B = 19138;
beforeAll(async () => {
  env = await setup();
  await env.app.ctx.db.insert(gameItems).values([[A, "Onslaught Girdle"], [B, "Band of Accuria"]]
    .map(([id, name]) => ({ id: id as number, name: name as string, quality: 4, itemLevel: 70, reqLevel: 60, classId: 4, subclassId: 0, inventoryType: 6 }))).onConflictDoNothing();
});
afterAll(async () => { await env.close(); });

type Slot = { group: number; pos: number; characterId?: string };
/** Greta, Vex (compo 1), Zog, Mira (compo 2), tous inscrits ; raid commencé il y a 5 h. */
async function evening(format: object = { size: 10, comps: 2 }) {
  const gm = await signedIn(env, "Maitre"), p = await signedIn(env, "Joueur");
  const g = (await gm.c.post("/api/groups", { name: "Kill Brill" })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 5, expiresInHours: 24 })).json().invite;
  await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const others = [];
  for (const n of ["Un", "Deux", "Trois"]) { const o = await signedIn(env, n); const i = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 5, expiresInHours: 24 })).json().invite; await o.c.post("/api/groups/invites/accept", { token: tokenFrom(i.url) }); others.push(o); }
  const who = [p, ...others];
  const chars: { id: string; name: string }[] = [];
  for (const [i, [name, cls, spec]] of ([["Greta", "Warrior", "Protection"], ["Vex", "Shaman", "Restoration"], ["Zog", "Warrior", "Fury"], ["Mira", "Priest", "Holy"]] as const).entries()) {
    chars.push((await who[i]!.c.post("/api/characters", { name, race: name === "Mira" ? "Undead" : "Orc", cls, spec1: spec })).json().character);
  }
  const at = Math.floor(Date.now() / 1000) - 5 * 3600;
  const made = await gm.c.post(`/api/groups/${g.id}/raids`, { name: "Barrow Deeps", scheduledAt: new Date(at * 1000).toISOString(), ...format });
  expect(made.statusCode).toBe(201);
  const raid = made.json().raid, url = `/api/groups/${g.id}/raids/${raid.id}`;
  for (const [i, c] of chars.entries()) expect((await who[i]!.c.put(`${url}/signup`, { status: "present", characterId: c.id })).statusCode).toBe(200);
  const place = (slots: Slot[]) => gm.c.put(url, { name: "Barrow Deeps", scheduledAt: new Date(at * 1000).toISOString(), slots });
  const [greta, vex, zog, mira] = chars as [typeof chars[0], typeof chars[0], typeof chars[0], typeof chars[0]];
  const both = () => place([{ group: 1, pos: 1, characterId: greta.id }, { group: 2, pos: 1, characterId: vex.id }, { group: 3, pos: 1, characterId: zog.id }, { group: 4, pos: 1, characterId: mira.id }]);
  const view = async () => (await p.c.get(url)).json();
  const log = async (names: string[], loot: object[] = [], recorder = names[0], shift = 0) => {
    const r = await gm.c.post("/api/raid-logs", { raidId: raid.id, start: at + shift, end: at + shift + 7200, recorder, loot, attendees: names.map(name => ({ name, first: at + shift, last: at + shift + 7200, samples: 120 })) });
    expect(r.statusCode).toBe(200);
  };
  const attendance = async () => (await gm.c.get(`/api/groups/${g.id}/attendance`)).json();
  return { gm, p, g, raid, url, at, greta, vex, zog, mira, place, both, view, log, attendance, db: env.app.ctx.db };
}
const names = (l: { attendance: { name: string; status: string }[] }) => Object.fromEntries(l.attendance.map(a => [a.name, a.status]));

describe("format 2 × 10", () => {
  it("quatre groupes, une couverture par compo, rôles visés d'un raid à 10", async () => {
    const t = await evening();
    expect((await t.both()).statusCode).toBe(200);
    const v = await t.view();
    expect(v.raid).toMatchObject({ size: 10, comps: 2, targets: { tank: 2, heal: 3, dps: 5 } });
    expect(v.coverages).toHaveLength(2);
    // Le chaman n'est que dans la compo 1 : ses totems ne couvrent pas la compo 2, dont les groupes portent les numéros du jeu
    const totem = v.coverages[0].find((c: { sources: number; missingGroups: number[] }, i: number) => c.missingGroups.length && c.sources && !v.coverages[1][i].sources);
    expect(totem.missingGroups).toEqual([1]);
    expect(v.coverages[1].flatMap((c: { missingGroups: number[] }) => c.missingGroups).every((n: number) => n <= 2)).toBe(true);
    expect((await t.place([{ group: 5, pos: 1, characterId: t.greta.id }])).json().error).toMatch(/2 × 10/);
    expect((await t.gm.c.get(`/api/groups/${t.g.id}/raids`)).json().raids[0]).toMatchObject({ size: 10, comps: 2, filled: 4 });
  });

  it("un raid à 20 rempli passe en 2 × 10 sans perdre personne, et revient ; à 10, la compo 2 doit être vide", async () => {
    const t = await evening({ size: 20 });
    await t.both();
    await t.gm.c.patch(`${t.url}/format`, { targets: { tank: 3, heal: 5, dps: 12 } });
    expect((await t.gm.c.patch(`${t.url}/format`, { size: 10, comps: 2 })).json()).toMatchObject({ size: 10, comps: 2, targets: { tank: 2, heal: 3, dps: 5 }, customTargets: false });
    expect((await t.view()).slots).toHaveLength(4);
    expect((await t.gm.c.patch(`${t.url}/format`, { size: 10, comps: 1 })).json().error).toMatch(/compo 2/);
    expect((await t.gm.c.patch(`${t.url}/format`, { size: 20 })).json()).toMatchObject({ size: 20, comps: 1 });
    expect((await t.gm.c.patch(`${t.url}/format`, { size: 20, comps: 2 })).statusCode).toBe(400);
  });

  it("raid récurrent en 2 × 10", async () => {
    const t = await evening();
    const r = await t.gm.c.post(`/api/groups/${t.g.id}/raid-templates`, { name: "Barrow Deeps", weekday: 3, time: "21:00", size: 10, comps: 2, leadDays: 8 });
    expect(r.json().template).toMatchObject({ size: 10, comps: 2 });
    await ensureRecurringRaids(t.db);
    const made = await t.db.select().from(raids).where(eq(raids.templateId, r.json().template.id));
    expect(made.length).toBeGreaterThan(0);
    expect(made.every(x => x.size === 10 && x.comps === 2)).toBe(true);
  });
});

describe("un bilan par compo", () => {
  it("chaque relevé va à la compo de ses joueurs ; la soirée compte pour un raid, tout le butin compte", async () => {
    const t = await evening();
    await t.both();
    await t.log(["Zog", "Mira"], [{ itemId: B, name: "Mira", at: t.at + 600, boss: "Chillhowl", method: "council", response: "bis" }]);
    let v = await t.view();
    expect(v.logs[0]).toBeNull();
    expect(names(v.logs[1])).toEqual({ Zog: "present", Mira: "present" });
    // Compo 1 pas encore connue : ses joueurs ne sont pas dits absents
    let att = await t.attendance();
    expect(att.raids).toHaveLength(1);
    const cell = (n: string) => att.characters.find((c: { name: string }) => c.name === n)?.cells[0] ?? null;
    expect([cell("Zog"), cell("Greta")]).toEqual(["present", null]);

    await t.log(["Greta"], [{ itemId: A, name: "Greta", at: t.at + 900, boss: "Chillhowl", method: "council", response: "bis" }], "Greta", 1800);
    v = await t.view();
    expect(names(v.logs[0])).toEqual({ Greta: "present", Vex: "absent" });
    expect(v.logs[1].loot).toMatchObject([{ itemId: B, name: "Mira" }]);
    expect(v.logs[0].loot).toMatchObject([{ itemId: A, name: "Greta" }]);
    att = await t.attendance();
    expect(att.raids).toHaveLength(1);
    // Relevé de la compo 1 commencé 30 min plus tard : la compo 2 n'est pas « partie tôt » pour autant
    expect([cell("Greta"), cell("Vex"), cell("Zog"), cell("Mira")]).toEqual(["present", "absent", "present", "present"]);
    const counts = (await t.gm.c.get(`/api/groups/${t.g.id}/loot-counts`)).json().rows;
    expect(counts.filter((r: { own: number }) => r.own === 1).map((r: { name: string }) => r.name).sort()).toEqual(["Greta", "Mira"]);
  });

  it("un nouvel envoi remplace le bilan de sa compo, même après un échange fait par un officier", async () => {
    const t = await evening();
    await t.both();
    await t.log(["Greta", "Vex"]);
    expect((await t.p.c.post(`${t.url}/swap-logs`, {})).statusCode).toBe(403);
    expect((await t.gm.c.post(`${t.url}/swap-logs`, {})).statusCode).toBe(200);
    expect((await t.view()).logs.map((l: unknown) => !!l)).toEqual([false, true]);
    await t.log(["Greta", "Vex"], [{ itemId: A, name: "Vex", at: t.at + 60, boss: "" }]);
    const v = await t.view();
    expect(v.logs[0]).toBeNull();
    expect(v.logs[1].loot).toHaveLength(1);
    await t.log(["Zog", "Mira"]);
    expect(await t.db.select().from(raidLogs).where(eq(raidLogs.raidId, t.raid.id))).toHaveLength(2);
    await t.gm.c.post(`${t.url}/swap-logs`, {});
    expect(names((await t.view()).logs[0])).toMatchObject({ Greta: "present" });
  });

  it("tout le monde dans le même groupe avant de se séparer : chaque relevé garde sa compo", async () => {
    const t = await evening();
    await t.both();
    // Les quatre se sont vus dix minutes, puis chaque relevé n'a plus vu que sa compo pendant deux heures
    const send = async (stay: string[], gone: string[], loot: object[]) => expect((await t.gm.c.post("/api/raid-logs", { raidId: t.raid.id, start: t.at, end: t.at + 7200, recorder: stay[0], loot,
      attendees: [...stay.map(name => ({ name, first: t.at, last: t.at + 7200, samples: 120 })), ...gone.map(name => ({ name, first: t.at, last: t.at + 600, samples: 10 }))] })).statusCode).toBe(200);
    await send(["Greta", "Vex"], ["Zog", "Mira"], [{ itemId: A, name: "Greta", at: t.at + 900, boss: "" }]);
    await send(["Zog", "Mira"], ["Greta", "Vex"], [{ itemId: B, name: "Mira", at: t.at + 900, boss: "" }]);
    const v = await t.view();
    expect(v.logs.map((l: { loot: { itemId: number }[] }) => l.loot.map(x => x.itemId))).toEqual([[A], [B]]);
  });

  it("une seule compo a sa présence : un inscrit jamais placé n'est pas dit absent", async () => {
    const t = await evening();
    await t.place([{ group: 1, pos: 1, characterId: t.greta.id }, { group: 1, pos: 2, characterId: t.vex.id }]);
    await t.log(["Greta"]);
    const cells = Object.fromEntries((await t.attendance()).characters.map((c: { name: string; cells: unknown[] }) => [c.name, c.cells[0]]));
    expect(cells).toMatchObject({ Greta: "present", Vex: "absent" });
    expect([cells.Zog ?? null, cells.Mira ?? null]).toEqual([null, null]);
  });

  it("échange : une saisie à la main réunie à un objet de l'addon le suit, il ne compte pas deux fois", async () => {
    const t = await evening();
    await t.log(["Zog", "Mira"], [{ itemId: B, name: "Mira", at: t.at + 600, boss: "" }]); // compo vide : rangé dans la 1
    await t.gm.c.post(`${t.url}/manual-loot`, { items: [{ itemId: B, characterId: t.mira.id, how: "bis" }, { itemId: A, characterId: t.greta.id, how: "bis" }] });
    expect((await t.gm.c.post(`${t.url}/swap-logs`, {})).statusCode).toBe(200);
    const v = await t.view();
    expect(v.logs.map((l: { loot: { name: string }[] }) => l.loot.map(x => x.name))).toEqual([["Greta"], ["Mira"]]);
  });

  it("bilan reçu pour la compo 2 : le raid ne repasse pas à une compo", async () => {
    const t = await evening();
    await t.both();
    await t.log(["Zog", "Mira"]);
    expect((await t.gm.c.patch(`${t.url}/format`, { size: 20 })).json().error).toMatch(/bilan/);
    expect((await t.gm.c.patch(`${t.url}/format`, { size: 10, comps: 2, targets: { tank: 1, heal: 3, dps: 6 } })).statusCode).toBe(200);
  });

  it("perso placé puis sorti de la guilde : pas coché d'avance dans la présence", async () => {
    const t = await evening();
    await t.both();
    await t.db.delete(groupCharacters).where(eq(groupCharacters.characterId, t.mira.id));
    expect((await t.gm.c.get(`${t.url}/manual?comp=2`)).json().placed).toEqual([t.zog.id]);
  });

  it("deux relevés de joueurs différents ne s'écrasent jamais, même sans compo remplie", async () => {
    const t = await evening();
    await t.log(["Zog", "Mira"]);
    await t.log(["Greta", "Vex"]);
    expect((await t.view()).logs.map((l: { attendance: { name: string }[] }) => l.attendance.map(a => a.name).sort())).toEqual([["Mira", "Zog"], ["Greta", "Vex"]]);
  });

  it("changer le receveur et ne pas compter un objet marchent dans les deux compos", async () => {
    const t = await evening();
    await t.both();
    await t.log(["Greta", "Vex"], [{ itemId: A, name: "Greta", at: t.at + 60, boss: "" }]);
    await t.log(["Zog", "Mira"], [{ itemId: A, name: "Zog", at: t.at + 60, boss: "" }]);
    expect((await t.gm.c.put(`${t.url}/loot-receiver`, { itemId: A, name: "Zog", at: t.at + 60, characterId: t.mira.id })).statusCode).toBe(200);
    expect((await t.gm.c.put(`${t.url}/loot-exclusions`, { itemId: A, name: "Greta", at: t.at + 60, excluded: true })).statusCode).toBe(200);
    const v = await t.view();
    expect(v.logs[0].loot).toMatchObject([{ name: "Greta", excluded: true }]);
    expect(v.logs[1].loot).toMatchObject([{ name: "Mira", excluded: false }]);
  });

  it("à la main : présence et butin d'une compo, l'autre a son bilan de l'addon", async () => {
    const t = await evening();
    await t.both();
    await t.log(["Greta", "Vex"]);
    expect((await t.gm.c.get(`${t.url}/manual?comp=2`)).json().placed.sort()).toEqual([t.zog.id, t.mira.id].sort());
    expect((await t.gm.c.put(`${t.url}/manual-presence`, { characterIds: [t.zog.id] })).statusCode).toBe(409);
    expect((await t.gm.c.put(`${t.url}/manual-presence`, { comp: 2, characterIds: [t.zog.id] })).statusCode).toBe(200);
    expect((await t.gm.c.post(`${t.url}/manual-loot`, { comp: 2, items: [{ itemId: B, characterId: t.zog.id, how: "bis" }] })).statusCode).toBe(201);
    const v = await t.view();
    expect(v.logs[1]).toMatchObject({ addon: false, hasPresence: true, loot: [{ itemId: B, name: "Zog" }] });
    expect(names(v.logs[1])).toEqual({ Zog: "present", Mira: "absent" });
    expect(v.logs[0].loot).toHaveLength(0);
  });

  it("raid à une compo : la compo 2 est refusée", async () => {
    const t = await evening({ size: 10 });
    expect((await t.gm.c.post(`${t.url}/manual-loot`, { comp: 2, items: [{ itemId: B, characterId: t.zog.id, how: "bis" }] })).statusCode).toBe(400);
    expect((await t.gm.c.post(`${t.url}/swap-logs`, {})).statusCode).toBe(400);
    const v = await t.view();
    expect([v.log, v.logs]).toEqual([null, [null]]);
  });
});

describe("place libre réservée", () => {
  it("classe, spé, note ; une place à la fois, effacée quand tout est vide ; la compo n'y touche pas", async () => {
    const t = await evening();
    const hold = (b: object, who = t.gm) => who.c.put(`${t.url}/holds`, b);
    expect((await hold({ group: 1, pos: 2, cls: "Priest", spec: "Holy", note: "Vex si Mira ne vient pas" })).json().holds).toEqual([{ group: 1, pos: 2, cls: "Priest", spec: "Holy", note: "Vex si Mira ne vient pas" }]);
    const before = (await t.view()).version;
    await hold({ group: 4, pos: 5, note: "à recruter" });
    expect((await t.view()).version).toBe(before); // pas de fusion à faire pour qui modifie la compo
    await t.both();
    expect((await t.view()).raid.holds).toHaveLength(2);
    expect((await hold({ group: 1, pos: 2 })).json().holds).toEqual([{ group: 4, pos: 5, note: "à recruter" }]);
    expect((await hold({ group: 1, pos: 2, cls: "Priest", spec: "Fury" })).statusCode).toBe(400);
    expect((await hold({ group: 1, pos: 2, cls: "Pirate" })).statusCode).toBe(400);
    expect((await hold({ group: 1, pos: 2, spec: "Holy" })).statusCode).toBe(400);
    expect((await hold({ group: 5, pos: 1, note: "x" })).statusCode).toBe(400);
    expect((await hold({ group: 1, pos: 1, note: "x" }, t.p)).statusCode).toBe(403);
  });
});
