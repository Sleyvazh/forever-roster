import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { raidLogs, raids as raidsTable } from "../src/db/schema";
import type { RaidLogKill, RaidLogLoot } from "../src/db/schema";
import { journalChances, journalExportData, resetJournalChances } from "../src/lib/journal";
import { groupExport } from "../src/routes/addon";
import { syncSigner } from "../src/lib/sync-signing";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setup, signedIn, type TestEnv } from "./helpers";

/** Chances de butin vues par les guildes du site (Journal de raid) : sommes sur tous les bilans, sans guilde ni soirée. Noms fictifs. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const KEY = Buffer.from(readFileSync(path.join(ROOT, "addon/tests/fixtures/site-test-key.pem"), "utf8")).toString("base64");

let env: TestEnv;
const db = () => env.app.ctx.db;
beforeAll(async () => { env = await setup({ SYNC_SIGNING_KEY: KEY }); });
afterAll(async () => { await env.close(); });
beforeEach(async () => { resetJournalChances(); await db().delete(raidLogs); });

const NOW = new Date("2026-12-19T20:00:00Z");
const DEATHBRINGER = 17068, SHARD = 17064;
const kill = (boss = "Onyxia"): RaidLogKill => ({ boss, at: 100, tries: 1 });
const drop = (itemId: number, boss = "Onyxia"): RaidLogLoot => ({ itemId, name: `Objet ${itemId}`, at: 100, boss });

let n = 0;
/** Une guilde (nom donné) et ses bilans : (nom du raid, kills, butin). */
async function guildWith(name: string, logs: { raid?: string; kills: RaidLogKill[]; loot?: RaidLogLoot[] }[]) {
  const gm = await signedIn(env, `Chef${++n}`);
  const g = (await gm.c.post("/api/groups", { name })).json().group;
  for (const l of logs) {
    const [r] = await db().insert(raidsTable).values({ groupId: g.id, name: l.raid ?? "Onyxia", scheduledAt: NOW, createdBy: gm.user.id }).returning();
    await db().insert(raidLogs).values({ raidId: r!.id, startedAt: NOW, endedAt: new Date(NOW.getTime() + 3_600_000), kills: l.kills, loot: l.loot ?? [] });
  }
  return { gm, g };
}
const ony = async () => (await journalChances(db(), NOW)).find(c => c.boss === "ony:onyxia");

describe("journalChances", () => {
  it("14 bilans avec Onyxia vaincue, l'objet 17068 tombé dans 4 → { boss: 'ony:onyxia', kills: 14, items: { 17068: 4 } }", async () => {
    await guildWith("Les Veilleurs Chances1", Array.from({ length: 14 }, (_, i) => ({ kills: [kill()], loot: i < 4 ? [drop(DEATHBRINGER)] : [] })));
    expect(await journalChances(db(), NOW)).toEqual([{ boss: "ony:onyxia", kills: 14, items: { [DEATHBRINGER]: 4 } }]);
  });

  it("deux exemplaires du même objet sur un kill comptent une fois (et un boss listé deux fois, un seul kill)", async () => {
    await guildWith("Les Veilleurs Chances2", [{ kills: [kill(), kill("ONYXIA")], loot: [drop(DEATHBRINGER), drop(DEATHBRINGER), drop(SHARD)] }]);
    expect(await ony()).toEqual({ boss: "ony:onyxia", kills: 1, items: { [DEATHBRINGER]: 1, [SHARD]: 1 } });
  });

  it("un bilan sans ligne B (d'avant le patch) ne compte pas", async () => {
    await guildWith("Les Veilleurs Chances3", [{ kills: [], loot: [drop(DEATHBRINGER)] }, { kills: [kill()], loot: [] }]);
    expect(await ony()).toEqual({ boss: "ony:onyxia", kills: 1, items: {} });
  });

  it("un objet hors de la table du boss n'entre pas, ni un boss ou une instance inconnus", async () => {
    await guildWith("Les Veilleurs Chances4", [
      { kills: [kill()], loot: [drop(999999), drop(DEATHBRINGER, "Lucifron")] },
      { kills: [kill("Boss Inconnu")], loot: [] },
      { raid: "Molten Core", kills: [kill("Lucifron")], loot: [] },
    ]);
    expect(await journalChances(db(), NOW)).toEqual([{ boss: "ony:onyxia", kills: 1, items: {} }]);
  });

  it("les bilans de deux guildes s'additionnent, aucune guilde n'apparaît dans le bloc", async () => {
    const a = await guildWith("Les Veilleurs Alpha", [{ kills: [kill()], loot: [drop(DEATHBRINGER)] }]);
    const b = await guildWith("Les Rôdeurs Beta", [{ kills: [kill()], loot: [drop(DEATHBRINGER)] }, { kills: [kill()], loot: [] }]);
    expect(await ony()).toEqual({ boss: "ony:onyxia", kills: 3, items: { [DEATHBRINGER]: 2 } });
    // Le lecteur est membre de la guilde A seulement : son FRJ voit quand même les kills de B, sans nom ni id de B
    await a.gm.c.put(`/api/groups/${a.g.id}/tactics/${encodeURIComponent("ony:onyxia")}`, { block: "tank", lines: ["Gorrak"] });
    const rows = await db().select({ id: raidsTable.id, name: raidsTable.name, scheduledAt: raidsTable.scheduledAt, prep: raidsTable.prep }).from(raidsTable).where(eq(raidsTable.groupId, a.g.id));
    const data = await journalExportData(db(), a.g.id, rows, NOW);
    expect(data.chances).toEqual([{ boss: "ony:onyxia", kills: 3, items: { [DEATHBRINGER]: 2 } }]);
    const exp = await groupExport(db(), a.g.id, a.gm.user.id, syncSigner(env.cfg));
    expect(exp.journal).toContain("\nC;ony:onyxia;3;17068:2\n");
    for (const secret of ["Rôdeurs", "Beta", b.g.id, b.gm.user.id]) expect(exp.journal).not.toContain(secret);
  });

  it("le résultat est gardé une heure en mémoire", async () => {
    await guildWith("Les Veilleurs Chances6", [{ kills: [kill()] }]);
    expect((await ony())?.kills).toBe(1);
    await guildWith("Les Veilleurs Chances7", [{ kills: [kill()] }]);
    expect((await ony())?.kills).toBe(1);
    expect((await journalChances(db(), new Date(NOW.getTime() + 59 * 60_000))).find(c => c.boss === "ony:onyxia")?.kills).toBe(1);
    expect((await journalChances(db(), new Date(NOW.getTime() + 61 * 60_000))).find(c => c.boss === "ony:onyxia")?.kills).toBe(2);
  });
});

describe("FRJ d'une guilde sans raid du Journal à venir", () => {
  const text = (g: { g: { id: string }; gm: { user: { id: string } } }) => groupExport(db(), g.g.id, g.gm.user.id, syncSigner(env.cfg));

  it("sans aucun raid : un bloc FRJ ne portant que des lignes C ; sans kill nulle part, pas de bloc ; le FRG ne change pas", async () => {
    const s = await guildWith("Les Veilleurs Sans Raid", []);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const before = await text(s);
      expect(before.journal).toBe("");
      await guildWith("Les Rôdeurs Ailleurs", [{ kills: [kill()], loot: [drop(DEATHBRINGER)] }]);
      resetJournalChances();
      const after = await text(s);
      expect(after.text).toBe(before.text);
      expect(after.journal).toMatch(/^FRJ;1;/);
      const lines = after.journal.split("\n").filter(l => !/^(FRJ|M|Z|END)[;]/.test(l));
      expect(lines).toEqual(["C;ony:onyxia;1;17068:1"]);
      expect(after.journal).not.toContain("Rôdeurs");
    } finally { vi.useRealTimers(); }
  });

  it("avec un raid Onyxia à venir : plans, retouches et chances ; le FRG ne change pas", async () => {
    const s = await guildWith("Les Veilleurs Avec Raid", [{ kills: [], loot: [] }]);
    await guildWith("Les Rôdeurs Ailleurs 2", [{ kills: [kill()], loot: [drop(DEATHBRINGER)] }]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const before = await text(s);
      expect((await s.gm.c.put(`/api/groups/${s.g.id}/tactics/${encodeURIComponent("ony:onyxia")}`, { block: "tank", lines: ["Gorrak"] })).statusCode).toBe(200);
      const after = await text(s);
      expect(after.text).toBe(before.text);
      expect(after.journal).toContain("\nC;ony:onyxia;1;17068:1\n");
      expect(after.journal).toContain("\nE;ony:onyxia;tank;");
    } finally { vi.useRealTimers(); }
  });
});
