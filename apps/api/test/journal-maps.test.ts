import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { JOURNAL_SHEETS, type MapSheet } from "@forever/game-data";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { auditEvents, journalPlaces, raids as raidsTable, users } from "../src/db/schema";
import { resetJournalChances } from "../src/lib/journal";
import { groupExport } from "../src/routes/addon";
import { syncSigner } from "../src/lib/sync-signing";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { setup, signedIn, type TestEnv } from "./helpers";

/** Cartes des raids (Journal de raid) : l'admin du site pose les boss, le bloc FRJ de chaque guilde les porte (lignes K). */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const KEY = Buffer.from(readFileSync(path.join(ROOT, "addon/tests/fixtures/site-test-key.pem"), "utf8")).toString("base64");
const TILES = mkdtempSync(path.join(tmpdir(), "journal-tiles-"));

let env: TestEnv;
const db = () => env.app.ctx.db;
beforeAll(async () => { env = await setup({ SYNC_SIGNING_KEY: KEY, JOURNAL_TILES_DIR: TILES }); });
afterAll(async () => { await env.close(); rmSync(TILES, { recursive: true, force: true }); });
beforeEach(async () => { resetJournalChances(); await db().delete(journalPlaces); });

/** Liste de feuilles posée le temps d'un test (le paquet porte la vraie feuille d'Onyxia ; bd et hyjal restent vides). */
const sheet = (name: string, files: number[]): MapSheet => ({ name, w: 512, h: 256, tiles: files.map((file, i) => ({ file, x: i * 256, y: 0, w: 256, h: 256, rot: 90 as const })) });
const original = { ...JOURNAL_SHEETS };
afterEach(() => { Object.assign(JOURNAL_SHEETS, original); });

const ONY = "ony:onyxia";
const url = (boss: string) => `/api/admin/journal/places/${encodeURIComponent(boss)}`;
const place = { sheet: 1, x: 420, y: 310, frame: { x: 300, y: 200, w: 400, h: 250 } };
const NOW = new Date("2026-12-19T20:00:00Z");

let n = 0;
async function admin() {
  const a = await signedIn(env, `Admin${++n}`);
  await db().update(users).set({ siteAdmin: true }).where(eq(users.id, a.user.id));
  return a;
}
async function guild(name: string, withRaid: boolean) {
  const gm = await signedIn(env, `Chef${++n}`);
  const g = (await gm.c.post("/api/groups", { name })).json().group;
  if (withRaid) await db().insert(raidsTable).values({ groupId: g.id, name: "Onyxia", scheduledAt: NOW, createdBy: gm.user.id });
  return { gm, g };
}
const exportOf = (s: { g: { id: string }; gm: { user: { id: string } } }) => groupExport(db(), s.g.id, s.gm.user.id, syncSigner(env.cfg));
const kLines = (journal: string) => journal.split("\n").filter(l => l.startsWith("K;"));

describe("Cartes des raids : places des boss", () => {
  it("un admin pose Onyxia et son cadre ; GET /journal/maps les rend", async () => {
    const a = await admin();
    const res = await a.c.put(url(ONY), place);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ place: { boss: ONY, ...place } });
    const maps = (await a.c.get("/api/journal/maps")).json();
    expect(maps.raids.map((r: { key: string }) => r.key)).toEqual(["bd", "hyjal", "ony"]);
    const ony = maps.raids.find((r: { key: string }) => r.key === "ony");
    expect(ony.name).toBe("Onyxia's Lair");
    // La vraie feuille relevée d'Onyxia part telle quelle, avec le compte des tuiles présentes (aucune dans ce dossier)
    expect(ony.sheets).toEqual(JOURNAL_SHEETS.ony!.map(s => ({ ...s, present: 0 })));
    expect(ony.sheets[0]).toMatchObject({ name: "Onyxia's Lair", w: 771, h: 636 });
    expect(ony.sheets[0].tiles).toHaveLength(11);
    expect(ony.bosses).toEqual([{ key: ONY, name: "Onyxia", place: { boss: ONY, ...place } }]);
    const bd = maps.raids.find((r: { key: string }) => r.key === "bd");
    expect(bd.bosses.length).toBeGreaterThan(1);
    expect(bd.bosses.every((b: { place: unknown }) => b.place === null)).toBe(true);
    expect(bd.sheets).toEqual([]); // carte pas encore validée : liste vide
    // Reposer le même boss remplace sa place (sans cadre cette fois), et le journal du compte garde la trace
    expect((await a.c.put(url(ONY), { sheet: 1, x: 5, y: 6, frame: null })).json().place).toEqual({ boss: ONY, sheet: 1, x: 5, y: 6, frame: null });
    expect(await db().select().from(journalPlaces)).toHaveLength(1);
    const log = (await db().select().from(auditEvents).where(eq(auditEvents.userId, a.user.id))).filter(e => e.type === "journal_place_set");
    expect(log).toHaveLength(2);
    expect(log[0]!.meta).toMatchObject({ boss: ONY });
  });

  it("un officier de guilde n'est pas admin du site → 403 ; sans compte → 401", async () => {
    const s = await guild("Les Veilleurs Cartes", false);
    expect((await s.gm.c.put(url(ONY), place)).statusCode).toBe(403);
    expect(await db().select().from(journalPlaces)).toHaveLength(0);
    // Lire la carte reste permis à tout compte connecté
    expect((await s.gm.c.get("/api/journal/maps")).statusCode).toBe(200);
    const anon = await env.app.inject({ method: "GET", url: "/api/journal/maps" });
    expect(anon.statusCode).toBe(401);
  });

  it("coordonnées hors de 0..1000 ou cadre de largeur nulle → 400", async () => {
    const a = await admin();
    const bad: [string, unknown][] = [
      ["x trop grand", { ...place, x: 1001 }],
      ["y négatif", { ...place, y: -1 }],
      ["x non entier", { ...place, x: 10.5 }],
      ["x en texte", { ...place, x: "10" }],
      ["largeur nulle", { ...place, frame: { x: 10, y: 10, w: 0, h: 50 } }],
      ["hauteur négative", { ...place, frame: { x: 10, y: 10, w: 50, h: -5 } }],
      ["cadre qui dépasse à droite", { ...place, frame: { x: 900, y: 10, w: 101, h: 50 } }],
      ["cadre qui dépasse en bas", { ...place, frame: { x: 10, y: 990, w: 50, h: 11 } }],
      ["cadre hors de la carte", { ...place, frame: { x: 1001, y: 10, w: 1, h: 1 } }],
      ["feuille 0", { ...place, sheet: 0 }],
      ["feuille 2 sans feuille relevée", { ...place, sheet: 2 }],
      ["cadre à moitié rempli", { ...place, frame: { x: 10, y: 10 } }],
    ];
    for (const [why, body] of bad) expect([why, (await a.c.put(url(ONY), body)).statusCode]).toEqual([why, 400]);
    expect((await a.c.put(url("ony:inconnu"), place)).statusCode).toBe(400);
    expect((await a.c.put(url("ony:onyxia"), { sheet: 1, x: 5, y: 5 })).statusCode).toBe(400); // frame manquant
    expect(await db().select().from(journalPlaces)).toHaveLength(0);
  });

  it("accepte les bords (0 et 1000, cadre collé au coin) et un point hors de son cadre", async () => {
    const a = await admin();
    expect((await a.c.put(url(ONY), { sheet: 1, x: 1000, y: 0, frame: { x: 0, y: 0, w: 1000, h: 1000 } })).statusCode).toBe(200);
    expect((await a.c.put(url(ONY), { sheet: 1, x: 900, y: 900, frame: { x: 10, y: 10, w: 100, h: 100 } })).statusCode).toBe(200);
  });

  it("la feuille est le rang dans la liste du raid : 2 feuilles relevées, 2 accepté, 3 refusé", async () => {
    const a = await admin();
    JOURNAL_SHEETS.ony = [sheet("Haut", [1, 2]), sheet("Bas", [3, 4])];
    expect((await a.c.put(url(ONY), { ...place, sheet: 2 })).statusCode).toBe(200);
    expect((await a.c.put(url(ONY), { ...place, sheet: 3 })).statusCode).toBe(400);
    // Les feuilles d'un autre raid ne comptent pas
    expect((await a.c.put(url("bd:inconnu"), place)).statusCode).toBe(400);
  });

  it("null retire la place (et ne dit rien de plus quand il n'y en a pas)", async () => {
    const a = await admin();
    await a.c.put(url(ONY), place);
    const res = await a.c.req("PUT", url(ONY), undefined, { "content-type": "application/json" });
    expect(res.statusCode).toBe(400); // pas de corps du tout : ce n'est pas « null »
    const gone = await a.c.req("PUT", url(ONY), "null" as unknown as object, { "content-type": "application/json" });
    expect(gone.statusCode).toBe(200);
    expect(gone.json()).toEqual({ place: null });
    expect(await db().select().from(journalPlaces)).toHaveLength(0);
    const maps = (await a.c.get("/api/journal/maps")).json();
    expect(maps.raids.find((r: { key: string }) => r.key === "ony").bosses[0].place).toBeNull();
    const again = await a.c.req("PUT", url(ONY), "null" as unknown as object, { "content-type": "application/json" });
    expect(again.statusCode).toBe(200);
    const log = (await db().select().from(auditEvents).where(eq(auditEvents.userId, a.user.id))).filter(e => e.type === "journal_place_removed");
    expect(log).toHaveLength(1);
  });
});

describe("Cartes des raids : lignes K du bloc FRJ", () => {
  it("la place part dans le bloc du Journal de chaque guilde (ligne K), avec ou sans raid à venir ; le FRG ne change pas", async () => {
    const withRaid = await guild("Les Veilleurs Avec Carte", true);
    const noRaid = await guild("Les Veilleurs Sans Carte", false);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const before = { a: await exportOf(withRaid), b: await exportOf(noRaid) };
      expect(kLines(before.a.journal)).toEqual([]);
      expect(kLines(before.b.journal)).toEqual([]);
      const a = await admin();
      await a.c.put(url(ONY), place);
      const after = { a: await exportOf(withRaid), b: await exportOf(noRaid) };
      expect(kLines(after.a.journal)).toEqual(["K;ony:onyxia;1;420;310;300;200;400;250"]);
      expect(kLines(after.b.journal)).toEqual(["K;ony:onyxia;1;420;310;300;200;400;250"]);
      expect(after.b.journal).toMatch(/^FRJ;1;/);
      expect(after.a.text).toBe(before.a.text);
      expect(after.b.text).toBe(before.b.text);
      // Sans cadre : quatre champs vides
      await a.c.put(url(ONY), { sheet: 1, x: 1, y: 2, frame: null });
      expect(kLines((await exportOf(noRaid)).journal)).toEqual(["K;ony:onyxia;1;1;2;;;;"]);
    } finally { vi.useRealTimers(); }
  });

  it("ordre : raids du Journal puis boss du catalogue, quel que soit l'ordre de la pose", async () => {
    const s = await guild("Les Veilleurs Ordre", false);
    const a = await admin();
    const { journalBosses } = await import("@forever/game-data");
    const bd = journalBosses("bd"), hy = journalBosses("hyjal");
    for (const k of [ONY, hy[1]!.key, bd[1]!.key, hy[0]!.key, bd[0]!.key]) await a.c.put(url(k), { sheet: 1, x: 10, y: 10, frame: null });
    const keys = kLines((await exportOf(s)).journal).map(l => l.split(";")[1]);
    expect(keys).toEqual([bd[0]!.key, bd[1]!.key, hy[0]!.key, hy[1]!.key, ONY]);
  });
});

describe("Cartes des raids : tuiles", () => {
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  beforeEach(() => {
    rmSync(TILES, { recursive: true, force: true });
    mkdirSync(TILES, { recursive: true });
  });

  it("GET /journal/maps compte les tuiles présentes de chaque feuille", async () => {
    const a = await admin();
    JOURNAL_SHEETS.ony = [sheet("Haut", [101, 102, 103]), sheet("Bas", [201, 202])];
    for (const f of [101, 103, 201, 999]) writeFileSync(path.join(TILES, `${f}.png`), png);
    writeFileSync(path.join(TILES, "102.png.part"), png);
    const ony = (await a.c.get("/api/journal/maps")).json().raids.find((r: { key: string }) => r.key === "ony");
    expect(ony.sheets.map((s: { name: string; present: number; tiles: unknown[] }) => [s.name, s.present, s.tiles.length])).toEqual([["Haut", 2, 3], ["Bas", 1, 2]]);
    // Les tuiles partent telles quelles, rotation comprise (la page les tourne d'après `rot`)
    expect(ony.sheets[0].tiles[1]).toEqual({ file: 102, x: 256, y: 0, w: 256, h: 256, rot: 90 });
  });

  it("sans dossier de tuiles, tout est absent et rien ne casse", async () => {
    const a = await admin();
    JOURNAL_SHEETS.ony = [sheet("Haut", [101])];
    rmSync(TILES, { recursive: true, force: true });
    const ony = (await a.c.get("/api/journal/maps")).json().raids.find((r: { key: string }) => r.key === "ony");
    expect(ony.sheets[0].present).toBe(0);
  });

  it("GET /journal/tiles/:file.png sert la tuile avec un cache long ; absente → 404", async () => {
    const a = await admin();
    JOURNAL_SHEETS.ony = [sheet("Haut", [101, 102])];
    writeFileSync(path.join(TILES, "101.png"), png);
    const ok = await a.c.get("/api/journal/tiles/101.png");
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toBe("image/png");
    expect(ok.headers["cache-control"]).toMatch(/max-age=31536000/);
    expect(Buffer.compare(ok.rawPayload, png)).toBe(0);
    expect((await a.c.get("/api/journal/tiles/102.png")).statusCode).toBe(404); // dans la feuille, pas téléchargée
    expect((await env.app.inject({ method: "GET", url: "/api/journal/tiles/101.png" })).statusCode).toBe(401);
  });

  it("refuse un numéro hors de JOURNAL_SHEETS et un nom qui n'est pas un nombre", async () => {
    const a = await admin();
    JOURNAL_SHEETS.ony = [sheet("Haut", [101])];
    writeFileSync(path.join(TILES, "999.png"), png); // présent sur le disque mais pas dans une feuille
    writeFileSync(path.join(TILES, "secret.png"), png);
    for (const f of ["999", "secret", "..%2F101", "101x", "-101", "1e2", "0101a"]) {
      expect([f, (await a.c.get(`/api/journal/tiles/${f}.png`)).statusCode]).toEqual([f, 404]);
    }
    // Sans aucune feuille relevée (comme bd et hyjal aujourd'hui), aucune tuile n'est servie
    JOURNAL_SHEETS.ony = [];
    expect((await a.c.get("/api/journal/tiles/101.png")).statusCode).toBe(404);
  });

  it("la vraie feuille d'Onyxia : ses 11 numéros sont servis quand ils sont là, comptés présents", async () => {
    const a = await admin();
    const files = JOURNAL_SHEETS.ony!.flatMap(s => s.tiles.map(t => t.file));
    expect(files).toHaveLength(11);
    for (const f of files.slice(0, 4)) writeFileSync(path.join(TILES, `${f}.png`), png);
    const ony = (await a.c.get("/api/journal/maps")).json().raids.find((r: { key: string }) => r.key === "ony");
    expect(ony.sheets[0].present).toBe(4);
    expect((await a.c.get(`/api/journal/tiles/${files[0]}.png`)).statusCode).toBe(200);
    expect((await a.c.get(`/api/journal/tiles/${files[10]}.png`)).statusCode).toBe(404); // dans la feuille, pas téléchargée
  });
});
