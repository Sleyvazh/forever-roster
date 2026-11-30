import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import { createWcl, normalizeReport, WclError } from "../src/lib/wcl";

/**
 * Client Warcraft Logs (podium, 30/11/2026) : jeton d'application, requête GraphQL, pages d'événements, erreurs, et
 * normalisation de la réponse vers la forme du calcul (@forever/game-data, wcl.ts).
 */

const CODE = "aBcD1234eFgH5678";
const cfg = (over: Record<string, string> = {}) => loadConfig({
  APP_ORIGIN: "https://forever-roster.test", DATABASE_URL: "postgres://x", WCL_CLIENT_ID: "id", WCL_CLIENT_SECRET: "secret", ...over,
} as NodeJS.ProcessEnv);

/** Réponse d'exemple, de la forme de l'API v2 (temps des combats relatifs au début du rapport). */
export function sampleReport() {
  return {
    title: "MC jeudi", startTime: 1_790_000_000_000, endTime: 1_790_010_800_000, zone: { name: "Molten Core" },
    fights: [
      { id: 1, encounterID: 663, name: "Lucifron", kill: false, startTime: 100_000, endTime: 160_000, friendlyPlayers: [1, 2, 3] },
      { id: 2, encounterID: 663, name: "Lucifron", kill: true, startTime: 300_000, endTime: 400_000, friendlyPlayers: [1, 2, 3] },
    ],
    masterData: { actors: [
      { id: 1, name: "Gorrak", subType: "Warrior", type: "Player" },
      { id: 2, name: "Brindille", subType: "Druid", type: "Player" },
      { id: 3, name: "Thalwen", subType: "Rogue", type: "Player" },
    ] },
    playerDetails: { data: { playerDetails: { tanks: [{ id: 1, name: "Gorrak" }], healers: [{ id: 2, name: "Brindille" }], dps: [{ id: 3, name: "Thalwen" }] } } },
    damageDone: { data: { entries: [{ id: 1, total: 90_000 }, { id: 3, total: 160_000 }], totalTime: 160_000 } },
    healing: { data: { entries: [{ id: 2, total: 50_000 }] } },
    damageTaken: { data: { entries: [{ id: 1, total: 80_000 }] } },
    interrupts: { data: [{ type: "interrupt", sourceID: 3, fight: 1 }], nextPageTimestamp: null },
    dispels: { data: [{ type: "dispel", sourceID: 2, isBuff: false, fight: 2 }, { type: "dispel", sourceID: 3, isBuff: true, fight: 2 }], nextPageTimestamp: null },
    deaths: { data: [{ type: "death", targetID: 3, fight: 1 }], nextPageTimestamp: null },
  };
}

type Call = { url: string; body: string };
function fakeFetch(answers: ((call: Call) => { status?: number; json: unknown })[]) {
  const calls: Call[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const call = { url: String(input), body: String(init?.body ?? "") };
    calls.push(call);
    const next = answers.shift();
    if (!next) throw new Error("appel de trop");
    const a = next(call);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}
const token = () => ({ json: { access_token: "tok", expires_in: 3600 } });
const report = (r: unknown) => () => ({ json: { data: { reportData: { report: r } } } });

describe("normalizeReport", () => {
  it("ramène la réponse à la forme du calcul", () => {
    const n = normalizeReport(sampleReport(), { interrupts: [], dispels: [], deaths: [] });
    expect(n.zone).toBe("Molten Core");
    expect(n.fights.map(f => [f.id, f.name, f.kill, f.players])).toEqual([[1, "Lucifron", false, [1, 2, 3]], [2, "Lucifron", true, [1, 2, 3]]]);
    expect(n.actors).toContainEqual({ id: 2, name: "Brindille", cls: "Druid" });
    expect(n.roles).toEqual({ 1: "tank", 2: "healer", 3: "dps" });
    expect(n.damageDone).toEqual({ 1: 90_000, 3: 160_000 });
    expect(n.healing).toEqual({ 2: 50_000 });
    expect(n.interrupts).toEqual({ 3: 1 });
    // isBuff : buff retiré à un ennemi (Purge) ; sinon débuff retiré à un allié (Antidote)
    expect(n.dispelsFriendly).toEqual({ 2: 1 });
    expect(n.dispelsEnemy).toEqual({ 3: 1 });
    expect(n.deaths).toEqual([{ id: 3, fight: 1 }]);
  });
});

describe("createWcl", () => {
  it("sans clé : not-configured, aucun appel", async () => {
    const { f, calls } = fakeFetch([]);
    const w = createWcl(cfg({ WCL_CLIENT_ID: "", WCL_CLIENT_SECRET: "" }), f);
    expect(w.configured).toBe(false);
    await expect(w.fetchReport(CODE)).rejects.toMatchObject({ kind: "not-configured" });
    expect(calls).toHaveLength(0);
  });

  it("demande un jeton, puis le rapport, et garde le jeton", async () => {
    const { f, calls } = fakeFetch([token, report(sampleReport()), report(sampleReport())]);
    const w = createWcl(cfg(), f);
    const n = await w.fetchReport(CODE);
    expect(n.title).toBe("MC jeudi");
    expect(calls[0]!.url).toBe("https://www.warcraftlogs.com/oauth/token");
    expect(calls[1]!.url).toBe("https://forever.warcraftlogs.com/api/v2/client");
    expect(calls[1]!.body).toContain(CODE);
    await w.fetchReport(CODE);
    expect(calls.filter(c => c.url.endsWith("/oauth/token"))).toHaveLength(1);
  });

  it("suit les pages d'événements", async () => {
    const first = { ...sampleReport(), deaths: { data: [{ type: "death", targetID: 3, fight: 1 }], nextPageTimestamp: 350_000 } };
    const { f, calls } = fakeFetch([token, report(first), report({ page: { data: [{ type: "death", targetID: 1, fight: 2 }], nextPageTimestamp: null } })]);
    const n = await createWcl(cfg(), f).fetchReport(CODE);
    expect(n.deaths).toEqual([{ id: 3, fight: 1 }, { id: 1, fight: 2 }]);
    expect(calls[2]!.body).toContain("350000");
  });

  it("erreurs : privé, introuvable, indisponible", async () => {
    const priv = fakeFetch([token, () => ({ json: { errors: [{ message: "You do not have permission to view this report." }], data: { reportData: { report: null } } } })]);
    await expect(createWcl(cfg(), priv.f).fetchReport(CODE)).rejects.toMatchObject({ kind: "private" });
    const none = fakeFetch([token, () => ({ json: { errors: [{ message: "This report does not exist." }], data: { reportData: { report: null } } } })]);
    await expect(createWcl(cfg(), none.f).fetchReport(CODE)).rejects.toMatchObject({ kind: "not-found" });
    const down = fakeFetch([token, () => ({ status: 502, json: {} })]);
    const e = await createWcl(cfg(), down.f).fetchReport(CODE).catch(x => x);
    expect(e).toBeInstanceOf(WclError);
    expect(e.kind).toBe("unavailable");
  });

  it("adresse de l'API réglable", async () => {
    const { f, calls } = fakeFetch([token, report(sampleReport())]);
    await createWcl(cfg({ WCL_API_URL: "https://classic.warcraftlogs.com/api/v2/client" }), f).fetchReport(CODE);
    expect(calls[1]!.url).toBe("https://classic.warcraftlogs.com/api/v2/client");
  });
});
