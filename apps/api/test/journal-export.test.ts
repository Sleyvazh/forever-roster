import { createVerify } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { canonicalGroupBlock, groupBlockSignature, journalBosses, splitGroupBlocks, type GroupBlockKind } from "@forever/game-data";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { raids as raidsTable } from "../src/db/schema";
import { journalExportData } from "../src/lib/journal";
import { syncSigner } from "../src/lib/sync-signing";
import { groupExport } from "../src/routes/addon";
import { frgEtag } from "../src/routes/sync";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/**
 * Bloc du Journal de raid (FRJ, addon 1.12.0) servi par l'API : retouches de la tactique des boss des raids à venir, bloc
 * signé à part, placé avant tous les blocs FRG ; le bloc FRG ne change pas d'un octet. Noms fictifs.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (name: string) => readFileSync(path.join(ROOT, "addon/tests/fixtures", name), "utf8");
const PUBLIC_PEM = fixture("site-test-key.pub.pem");
const KEY = Buffer.from(fixture("site-test-key.pem")).toString("base64");

let env: TestEnv;
beforeAll(async () => { env = await setup({ SYNC_SIGNING_KEY: KEY }); });
afterAll(async () => { await env.close(); });

function verified(block: string, kind: GroupBlockKind) {
  const s = groupBlockSignature(block);
  if (!s || s.keyId !== "a3de5db8") return false;
  return createVerify("sha256").update(Buffer.from(canonicalGroupBlock(block, kind), "utf8")).verify(PUBLIC_PEM, s.signature, "base64");
}
const DAY = 86400e3;
const heads = (text: string) => text.split("\n").filter(l => /^FR[GJ];/.test(l)).map(l => l.slice(0, 3));

/** Guilde : officier Thalion (perso Thalion), membre Greta (perso Greta Coulé), raids donnés (nom, dans n jours). */
async function guild(tag: string, raids: [string, number][], raid: Record<string, unknown> = {}) {
  const gm = await signedIn(env, `Thalion${tag}`), mem = await signedIn(env, `Greta${tag}`);
  const g = (await gm.c.post("/api/groups", { name: `Les Veilleurs ${tag}` })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 5, expiresInHours: 24 })).json().invite;
  expect((await mem.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) })).statusCode).toBe(200);
  for (const [c, name] of [[gm.c, "Thalion"], [mem.c, "Greta Coulé"]] as const) {
    const ch = (await c.post("/api/characters", { name, race: "Orc", cls: "Warrior" })).json().character;
    expect((await c.put(`/api/groups/${g.id}/characters/${ch.id}`, { assigned: true })).statusCode).toBe(200);
  }
  const ids: string[] = [];
  for (const [name, days] of raids) {
    ids.push((await gm.c.post(`/api/groups/${g.id}/raids`, { name, scheduledAt: new Date(Date.now() + days * DAY).toISOString(), ...raid })).json().raid.id);
  }
  const edit = async (boss: string, block: string, lines: string[]) =>
    expect((await gm.c.put(`/api/groups/${g.id}/tactics/${encodeURIComponent(boss)}`, { block, lines })).statusCode).toBe(200);
  return { gm, mem, g, ids, edit };
}
const raidRowsOf = (groupId: string) => env.app.ctx.db.select({ id: raidsTable.id, name: raidsTable.name, scheduledAt: raidsTable.scheduledAt, prep: raidsTable.prep })
  .from(raidsTable).where(eq(raidsTable.groupId, groupId));

describe("journalExportData", () => {
  it("retouches des boss des raids à venir du Journal, le raid le plus proche d'abord ; rien pour les autres instances", async () => {
    const s = await guild("A", [["Hyjal Summit", 3], ["Onyxia", 1], ["Molten Core", 2]]);
    const hyjal = journalBosses("hyjal")[0]!.key;
    await s.edit(hyjal, "heal", ["Ysalis soigne les tanks"]);
    await s.edit("ony:onyxia", "tank", ["Gorrak tient Onyxia"]);
    await s.edit("ony:onyxia", "spells", ["Souffle : jamais devant"]);
    await s.edit("bd:del lynar songwood", "melee", ["Pas de raid Barrow Deeps : pas envoyé"]);
    const data = await journalExportData(env.app.ctx.db, s.g.id, await raidRowsOf(s.g.id), new Date());
    expect(data.plans).toEqual([]);
    expect(data.places).toEqual([]);
    expect(data.chances).toEqual([]);
    expect(data.edits.map(e => [e.boss, e.block, e.lines])).toEqual([
      ["ony:onyxia", "tank", ["Gorrak tient Onyxia"]],
      ["ony:onyxia", "spells", ["Souffle : jamais devant"]],
      [hyjal, "heal", ["Ysalis soigne les tanks"]],
    ]);
    expect(data.edits.every(e => Number.isInteger(e.version) && e.version > 1_700_000_000)).toBe(true);
    // Aucun raid du Journal à venir : rien
    const none = await guild("A2", [["Molten Core", 1]]);
    await none.edit("ony:onyxia", "tank", ["Gorrak"]);
    expect((await journalExportData(env.app.ctx.db, none.g.id, await raidRowsOf(none.g.id), new Date())).edits).toEqual([]);
  });
});

describe("textes servis", () => {
  it("le bloc FRG d'un groupe est identique octet pour octet avec ou sans Journal", async () => {
    const s = await guild("B", [["Onyxia", 1]]);
    const signer = syncSigner(env.cfg);
    // Même instant de génération pour les deux exports (la date est dans l'en-tête signé, et la fenêtre de la soirée en
    // dépend) : l'horloge (Date.now et new Date()) est figée, sans quoi un passage à la seconde suivante entre les deux
    // changerait le FRG. Seul Date est simulé : les minuteries (pilote Postgres, Fastify) restent réelles.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date());
    let before, after;
    try {
      before = await groupExport(env.app.ctx.db, s.g.id, s.mem.user.id, signer);
      await s.edit("ony:onyxia", "tank", ["Gorrak tient Onyxia"]);
      after = await groupExport(env.app.ctx.db, s.g.id, s.mem.user.id, signer);
    } finally { vi.useRealTimers(); }
    expect(before.journal).toBe("");
    expect(after.text).toBe(before.text);
    expect(after.journal).toMatch(/^FRJ;1;/);
    expect(after.journal).toContain("\nE;ony:onyxia;tank;");
    expect(after.journal).toContain("\nM;Greta,Thalion\nZ;a3de5db8;");
    expect(verified(after.journal, "FRJ")).toBe(true);
  });

  it("/sync/frg et /addon/export : les FRJ précèdent tous les FRG", async () => {
    const s = await guild("C", [["Onyxia", 1]]);
    await s.edit("ony:onyxia", "tank", ["Gorrak tient Onyxia"]);
    // Deuxième guilde du même joueur, avec un raid Hyjal et une retouche ; troisième sans Journal
    const g2 = (await s.gm.c.post("/api/groups", { name: "Autre guilde C" })).json().group;
    await s.gm.c.post(`/api/groups/${g2.id}/raids`, { name: "Hyjal Summit", scheduledAt: new Date(Date.now() + DAY).toISOString() });
    await s.gm.c.put(`/api/groups/${g2.id}/tactics/${encodeURIComponent(journalBosses("hyjal")[0]!.key)}`, { block: "heal", lines: ["Vex soigne"] });
    await s.gm.c.post("/api/groups", { name: "Sans journal C" });

    const all = (await s.gm.c.get("/api/addon/export")).json().text as string;
    expect(heads(all)).toEqual(["FRJ", "FRJ", "FRG", "FRG", "FRG"]);
    expect(splitGroupBlocks(all, "FRJ").every(b => verified(b, "FRJ"))).toBe(true);
    expect(splitGroupBlocks(all, "FRG").every(b => verified(b, "FRG"))).toBe(true);

    const anon = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
      env.app.inject({ method: method as "GET", url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
    const start = (await anon("POST", "/api/devices/pair", { name: "PC-THALION", platform: "Windows 11", appVersion: "0.4.0" })).json();
    expect((await s.gm.c.post("/api/devices/pair/approve", { code: start.userCode })).statusCode).toBe(200);
    const token = (await anon("POST", "/api/devices/pair/poll", { pairId: start.pairId })).json().token as string;
    const res = await anon("GET", "/api/sync/frg", undefined, { authorization: `Bearer ${token}` });
    const text = res.json().text as string;
    expect(heads(text)).toEqual(["FRJ", "FRJ", "FRG", "FRG", "FRG"]);
    expect((await anon("GET", "/api/sync/frg", undefined, { authorization: `Bearer ${token}`, "if-none-match": res.headers.etag as string })).statusCode).toBe(304);

    // Un seul groupe (onglet Raids) : son FRJ puis son FRG
    const one = (await s.mem.c.get(`/api/groups/${s.g.id}/addon-export`)).json().text as string;
    expect(heads(one)).toEqual(["FRJ", "FRG"]);
    expect(one.split("\n")[0]).toContain(`;${s.g.id};`);
  });

  it("ETag : la date de génération du FRJ n'en fait pas partie ; une retouche, si", async () => {
    const s = await guild("D", [["Onyxia", 1]]);
    await s.edit("ony:onyxia", "tank", ["Gorrak tient Onyxia"]);
    const text = (await s.gm.c.get("/api/addon/export")).json().text as string;
    expect(heads(text)).toEqual(["FRJ", "FRG"]);
    const later = text.replace(/^(FR[GJ];1;[^;]+;)\d+/gm, "$11").replace(/^Z;a3de5db8;.*$/gm, "Z;a3de5db8;QUJD");
    expect(later).not.toBe(text);
    expect(frgEtag(later)).toBe(frgEtag(text));
    expect(frgEtag(text.replace("Gorrak tient Onyxia", "Gorrak tient Onyxia au mur"))).not.toBe(frgEtag(text));
  });

  it("soft reserve cachée : ni le FRG ni le FRJ ne sont signés", async () => {
    const s = await guild("E", [["Onyxia", 1]], { lootMode: "softres", srHidden: true });
    await s.edit("ony:onyxia", "tank", ["Gorrak tient Onyxia"]);
    const text = (await s.mem.c.get(`/api/groups/${s.g.id}/addon-export`)).json().text as string;
    const [frj] = splitGroupBlocks(text, "FRJ"), [frg] = splitGroupBlocks(text, "FRG");
    expect(frj).toMatch(/\nM;Greta,Thalion\nEND;1$/);
    expect(groupBlockSignature(frj!)).toBeNull();
    expect(groupBlockSignature(frg!)).toBeNull();
  });
});
