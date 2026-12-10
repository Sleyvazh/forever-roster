import { sealText } from "@forever/game-data";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { characters, gameItems, raidLogs } from "../src/db/schema";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/**
 * Suivi des consommables (allègement du 08/12/2026) : réglage de la guilde, coupé d'office, et accord de chaque joueur.
 * Rien n'est gardé pour un perso dont le joueur n'a pas accepté (ligne K du FRC, appel en raid du FRB), même venant d'un
 * ancien addon. Noms fictifs.
 */
let env: TestEnv;
beforeAll(async () => {
  env = await setup();
  await env.app.ctx.db.insert(gameItems).values([
    { id: 990301, name: "Flask of Supreme Power Test", quality: 1, itemLevel: 60, reqLevel: 50, classId: 0, subclassId: 0, inventoryType: 0 },
  ]).onConflictDoNothing();
});
afterAll(async () => { await env.close(); });

const PROFS = { prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 };
const inDays = (d: number) => new Date(Date.now() + d * 86400e3).toISOString();
const ITEM = 990301;
const frc = (name: string, cls: string, race: string, extra: string[] = []) =>
  sealText([`FRC;2;${name};Forever EU;${cls};${race};60;Horde;1790000000;1.7.8`, ...extra, `END;${extra.length}`].join("\n"));

type Client = Awaited<ReturnType<typeof signedIn>>["c"];

/** Guilde : un officier (Greta, mage) et un membre (Pikou, voleur), leurs persos rangés dans la guilde, un raid dans 2 jours. */
async function guild(name: string) {
  const gm = await signedIn(env, `${name}Chef`), p = await signedIn(env, `${name}Membre`);
  const g = (await gm.c.post("/api/groups", { name })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 3, expiresInHours: 24 })).json().invite;
  await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const greta = (await gm.c.post("/api/characters", { name: `Greta${name}`, race: "Undead", cls: "Mage", spec1: "Frost", professions: PROFS })).json().character;
  const pikou = (await p.c.post("/api/characters", { name: `Pikou${name}`, race: "Undead", cls: "Rogue", spec1: "Combat", professions: PROFS })).json().character;
  await gm.c.put(`/api/groups/${g.id}/characters/${greta.id}`, { assigned: true, main: true });
  await p.c.put(`/api/groups/${g.id}/characters/${pikou.id}`, { assigned: true, main: true });
  const raid = (await gm.c.post(`/api/groups/${g.id}/raids`, { name: "Molten Core", scheduledAt: inDays(2) })).json().raid.id as string;
  await gm.c.put(`/api/groups/${g.id}/raids/${raid}/prep`, { instance: "mc", consumables: [{ itemId: ITEM, n: 2, for: "all" }], bosses: [] });
  return { gm, p, g, greta, pikou, raid };
}

/** Synchro d'un perso par son joueur (Ctrl+V), avec ses consommables comptés en jeu (ligne K). */
const syncWithCounts = (c: Client, ch: { name: string }, n: number) =>
  c.post("/api/addon/import", { text: frc(ch.name, ch.name.startsWith("Greta") ? "MAGE" : "ROGUE", "Undead", [`K;${ITEM}:${n}`]) });

const countsOf = async (id: string) => (await env.app.ctx.db.select({ c: characters.consumables, at: characters.consumablesAt }).from(characters).where(eq(characters.id, id)))[0]!;
const callOf = async (raidId: string) => (await env.app.ctx.db.select({ call: raidLogs.consumableCall }).from(raidLogs).where(eq(raidLogs.raidId, raidId)))[0]?.call ?? null;

/** Bilan collé par l'officier : présence de Greta et Pikou, un objet, et l'appel aux consommables avec leurs quantités. */
const frb = (raid: string, a: string, b: string) => {
  const t = 1790000000;
  return sealText([
    `FRB;2;${raid};${t};${t + 3600};${a};Molten Core;Molten Core;1`,
    `A;${a};${t};${t + 3600};60`, `A;${b};${t};${t + 3600};60`, `L;${ITEM};${b};${t + 100};Lucifron`,
    `Q;${t + 60};${a}`, `K;${a};${ITEM}:3`, `K;${b};${ITEM}:1`, "END;3",
  ].join("\n"));
};

describe("réglage de la guilde", () => {
  it("coupé d'office ; seuls les officiers l'allument ou le coupent ; décompte des accords pour eux", async () => {
    const { gm, p, g } = await guild("Reglage");
    expect((await p.c.get(`/api/groups/${g.id}/consumables`)).json()).toEqual({ tracking: false, consent: null });
    expect((await p.c.put(`/api/groups/${g.id}/consumables`, { tracking: true })).statusCode).toBe(403);
    expect((await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: true })).statusCode).toBe(200);
    expect((await gm.c.get(`/api/groups/${g.id}/consumables`)).json()).toEqual({ tracking: true, consent: null, counts: { accepted: 0, refused: 0, pending: 2 } });
    await p.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: false });
    expect((await gm.c.get(`/api/groups/${g.id}/consumables`)).json().counts).toEqual({ accepted: 0, refused: 1, pending: 1 });
    expect((await p.c.get(`/api/groups/${g.id}/consumables`)).json()).toEqual({ tracking: true, consent: false });
    // Journal de la guilde : le réglage y est ; la réponse d'un membre n'y est pas (les officiers ne voient que le décompte),
    // elle est dans le journal de son compte
    const types = ((await gm.c.get(`/api/groups/${g.id}/audit`)).json().events as { type: string; meta: Record<string, unknown> }[]).map(e => [e.type, e.meta]);
    expect(types).toContainEqual(["group_consumables", { tracking: true }]);
    expect(types.map(x => x[0])).not.toContain("consumables_consent");
    const mine = ((await p.c.get("/api/account/audit")).json().events as { type: string; meta: Record<string, unknown> }[]).find(e => e.type === "consumables_consent");
    expect(mine?.meta).toEqual({ group: "Reglage", consent: false });
    // Pas membre : 404
    const out = await signedIn(env, "Etranger");
    expect((await out.c.get(`/api/groups/${g.id}/consumables`)).statusCode).toBe(404);
  });
});

describe("quantités gardées seulement avec l'accord", () => {
  it("ligne K du FRC : ignorée tant que le suivi est coupé ou sans accord, gardée avec", async () => {
    const { gm, p, g, pikou } = await guild("Synchro");
    await syncWithCounts(p.c, pikou, 5);
    expect((await countsOf(pikou.id)).c).toEqual({});
    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: true });
    await syncWithCounts(p.c, pikou, 5);
    expect((await countsOf(pikou.id)).c).toEqual({});
    await p.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: true });
    await syncWithCounts(p.c, pikou, 5);
    expect((await countsOf(pikou.id)).c).toEqual({ [ITEM]: 5 });
  });

  it("bilan d'un ancien addon : l'entrée d'un joueur sans accord est écartée, la présence et le butin restent", async () => {
    const { gm, g, greta, pikou, raid } = await guild("Bilan");
    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: true });
    await gm.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: true });
    const r = (await gm.c.post("/api/addon/import", { text: frb(raid, greta.name, pikou.name) })).json();
    expect(r.results[0]).toMatchObject({ kind: "raidlog", status: "updated" });
    const call = await callOf(raid);
    expect(call?.counts).toEqual([{ name: greta.name, items: { [ITEM]: 3 } }]);
    const log = (await gm.c.get(`/api/groups/${g.id}/raids/${raid}`)).json().log;
    expect(log.attendance).toHaveLength(2);
    expect(log.loot).toHaveLength(1);
    // Suivi coupé : l'appel n'est pas gardé du tout
    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: false });
    await gm.c.post("/api/addon/import", { text: frb(raid, greta.name, pikou.name) });
    expect(await callOf(raid)).toBeNull();
  });

  it("joueur dans deux guildes, d'accord dans une seule : seuls ses persos rangés dans celle-là gardent leurs quantités", async () => {
    const a = await guild("DeuxA");
    const b = await guild("DeuxB");
    // Le membre de A rejoint B avec un second perso, rangé dans B
    const inv = (await b.gm.c.post(`/api/groups/${b.g.id}/invites`, { maxUses: 3, expiresInHours: 24 })).json().invite;
    await a.p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
    const alt = (await a.p.c.post("/api/characters", { name: "GretaAlt", race: "Undead", cls: "Mage", spec1: "Fire", professions: PROFS })).json().character;
    await a.p.c.put(`/api/groups/${b.g.id}/characters/${alt.id}`, { assigned: true, main: true });
    for (const x of [a, b]) await x.gm.c.put(`/api/groups/${x.g.id}/consumables`, { tracking: true });
    await a.p.c.put(`/api/groups/${a.g.id}/consumables/consent`, { consent: true });
    await a.p.c.put(`/api/groups/${b.g.id}/consumables/consent`, { consent: false });
    await syncWithCounts(a.p.c, a.pikou, 4);
    await syncWithCounts(a.p.c, alt, 7);
    expect((await countsOf(a.pikou.id)).c).toEqual({ [ITEM]: 4 });
    expect((await countsOf(alt.id)).c).toEqual({});
    const mine = (await a.p.c.get("/api/account/consumables")).json().groups;
    expect(mine).toEqual(expect.arrayContaining([
      { id: a.g.id, name: "DeuxA", tracking: true, consent: true }, { id: b.g.id, name: "DeuxB", tracking: true, consent: false },
    ]));
  });
});

describe("effacement", () => {
  it("couper efface les quantités et les appels ; rallumer garde les accords et compte de nouveau", async () => {
    const { gm, p, g, greta, pikou, raid } = await guild("Coupure");
    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: true });
    await gm.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: true });
    await p.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: true });
    await syncWithCounts(p.c, pikou, 6);
    await gm.c.post("/api/addon/import", { text: frb(raid, greta.name, pikou.name) });
    expect((await countsOf(pikou.id)).c).toEqual({ [ITEM]: 6 });
    expect((await callOf(raid))?.counts).toHaveLength(2);

    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: false });
    expect(await countsOf(pikou.id)).toEqual({ c: {}, at: null });
    expect(await callOf(raid)).toBeNull();
    expect((await p.c.get(`/api/groups/${g.id}/consumables`)).json()).toEqual({ tracking: false, consent: true });

    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: true });
    expect((await p.c.get(`/api/groups/${g.id}/consumables`)).json()).toEqual({ tracking: true, consent: true });
    await syncWithCounts(p.c, pikou, 2);
    expect((await countsOf(pikou.id)).c).toEqual({ [ITEM]: 2 });
  });

  it("retirer son accord efface ses quantités et son entrée dans les appels, pas celles des autres", async () => {
    const { gm, p, g, greta, pikou, raid } = await guild("Retrait");
    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: true });
    await gm.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: true });
    await p.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: true });
    await syncWithCounts(p.c, pikou, 6);
    await syncWithCounts(gm.c, greta, 9);
    await gm.c.post("/api/addon/import", { text: frb(raid, greta.name, pikou.name) });
    await p.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: false });
    expect((await countsOf(pikou.id)).c).toEqual({});
    expect((await countsOf(greta.id)).c).toEqual({ [ITEM]: 9 });
    expect((await callOf(raid))?.counts).toEqual([{ name: greta.name, items: { [ITEM]: 3 } }]);
  });
});

describe("addon, Accueil et Préparation", () => {
  it("FRG : pas de ligne U quand le suivi est coupé ; U avec les persos de ceux qui acceptent ; la liste C part toujours", async () => {
    const { gm, p, g, greta } = await guild("Ligne");
    const block = async () => (await p.c.get("/api/addon/export")).json().text as string;
    let text = await block();
    expect(text).not.toMatch(/\nU;/);
    expect(text).toMatch(new RegExp(`\\nC;[^\\n]*;${ITEM};2;all;`));
    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: true });
    text = await block();
    expect(text).toMatch(/\nU;\n/);
    await gm.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: true });
    text = await block();
    expect(text).toContain(`\nU;${greta.name}\n`);
    // Avant M (dernière ligne avant Z et END)
    expect(text.indexOf("\nU;")).toBeLessThan(text.indexOf("\nM;"));
  });

  it("à faire sur l'Accueil : répondre, seulement si le suivi est allumé et sans réponse", async () => {
    const { gm, p, g } = await guild("Afaire");
    const todo = async () => ((await p.c.get("/api/week")).json().todo as { kind: string }[]).filter(x => x.kind === "consent");
    expect(await todo()).toEqual([]);
    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: true });
    expect(await todo()).toEqual([{ kind: "consent", groupId: g.id, groupName: "Afaire" }]);
    await p.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: false });
    expect(await todo()).toEqual([]);
  });

  it("Préparation : « ne partage pas » pour un inscrit sans accord ; rien de compté quand le suivi est coupé", async () => {
    const { gm, p, g, greta, pikou, raid } = await guild("Prepa");
    await gm.c.put(`/api/groups/${g.id}/raids/${raid}/signup`, { status: "present", characterId: greta.id });
    await p.c.put(`/api/groups/${g.id}/raids/${raid}/signup`, { status: "present", characterId: pikou.id });
    let prep = (await p.c.get(`/api/groups/${g.id}/raids/${raid}/prep`)).json();
    expect(prep.tracking).toBe(false);
    // Les inscrits restent (fiches de boss), sans rien de compté
    expect(prep.roster).toHaveLength(2);
    expect(prep.roster.every((x: { counts: unknown; source: string }) => x.counts === null && x.source === "noconsent")).toBe(true);
    await gm.c.put(`/api/groups/${g.id}/consumables`, { tracking: true });
    await gm.c.put(`/api/groups/${g.id}/consumables/consent`, { consent: true });
    await syncWithCounts(gm.c, greta, 4);
    prep = (await p.c.get(`/api/groups/${g.id}/raids/${raid}/prep`)).json();
    expect(prep.tracking).toBe(true);
    const row = (n: string) => prep.roster.find((x: { name: string }) => x.name === n);
    expect(row(greta.name)).toMatchObject({ source: "sync", counts: { [ITEM]: 4 } });
    expect(row(pikou.name)).toMatchObject({ source: "noconsent", counts: null });
  });
});

