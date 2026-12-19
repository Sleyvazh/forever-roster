import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMPTY_PLANS, journalAddonExport, type PlanPosition, type RaidPlans } from "@forever/game-data";
import { eq } from "drizzle-orm";
import { raids as raidsTable } from "../src/db/schema";
import { journalExportData } from "../src/lib/journal";
import { writePlans } from "../src/routes/plans";
import { groupExport } from "../src/routes/addon";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/**
 * Plan de salle d'un boss (Journal de raid, addon 1.12.0) : lecture par les membres, écriture par ceux qui préparent le
 * raid, modèles sans persos, refus d'un perso hors de la guilde ou d'un boss hors du Journal, export dans le bloc FRJ
 * (raids de la soirée, prénoms en jeu). Noms inventés.
 */
let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });

const PROFS = { prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 };
const inHours = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
type C = Awaited<ReturnType<typeof signedIn>>["c"];

async function group(tag: string) {
  const gm = await signedIn(env, `Thalion${tag}`), p = await signedIn(env, `Greta${tag}`);
  const g = (await gm.c.post("/api/groups", { name: `Les Veilleurs ${tag}` })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 3, expiresInHours: 24 })).json().invite;
  await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const char = async (c: C, name: string, race: string, cls: string, spec1: string) => {
    const ch = (await c.post("/api/characters", { name, race, cls, spec1, professions: PROFS })).json().character;
    await c.put(`/api/groups/${g.id}/characters/${ch.id}`, { assigned: true });
    return ch as { id: string; name: string };
  };
  const gorrak = await char(gm.c, "Gorrak Brisefer", "Orc", "Warrior", "Protection");
  const ysalis = await char(gm.c, "Ysalis", "Undead", "Priest", "Holy");
  const orvane = await char(p.c, "Orvane", "Undead", "Mage", "Frost");
  const brakka = await char(p.c, "Brakka", "Orc", "Warrior", "Fury");
  return { gm, p, g, gorrak, ysalis, orvane, brakka };
}
const newRaid = async (c: C, g: { id: string }, name: string, hours: number) =>
  (await c.post(`/api/groups/${g.id}/raids`, { name, scheduledAt: inHours(hours) })).json().raid.id as string;
const url = (g: { id: string }, r: string) => `/api/groups/${g.id}/raids/${r}/plans`;
const pos = (marker: number, over: Partial<PlanPosition> = {}): PlanPosition =>
  ({ marker, name: `Position ${marker}`, role: "all", x: 500, y: 500, characterIds: [], ...over });
const plansOf = (bosses: RaidPlans["bosses"]): RaidPlans => ({ bosses, updatedAt: null });

describe("plan de salle", () => {
  it("un officier enregistre un plan, un membre le lit, un membre ne l'écrit pas (403)", async () => {
    const { gm, p, g, gorrak, ysalis, orvane } = await group("Lire");
    const r = await newRaid(gm.c, g, "Onyxia", 2);
    const empty = (await gm.c.get(url(g, r))).json();
    expect(empty.plans).toEqual(EMPTY_PLANS);
    expect(empty.canEdit).toBe(true);
    expect(empty.raid).toBe("ony");
    expect(empty.bosses).toEqual([{ key: "ony:onyxia", name: "Onyxia" }]);
    // Compo vide : les inscrits qui viennent ; sans inscrit, personne. Le reste du groupe est proposé à part.
    expect(empty.people).toEqual([]);
    expect(empty.characters.map((c: { name: string }) => c.name).sort()).toEqual(["Brakka", "Gorrak Brisefer", "Orvane", "Ysalis"]);

    const first = plansOf([{ boss: "ony:onyxia", version: 0, positions: [
      pos(1, { name: "Tank", role: "tank", x: 500, y: 120, characterIds: [gorrak.id] }),
      pos(6, { name: "Soigneurs", role: "heal", x: 420, y: 700, characterIds: [ysalis.id, orvane.id] }),
    ] }]);
    const res = await gm.c.put(url(g, r), { plans: first, base: null });
    expect(res.statusCode).toBe(200);
    const saved: RaidPlans = res.json().plans;
    expect(saved.bosses[0]!.version).toBeGreaterThan(1_700_000_000);
    expect(saved.updatedAt).not.toBeNull();

    const read = (await p.c.get(url(g, r))).json();
    expect(read.canEdit).toBe(false);
    expect(read.plans.bosses[0].positions.map((x: PlanPosition) => [x.marker, x.name, x.role, x.characterIds])).toEqual([
      [1, "Tank", "tank", [gorrak.id]], [6, "Soigneurs", "heal", [ysalis.id, orvane.id]],
    ]);
    expect((await p.c.put(url(g, r), { plans: first, base: saved.updatedAt })).statusCode).toBe(403);
    // Version périmée : refusé
    const stale = await gm.c.put(url(g, r), { plans: saved, base: "2020-01-01T00:00:00.000Z" });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toBe("Un autre officier a modifié le plan : recharge.");
    // Rien ne change : la version reste
    const again: RaidPlans = (await gm.c.put(url(g, r), { plans: saved, base: saved.updatedAt })).json().plans;
    expect(again.bosses[0]!.version).toBe(saved.bosses[0]!.version);
  });

  it("le plan part dans le bloc du Journal avec les prénoms des persos", async () => {
    const { gm, g, gorrak, ysalis, brakka } = await group("Export");
    const tonight = await newRaid(gm.c, g, "Onyxia", 2), later = await newRaid(gm.c, g, "Onyxia", 24 * 5);
    const bd = await newRaid(gm.c, g, "Barrow Deeps", 3);
    expect((await gm.c.put(url(g, tonight), { base: null, plans: plansOf([{ boss: "ony:onyxia", version: 0, positions: [
      pos(1, { name: "Tank", role: "tank", x: 500, y: 120, characterIds: [gorrak.id] }),
      pos(2, { name: "Mêlée gauche", role: "melee", x: 300, y: 400, characterIds: [brakka.id, ysalis.id] }),
    ] }]) })).statusCode).toBe(200);
    expect((await gm.c.put(url(g, later), { base: null, plans: plansOf([{ boss: "ony:onyxia", version: 0, positions: [pos(3, { name: "Trop tard" })] }]) })).statusCode).toBe(200);
    // Plan sans position (vidé) : pas envoyé, pas même sa ligne P
    expect((await gm.c.put(url(g, bd), { base: null, plans: plansOf([{ boss: "bd:chillhowl", version: 0, positions: [] }]) })).statusCode).toBe(200);

    const rows = await env.app.ctx.db.select({ id: raidsTable.id, name: raidsTable.name, scheduledAt: raidsTable.scheduledAt, prep: raidsTable.prep })
      .from(raidsTable).where(eq(raidsTable.groupId, g.id));
    const now = new Date();
    const data = await journalExportData(env.app.ctx.db, g.id, rows, now);
    expect(data.plans).toHaveLength(1);
    expect(data.plans[0]).toMatchObject({ raidId: tonight, bosses: [{ boss: "ony:onyxia", positions: [
      { marker: 1, role: "t", x: 500, y: 120, name: "Tank", names: ["Gorrak"] },
      { marker: 2, role: "m", x: 300, y: 400, name: "Mêlée gauche", names: ["Brakka", "Ysalis"] },
    ] }] });
    expect(data.plans[0]!.at).toBe(Math.floor(new Date(rows.find(x => x.id === tonight)!.scheduledAt!).getTime() / 1000));

    const block = journalAddonExport({ id: g.id, name: g.name }, Math.floor(now.getTime() / 1000), data);
    expect(block).toContain(`\nP;${tonight};1;ony:onyxia;`);
    expect(block).toContain(`\nQ;${tonight};1;1;t;500;120;Tank;Gorrak\n`);
    expect(block).toContain(`\nQ;${tonight};1;2;m;300;400;Mêlée gauche;Brakka,Ysalis\n`);
    expect(block).not.toContain("Trop tard");
    expect(block).not.toContain(bd);
    // Servi par l'API avec le reste du bloc FRJ
    const served = await groupExport(env.app.ctx.db, g.id, gm.user.id, null);
    expect(served.journal).toContain(`\nQ;${tonight};1;1;t;500;120;Tank;Gorrak\n`);
  });

  it("modèle : enregistrer, lister, appliquer, supprimer", async () => {
    const { gm, p, g, gorrak } = await group("Modele");
    const r = await newRaid(gm.c, g, "Onyxia", 2);
    const tpl = `/api/groups/${g.id}/plan-templates`;
    const positions = [pos(1, { name: "Tank", role: "tank", x: 510, y: 100, characterIds: [gorrak.id] }), pos(7, { name: "Queue", x: 900, y: 900 })];
    const res = await gm.c.post(tpl, { name: "Onyxia, 2 flancs", positions });
    expect(res.statusCode).toBe(200);
    // Un membre ne l'enregistre pas
    expect((await p.c.post(tpl, { name: "Le mien", positions })).statusCode).toBe(403);
    // Lister (membres aussi) : positions sans persos
    const list = (await p.c.get(tpl)).json().templates;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Onyxia, 2 flancs" });
    expect(list[0].positions).toEqual([
      { marker: 1, name: "Tank", role: "tank", x: 510, y: 100, characterIds: [] },
      { marker: 7, name: "Queue", role: "all", x: 900, y: 900, characterIds: [] },
    ]);
    // Même nom : remplacé
    expect((await gm.c.post(tpl, { name: "Onyxia, 2 flancs", positions: [pos(2)] })).statusCode).toBe(200);
    const replaced = (await gm.c.get(tpl)).json().templates;
    expect(replaced).toHaveLength(1);
    expect(replaced[0].positions.map((x: PlanPosition) => x.marker)).toEqual([2]);
    // Appliquer : le site recopie ses positions dans le plan du boss et l'enregistre
    const applied = await gm.c.put(url(g, r), { base: null, plans: plansOf([{ boss: "ony:onyxia", version: 0, positions: replaced[0].positions }]) });
    expect(applied.json().plans.bosses[0].positions[0]).toMatchObject({ marker: 2, name: "Position 2" });
    // 20 au plus
    for (let i = 0; i < 19; i++) expect((await gm.c.post(tpl, { name: `Modèle ${i}`, positions: [pos(1)] })).statusCode).toBe(200);
    const full = await gm.c.post(tpl, { name: "Un de trop", positions: [pos(1)] });
    expect(full.statusCode).toBe(400);
    expect(full.json().error).toBe("20 modèles au plus.");
    // Supprimer : officiers seulement
    expect((await p.c.del(`${tpl}/${replaced[0].id}`)).statusCode).toBe(403);
    expect((await gm.c.del(`${tpl}/${replaced[0].id}`)).statusCode).toBe(200);
    expect((await gm.c.get(tpl)).json().templates).toHaveLength(19);
    expect((await gm.c.del(`${tpl}/${replaced[0].id}`)).statusCode).toBe(404);
  });

  it("perso hors de la guilde → 400 ; boss hors du Journal → 400", async () => {
    const { gm, g, gorrak } = await group("Refus");
    const other = await group("Ailleurs");
    const r = await newRaid(gm.c, g, "Onyxia", 2), mc = await newRaid(gm.c, g, "Molten Core", 2);
    const put = (raid: string, boss: string, ids: string[]) => gm.c.put(url(g, raid), { base: null, plans: plansOf([{ boss, version: 0, positions: [pos(1, { characterIds: ids })] }]) });
    const stranger = await put(r, "ony:onyxia", [gorrak.id, other.gorrak.id]);
    expect(stranger.statusCode).toBe(400);
    expect(stranger.json().error).toBe("Un perso du plan n'est pas dans la guilde.");
    const wrongBoss = await put(r, "hyjal:bandalar", [gorrak.id]);
    expect(wrongBoss.statusCode).toBe(400);
    expect(wrongBoss.json().error).toBe("Ce boss n'est pas dans le Journal de ce raid.");
    expect((await put(mc, "ony:onyxia", [gorrak.id])).statusCode).toBe(400);
    // Le plan n'a pas bougé
    expect((await gm.c.get(url(g, r))).json().plans).toEqual(EMPTY_PLANS);
    expect((await put(r, "ony:onyxia", [gorrak.id])).statusCode).toBe(200);
  });

  it("deux officiers en même temps : l'écriture est conditionnelle, le second reçoit 409 et le plan du premier reste", async () => {
    const { gm, g, gorrak, ysalis } = await group("Course");
    const r = await newRaid(gm.c, g, "Onyxia", 2);
    const db = env.app.ctx.db;
    // Les deux officiers ont lu le plan vide (base null) ; le premier enregistre
    const mine: RaidPlans = { ...plansOf([{ boss: "ony:onyxia", version: 1, positions: [pos(1, { characterIds: [gorrak.id] })] }]), updatedAt: "2026-12-19T20:00:00.000Z" };
    expect(await writePlans(db, r, null, mine)).toBe(true);
    // Le second avait passé la vérification avec la même base (null) avant cette écriture : la sienne ne passe pas
    const theirs: RaidPlans = { ...plansOf([{ boss: "ony:onyxia", version: 2, positions: [pos(2, { characterIds: [ysalis.id] })] }]), updatedAt: "2026-12-19T20:00:01.000Z" };
    expect(await writePlans(db, r, null, theirs)).toBe(false);
    const [row] = await db.select({ plans: raidsTable.plans }).from(raidsTable).where(eq(raidsTable.id, r));
    expect(row!.plans).toEqual(mine);
    // Avec la bonne base, elle passe
    expect(await writePlans(db, r, mine.updatedAt, theirs)).toBe(true);
    // Par la route : base périmée → 409, plan intact
    const stale = await gm.c.put(url(g, r), { base: mine.updatedAt, plans: mine });
    expect(stale.statusCode).toBe(409);
    expect((await gm.c.get(url(g, r))).json().plans).toEqual(theirs);
  });
});

