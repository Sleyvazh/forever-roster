import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_TACTICS, journalBosses } from "@forever/game-data";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/** Retouche de la tactique du Journal de raid : lecture par les membres, retouche par les officiers, journal du compte. */
let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });

async function guild(name: string) {
  const gm = await signedIn(env, `${name}Chef`), p = await signedIn(env, `${name}Joueur`);
  const g = (await gm.c.post("/api/groups", { name })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 3, expiresInHours: 24 })).json().invite;
  await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  return { gm, p, g };
}
const list = `/api/groups`;
const boss = "ony:onyxia";
const putUrl = (g: { id: string }, key = boss) => `${list}/${g.id}/tactics/${encodeURIComponent(key)}`;
type Row = { key: string; name: string; raid: string; base: Record<string, string[]> | null; unsure: boolean; ref: string | null; edits: Record<string, { lines: string[]; by: string; at: string }> };
const row = (d: { bosses: Row[] }, key = boss) => d.bosses.find(b => b.key === key)!;

describe("tactiques du Journal", () => {
  it("un membre lit la base et les retouches de sa guilde", async () => {
    const { gm, p, g } = await guild("Lecture");
    const d = (await p.c.get(`${list}/${g.id}/tactics`)).json();
    expect(d.bosses).toHaveLength(22);
    expect(d.canEdit).toBe(false);
    expect((await gm.c.get(`${list}/${g.id}/tactics`)).json().canEdit).toBe(true);
    expect(d.bosses.map((b: Row) => b.key)).toEqual(["bd", "hyjal", "ony"].flatMap(r => journalBosses(r).map(b => b.key)));
    const ony = row(d);
    expect(ony).toMatchObject({ name: "Onyxia", raid: "ony", ref: BASE_TACTICS[boss]!.ref, edits: {} });
    expect(ony.base).toEqual(BASE_TACTICS[boss]!.fr);
    // Boss à clé avec espaces
    expect(row(d, "bd:del lynar songwood").key).toBe("bd:del lynar songwood");
    await gm.c.put(putUrl(g), { block: "tank", lines: ["Greta tient Onyxia"] });
    const e = (await p.c.get(`${list}/${g.id}/tactics`)).json();
    expect(row(e).edits.tank).toMatchObject({ lines: ["Greta tient Onyxia"], by: expect.any(String) });
    expect(typeof row(e).edits.tank!.at).toBe("string");
    // Langue demandée : base anglaise
    const en = (await p.c.req("GET", `${list}/${g.id}/tactics`, undefined, { "x-lang": "en" })).json();
    expect(row(en).base).toEqual(BASE_TACTICS[boss]!.en);
  });

  it("un officier retouche un bloc ; les autres blocs restent ceux de la base", async () => {
    const { gm, g } = await guild("Retouche");
    const r = await gm.c.put(putUrl(g, "bd:del lynar songwood"), { block: "heal", lines: ["  Thalion soigne le tank  ", "Vex dissipe"] });
    expect(r.statusCode).toBe(200);
    const d = (await gm.c.get(`${list}/${g.id}/tactics`)).json();
    const b = row(d, "bd:del lynar songwood");
    expect(b.edits.heal!.lines).toEqual(["Thalion soigne le tank", "Vex dissipe"]);
    expect(Object.keys(b.edits)).toEqual(["heal"]);
    expect(b.base).toEqual(BASE_TACTICS["bd:del lynar songwood"]!.fr);
    expect(row(d).edits).toEqual({});
  });

  it("lines null revient à la base ; une liste vide reste une retouche vide", async () => {
    const { gm, g } = await guild("Retour");
    await gm.c.put(putUrl(g), { block: "melee", lines: ["Orvane frappe"] });
    await gm.c.put(putUrl(g), { block: "ranged", lines: ["  ", ""] });
    let d = (await gm.c.get(`${list}/${g.id}/tactics`)).json();
    expect(row(d).edits.melee!.lines).toEqual(["Orvane frappe"]);
    expect(row(d).edits.ranged!.lines).toEqual([]);
    expect((await gm.c.put(putUrl(g), { block: "melee", lines: null })).statusCode).toBe(200);
    d = (await gm.c.get(`${list}/${g.id}/tactics`)).json();
    expect(row(d).edits.melee).toBeUndefined();
    expect(row(d).edits.ranged).toBeDefined();
  });

  it("coupe à 5 points de 160 caractères (8 sorts)", async () => {
    const { gm, g } = await guild("Plafonds");
    await gm.c.put(putUrl(g), { block: "tank", lines: ["1", "2", "3", "4", "5", "6", "a".repeat(200)] });
    await gm.c.put(putUrl(g), { block: "spells", lines: Array.from({ length: 10 }, (_, i) => `s${i} : x`) });
    await gm.c.put(putUrl(g), { block: "heal", lines: ["b".repeat(200)] });
    const e = row((await gm.c.get(`${list}/${g.id}/tactics`)).json()).edits;
    expect(e.tank!.lines).toEqual(["1", "2", "3", "4", "5"]);
    expect(e.spells!.lines).toHaveLength(8);
    expect(e.heal!.lines[0]).toHaveLength(160);
    expect((await gm.c.put(putUrl(g), { block: "phases", lines: ["x"] })).statusCode).toBe(400);
  });

  it("réservé aux officiers → 403 ; boss hors du Journal → 404", async () => {
    const { gm, p, g } = await guild("Droits");
    expect((await p.c.put(putUrl(g), { block: "tank", lines: ["x"] })).statusCode).toBe(403);
    expect((await gm.c.put(putUrl(g, "mc:ragnaros"), { block: "tank", lines: ["x"] })).statusCode).toBe(404);
    const miss = await gm.c.req("PUT", putUrl(g, "ony:inconnu"), { block: "tank", lines: ["x"] }, { "x-lang": "en" });
    expect(miss.statusCode).toBe(404);
    expect(miss.json().error).toBe("This boss is not in the Journal.");
    const out = await signedIn(env, "DroitsDehors");
    expect((await out.c.get(`${list}/${g.id}/tactics`)).statusCode).toBe(404);
  });

  it("la retouche d'une guilde n'apparaît pas dans une autre", async () => {
    const a = await guild("Alpha"), b = await guild("Bravo");
    await a.gm.c.put(putUrl(a.g), { block: "tank", lines: ["Gorrak prend Onyxia"] });
    expect(row((await b.gm.c.get(`${list}/${b.g.id}/tactics`)).json()).edits).toEqual({});
    expect(row((await a.p.c.get(`${list}/${a.g.id}/tactics`)).json()).edits.tank).toBeDefined();
  });

  it("journal du compte : tactic_edited", async () => {
    const { gm, g } = await guild("Journal");
    await gm.c.put(putUrl(g), { block: "tank", lines: ["Brakka"] });
    const ev = (await gm.c.get("/api/account/audit")).json().events as { type: string; meta?: Record<string, unknown> }[];
    const e = ev.find(x => x.type === "tactic_edited");
    expect(e?.meta).toMatchObject({ boss, block: "tank" });
  });
});
