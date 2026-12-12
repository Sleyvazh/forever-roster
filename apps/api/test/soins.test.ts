import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMPTY_HEALS, type HealLine, type RaidHeals } from "@forever/game-data";
import { groupExport } from "../src/routes/addon";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/** Plan des soins (addon 1.8.0) : lecture, droits, enregistrement, modèles, reprise et export pour l'addon. */
let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });

const PROFS = { prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 };
const inHours = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
type C = Awaited<ReturnType<typeof signedIn>>["c"];

async function group(name: string) {
  const gm = await signedIn(env, `${name}Chef`), p = await signedIn(env, `${name}Joueur`);
  const g = (await gm.c.post("/api/groups", { name })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 3, expiresInHours: 24 })).json().invite;
  await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const char = async (c: C, n: string, race: string, cls: string, spec1: string) => {
    const ch = (await c.post("/api/characters", { name: `${name}${n}`, race, cls, spec1, professions: PROFS })).json().character;
    await c.put(`/api/groups/${g.id}/characters/${ch.id}`, { assigned: true, main: n === "tank" || n === "priest" });
    return ch as { id: string; name: string };
  };
  const tank = await char(gm.c, "tank", "Tauren", "Warrior", "Protection");
  const druid = await char(gm.c, "druid", "Tauren", "Druid", "Restoration");
  const priest = await char(p.c, "priest", "Undead", "Priest", "Holy");
  const mage = await char(p.c, "mage", "Undead", "Mage", "Frost");
  return { gm, p, g, tank, druid, priest, mage };
}
const newRaid = async (c: C, g: { id: string }, name: string, hours: number) =>
  (await c.post(`/api/groups/${g.id}/raids`, { name, scheduledAt: inHours(hours) })).json().raid.id as string;
const line = (characterId: string, cls: string, over: Partial<HealLine> = {}): HealLine =>
  ({ characterId, guest: null, cls, tanks: [], groups: [], dispels: [], note: "", dispelOnly: false, ...over });
const url = (g: { id: string }, r: string) => `/api/groups/${g.id}/raids/${r}/heals`;

describe("plan des soins", () => {
  it("lecture : compo, tanks, groupes, droits", async () => {
    const { gm, p, g, tank, druid, priest, mage } = await group("Lecture");
    const r = await newRaid(gm.c, g, "Hyjal Summit", 2);
    await gm.c.patch(`/api/groups/${g.id}/raids/${r}/format`, { size: 20 });
    await gm.c.put(`/api/groups/${g.id}/raids/${r}`, { name: "Hyjal Summit", scheduledAt: inHours(2), slots: [
      { group: 1, pos: 1, characterId: tank.id }, { group: 1, pos: 2, characterId: priest.id },
      { group: 2, pos: 1, characterId: druid.id }, { group: 2, pos: 2, characterId: mage.id }] });
    const d = (await gm.c.get(url(g, r))).json();
    expect(d.heals).toEqual(EMPTY_HEALS);
    expect(d.canEdit).toBe(true);
    expect(d.tanks).toEqual([tank.id]);
    expect(d.groups).toBe(4);
    expect(d.instance).toBe("Hyjal Summit");
    expect(d.bosses[0]).toBe("Bandalar");
    expect(d.bosses).toHaveLength(13);
    const role = (id: string) => d.people.find((x: { key: string }) => x.key === id);
    expect(role(priest.id)).toMatchObject({ role: "Heal", cls: "Priest", group: 1, name: priest.name });
    expect(role(druid.id)).toMatchObject({ role: "Heal", group: 2 });
    expect(role(mage.id)).toMatchObject({ role: "DPS" });
    expect((await p.c.get(url(g, r))).json().canEdit).toBe(false);
  });

  it("créateur du raid non officier : peut modifier son raid, pas celui du chef", async () => {
    const { gm, p, g, priest } = await group("Createur");
    await gm.c.put(`/api/groups/${g.id}/creators`, { raids: "members" });
    const mine = await newRaid(p.c, g, "Hyjal Summit", 2), chief = await newRaid(gm.c, g, "Hyjal Summit", 3);
    const heals: RaidHeals = { ...EMPTY_HEALS, base: { version: 0, lines: [line(priest.id, "Priest", { groups: [1] })] } };
    expect((await p.c.get(url(g, mine))).json().canEdit).toBe(true);
    expect((await p.c.put(url(g, mine), { heals, base: null })).statusCode).toBe(200);
    expect((await p.c.put(url(g, chief), { heals, base: null })).statusCode).toBe(403);
  });

  it("enregistrer : nettoyage, versions plan par plan, conflit entre officiers", async () => {
    const { gm, g, priest, mage, tank } = await group("Enregistrer");
    const r = await newRaid(gm.c, g, "Hyjal Summit", 2);
    const first: RaidHeals = {
      base: { version: 0, lines: [line(priest.id, "Priest", { tanks: [tank.id], dispels: ["magic", "curse"] }), line(mage.id, "Mage", { dispels: ["curse", "magic"], dispelOnly: true }),
        line("00000000-0000-4000-8000-000000000000", "Priest")] },
      bosses: [{ name: "Bandalar", plan: { version: 0, lines: [line(priest.id, "Priest", { groups: [2] })] } }],
      updatedAt: null,
    };
    const saved: RaidHeals = (await gm.c.put(url(g, r), { heals: first, base: null })).json().heals;
    // Dissipations impossibles retirées, perso hors du groupe écarté, versions et date posées par le serveur
    expect(saved.base.lines.map(l => [l.characterId, l.dispels])).toEqual([[priest.id, ["magic"]], [mage.id, ["curse"]]]);
    expect(saved.base.version).toBeGreaterThan(0);
    expect(saved.updatedAt).not.toBeNull();
    // Deuxième officier avec une version périmée : refusé
    const stale = await gm.c.put(url(g, r), { heals: saved, base: "2020-01-01T00:00:00.000Z" });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toBe("Un autre officier a modifié le plan : recharge.");
    // Seul Bandalar change : sa version bouge, pas celle de la base
    await new Promise(res => setTimeout(res, 1100));
    const next = structuredClone(saved);
    next.bosses[0]!.plan.lines[0]!.groups = [3];
    const again: RaidHeals = (await gm.c.put(url(g, r), { heals: next, base: saved.updatedAt })).json().heals;
    expect(again.base.version).toBe(saved.base.version);
    expect(again.bosses[0]!.plan.version).toBeGreaterThan(saved.bosses[0]!.plan.version);
  });

  it("reprise du dernier raid du même nom", async () => {
    const { gm, g, priest } = await group("Reprise");
    const r1 = await newRaid(gm.c, g, "Hyjal Summit", 2);
    const heals: RaidHeals = { ...EMPTY_HEALS, base: { version: 0, lines: [line(priest.id, "Priest", { groups: [1], note: "Bouclier avant le pull" })] } };
    const saved: RaidHeals = (await gm.c.put(url(g, r1), { heals, base: null })).json().heals;
    const r2 = await newRaid(gm.c, g, "Hyjal Summit", 170);
    expect((await gm.c.get(url(g, r2))).json().heals.base).toEqual(saved.base);
  });

  it("renommer un raid qui a déjà son plan : il le garde (pas celui d'un autre raid du même nom)", async () => {
    const { gm, g, priest, druid } = await group("Renomme");
    const r1 = await newRaid(gm.c, g, "Hyjal Summit", 2);
    await gm.c.put(url(g, r1), { heals: { ...EMPTY_HEALS, base: { version: 0, lines: [line(priest.id, "Priest", { groups: [1] })] } }, base: null });
    const r2 = await newRaid(gm.c, g, "Raid du jeudi", 30);
    const mine: RaidHeals = (await gm.c.put(url(g, r2), { heals: { ...EMPTY_HEALS, base: { version: 0, lines: [line(druid.id, "Druid", { groups: [3] })] } }, base: null })).json().heals;
    await gm.c.put(`/api/groups/${g.id}/raids/${r2}`, { name: "Hyjal Summit", scheduledAt: inHours(30), slots: [] });
    expect((await gm.c.get(url(g, r2))).json().heals.base).toEqual(mine.base);
  });

  it("perso sorti du groupe mais encore dans la compo : ni joueur ni tank du plan", async () => {
    const { gm, g, tank, priest } = await group("SortiCompo");
    const r = await newRaid(gm.c, g, "Hyjal Summit", 2);
    await gm.c.put(`/api/groups/${g.id}/raids/${r}`, { name: "Hyjal Summit", scheduledAt: inHours(2), slots: [{ group: 1, pos: 1, characterId: tank.id }, { group: 1, pos: 2, characterId: priest.id }] });
    await gm.c.put(`/api/groups/${g.id}/characters/${tank.id}`, { assigned: false });
    const d = (await gm.c.get(url(g, r))).json();
    expect(d.tanks).toEqual([]);
    expect(d.people.map((x: { key: string }) => x.key)).toEqual([priest.id]);
  });

  it("modèles : enregistrer, remplacer, limite, supprimer", async () => {
    const { gm, p, g, priest } = await group("Modeles");
    const r = await newRaid(gm.c, g, "Hyjal Summit", 2);
    await gm.c.put(url(g, r), { heals: { ...EMPTY_HEALS, base: { version: 0, lines: [line(priest.id, "Priest", { groups: [1] })] } }, base: null });
    const t = (await gm.c.post(`/api/groups/${g.id}/heal-templates`, { name: "Hyjal, 6 soigneurs", raidId: r })).json().template;
    expect(t.name).toBe("Hyjal, 6 soigneurs");
    expect((await p.c.post(`/api/groups/${g.id}/heal-templates`, { name: "Autre", raidId: r })).statusCode).toBe(403);
    expect((await p.c.get(`/api/groups/${g.id}/heal-templates/${t.id}`)).json().template.heals.base.lines[0].characterId).toBe(priest.id);
    // Même nom : remplacé (même modèle)
    const again = (await gm.c.post(`/api/groups/${g.id}/heal-templates`, { name: "Hyjal, 6 soigneurs", raidId: r })).json().template;
    expect(again.id).toBe(t.id);
    for (let i = 1; i < 20; i++) expect((await gm.c.post(`/api/groups/${g.id}/heal-templates`, { name: `Modèle ${i}`, raidId: r })).statusCode).toBe(200);
    const over = await gm.c.post(`/api/groups/${g.id}/heal-templates`, { name: "Modèle 21", raidId: r });
    expect(over.statusCode).toBe(400);
    expect(over.json().error).toBe("20 modèles au plus.");
    expect((await gm.c.get(url(g, r))).json().templates).toHaveLength(20);
    expect((await p.c.del(`/api/groups/${g.id}/heal-templates/${t.id}`)).statusCode).toBe(403);
    expect((await gm.c.del(`/api/groups/${g.id}/heal-templates/${t.id}`)).statusCode).toBe(200);
    expect((await gm.c.get(url(g, r))).json().templates).toHaveLength(19);
  });

  it("perso retiré du groupe : sa ligne disparaît de la lecture", async () => {
    const { gm, p, g, priest, druid, tank } = await group("Retire");
    const r = await newRaid(gm.c, g, "Hyjal Summit", 2);
    await gm.c.put(url(g, r), { heals: { ...EMPTY_HEALS, base: { version: 0, lines: [line(priest.id, "Priest", { tanks: [tank.id] }), line(druid.id, "Druid", { groups: [1] })] } }, base: null });
    await p.c.put(`/api/groups/${g.id}/characters/${priest.id}`, { assigned: false });
    const d = (await gm.c.get(url(g, r))).json();
    expect(d.heals.base.lines.map((l: HealLine) => l.characterId)).toEqual([druid.id]);
  });

  it("joueurs du plan absents de la compo : nom et classe à part ; officier ou pas", async () => {
    const { gm, p, g, priest, druid, tank } = await group("Absents");
    const r = await newRaid(gm.c, g, "Hyjal Summit", 2);
    await gm.c.put(`/api/groups/${g.id}/raids/${r}`, { name: "Hyjal Summit", scheduledAt: inHours(2), slots: [{ group: 1, pos: 1, characterId: priest.id }] });
    await gm.c.put(url(g, r), { heals: { ...EMPTY_HEALS, base: { version: 0, lines: [line(priest.id, "Priest", { tanks: [tank.id] }), line(druid.id, "Druid", { groups: [1] })] } }, base: null });
    const d = (await gm.c.get(url(g, r))).json();
    expect(d.people.map((x: { key: string }) => x.key)).toEqual([priest.id]);
    expect(d.others).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: druid.id, name: druid.name, cls: "Druid" }),
      expect.objectContaining({ key: tank.id, name: tank.name, cls: "Warrior" }),
    ]));
    expect(d.others).toHaveLength(2);
    expect(d.officer).toBe(true);
    expect((await p.c.get(url(g, r))).json().officer).toBe(false);
  });

  it("raid sans compo : les inscrits qui viennent, groupes du format", async () => {
    const { gm, p, g, priest } = await group("SansCompo");
    const r = await newRaid(gm.c, g, "Hyjal Summit", 2);
    await gm.c.patch(`/api/groups/${g.id}/raids/${r}/format`, { size: 10 });
    await p.c.put(`/api/groups/${g.id}/raids/${r}/signup`, { status: "present", characterId: priest.id });
    const d = (await gm.c.get(url(g, r))).json();
    expect(d.groups).toBe(2);
    expect(d.people).toEqual([expect.objectContaining({ key: priest.id, role: "Heal", group: null })]);
  });

  it("export pour l'addon : lignes G et A pour le raid de ce soir seulement", async () => {
    const { gm, g, priest, tank } = await group("Export");
    const tonight = await newRaid(gm.c, g, "Hyjal Summit", 2), later = await newRaid(gm.c, g, "Hyjal Summit", 72);
    const heals: RaidHeals = { base: { version: 0, lines: [line(priest.id, "Priest", { tanks: [tank.id], groups: [1], dispels: ["magic"], note: "Bouclier" })] },
      bosses: [{ name: "Bandalar", plan: { version: 0, lines: [line(priest.id, "Priest", { groups: [2] })] } }], updatedAt: null };
    for (const r of [tonight, later]) await gm.c.put(url(g, r), { heals, base: null });
    const user = (await gm.c.get("/api/auth/me")).json().user;
    const { text } = await groupExport(env.app.ctx.db, g.id, user.id, null);
    const lines = text.split("\n");
    expect(lines.filter(l => l.startsWith(`G;${tonight};`)).map(l => l.split(";").slice(0, 4).join(";"))).toEqual([`G;${tonight};0;`, `G;${tonight};1;Bandalar`]);
    expect(lines).toContain(`A;${tonight};0;${priest.name};${tank.name};1;m;;Bouclier`);
    expect(lines.some(l => l.startsWith(`G;${later};`))).toBe(false);
  });
});
