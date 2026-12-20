import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import pg from "pg";

/**
 * Journal de raid, page d'administration « Cartes des raids » (maquette 6, admins du site seulement) : l'admin pose
 * Onyxia sur la carte d'un clic, la déplace au clavier, trace le cadre de sa salle (à la souris, puis aux quatre champs),
 * enregistre, recharge, puis la retire. Noms inventés.
 *
 * `JOURNAL_SHEETS` porte la vraie feuille d'Onyxia (11 tuiles, 771 × 636) ; bd et hyjal sont vides. La plupart des tests
 * remplacent la feuille d'Onyxia par une feuille d'essai (deux tuiles de 256 × 256, feuille de 512 × 256) dans la réponse
 * réelle de GET /api/journal/maps avec page.route, et servent deux tuiles générées ; la tuile 2 est « absente du serveur »
 * (404). Les PUT vont au vrai serveur (la feuille 1 d'Onyxia existe), et la place enregistrée est relue dans la base. Le
 * test « vraie feuille d'Onyxia » garde la réponse réelle et sert des PNG générés aux tailles d'origine des tuiles (aucun
 * fichier du jeu, aucun réseau). Capture : SHOTS=/dossier npx playwright test journal-cartes
 */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
    page.on("console", m => {
      if (m.type() !== "error") return;
      if ((m.location().url ?? "").includes("/icons/")) return;
      if ((m.location().url ?? "").includes("/api/journal/tiles/")) return; // la tuile absente répond 404, voulu
      if ((m.location().url ?? "").includes("/api/admin/journal/places/") && m.text().includes("400")) return; // refus simulé
      problems.push(`Console : ${m.text().slice(0, 200)}`);
    });
    await use(page);
    expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  },
});

const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const ONY = "ony:onyxia";

/** PNG de w × h pixels dont chaque pixel vient de `color(x, y)` : fait à la main (en-tête, un bloc de données, fin). */
function pngOf(w: number, h: number, color: (x: number, y: number) => [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows: number[] = [];
  for (let y = 0; y < h; y++) { rows.push(0); for (let x = 0; x < w; x++) rows.push(...color(x, y)); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.from(rows))), chunk("IEND", Buffer.alloc(0))]);
}
/** PNG uni de 8 × 8. */
const png = (r: number, g: number, b: number) => pngOf(8, 8, () => [r, g, b]);

/** Feuille d'essai d'Onyxia : 512 × 256, deux tuiles côte à côte (fichiers 9001 et 9002). */
const SHEET = { name: "Onyxia's Lair", w: 512, h: 256, tiles: [{ file: 9001, x: 0, y: 0, w: 256, h: 256, rot: 0 }, { file: 9002, x: 256, y: 0, w: 256, h: 256, rot: 0 }] };

/** Ajoute la feuille d'essai à la réponse réelle ; `tiles` : combien de tuiles sont sur le « serveur » (0, 1 ou 2). */
async function withSheet(page: Page, tiles: 1 | 2, sheet: object = SHEET, quad = false) {
  await page.route("**/api/journal/maps", async route => {
    const res = await route.fetch();
    const json = await res.json() as { raids: { key: string; sheets: unknown[] }[] };
    json.raids.find(r => r.key === "ony")!.sheets = [{ ...sheet, present: tiles }];
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/journal/tiles/*.png", route => {
    const file = route.request().url().match(/(\d+)\.png/)![1];
    if (quad) return route.fulfill({ contentType: "image/png", body: QUAD });
    if (file === "9001") return route.fulfill({ contentType: "image/png", body: png(120, 70, 30) });
    if (file === "9002" && tiles === 2) return route.fulfill({ contentType: "image/png", body: png(60, 40, 90) });
    return route.fulfill({ status: 404, body: "" });
  });
}

async function admin(context: BrowserContext, siteAdmin = true) {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const me = (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name, site_admin) VALUES ($1, now(), 'x', 'Thalion', $2) RETURNING id",
    [`thalion-cartes-${stamp}@example.test`, siteAdmin])).rows[0].id as string;
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [me, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  await context.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  await db.query("DELETE FROM journal_places");
  return db;
}
/**
 * Les places du Journal valent pour tout le site (chaque guilde les reçoit dans son export) : chaque test part d'une table vide
 * (admin) et la laisse vide en finissant, réussi ou non, pour ne rien laisser aux fichiers suivants (même base pour tout le lancement).
 */
test.afterEach(async () => {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  try { await db.query("DELETE FROM journal_places"); } finally { await db.end(); }
});
type Place = { sheet: number; x: number; y: number; frame: { x: number; y: number; w: number; h: number } | null };
const place = async (db: pg.Client): Promise<Place | null> => (await db.query("SELECT sheet, x, y, frame FROM journal_places WHERE boss = $1", [ONY])).rows[0] ?? null;
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.locator(".jm").screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

test("Onyxia posée d'un clic, déplacée au clavier, cadre tracé, enregistrée, relue, retirée", async ({ page, context }) => {
  test.setTimeout(90_000);
  const db = await admin(context);
  await withSheet(page, 1);
  if (process.env.SHOTS) await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1360, height: 1100 });
  await page.goto("/admin/signalements");
  const map = page.locator(".jm-map");
  const save = page.getByRole("button", { name: "Enregistrer", exact: true });

  await test.step("la page, le raid et la feuille ; une tuile sur deux est sur le serveur, l'autre montre un fond neutre", async () => {
    await expect(page.getByRole("heading", { name: "Cartes des raids" })).toBeVisible();
    await page.getByRole("button", { name: "Onyxia's Lair" }).click();
    await expect(page.getByRole("button", { name: "Feuille 1", exact: true })).toBeVisible();
    await expect(map).toBeVisible();
    await expect(page.getByText("Tuiles de la feuille : 1 sur 2 présentes sur le serveur.")).toBeVisible();
    await expect(page.locator(".jm-tile.missing")).toHaveCount(1);
    await expect(page.getByText("Boss · 0 posé sur 1")).toBeVisible();
    await expect(page.getByText("Clique sur la carte pour poser Onyxia. Molette : zoom.")).toBeVisible();
    await expect(save).toBeDisabled();
    // La carte garde le rapport de la feuille (512 × 256)
    const box = (await map.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(2, 1);
  });

  await test.step("un clic sur la carte pose Onyxia (millièmes de la feuille) ; rien n'est enregistré avant « Enregistrer »", async () => {
    const box = (await map.boundingBox())!;
    await map.click({ position: { x: box.width * 0.25, y: box.height * 0.5 } });
    await expect(page.getByRole("button", { name: "Onyxia (boss 1)" })).toBeVisible();
    await expect(page.getByText("Changements non enregistrés")).toBeVisible();
    await expect(page.getByText("Boss · 1 posé sur 1")).toBeVisible();
    expect(await place(db)).toBeNull();
    await save.click();
    await expect(page.getByText("Enregistré · part dans la synchro de chaque guilde")).toBeVisible();
    const p = (await place(db))!;
    expect(p.sheet).toBe(1);
    expect(Math.abs(p.x - 250)).toBeLessThanOrEqual(6);
    expect(Math.abs(p.y - 500)).toBeLessThanOrEqual(6);
    expect(p.frame).toBeNull();
  });

  await test.step("les flèches déplacent le point (Maj : plus grand), puis un point glissé", async () => {
    const dot = page.getByRole("button", { name: "Onyxia (boss 1)" });
    const before = (await place(db))!;
    await dot.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.getByText("Changements non enregistrés")).toBeVisible();
    await save.click();
    await expect(page.getByText("Enregistré ·")).toBeVisible();
    const moved = (await place(db))!;
    expect(moved.x - before.x).toBeGreaterThan(0);
    expect(moved.y - before.y).toBeGreaterThan(moved.x - before.x);
    // Glisser le point vers le haut de la carte
    const d = (await dot.boundingBox())!, m = (await map.boundingBox())!;
    await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
    await page.mouse.down();
    await page.mouse.move(m.x + m.width * 0.6, m.y + m.height * 0.2, { steps: 6 });
    await page.mouse.up();
    await save.click();
    await expect(page.getByText("Enregistré ·")).toBeVisible();
    const dragged = (await place(db))!;
    expect(Math.abs(dragged.x - 600)).toBeLessThanOrEqual(8);
    expect(Math.abs(dragged.y - 200)).toBeLessThanOrEqual(8);
  });

  await test.step("« Tracer le cadre » : glisser trace le cadre, les quatre champs le règlent", async () => {
    await page.getByRole("button", { name: "Tracer le cadre" }).click();
    await expect(page.getByText(/Glisse sur la carte pour tracer le cadre/)).toBeVisible();
    const m = (await map.boundingBox())!;
    await page.mouse.move(m.x + m.width * 0.1, m.y + m.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(m.x + m.width * 0.5, m.y + m.height * 0.9, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator(".jm-frame")).toBeVisible();
    await expect(page.getByLabel("Largeur")).not.toHaveValue("0");
    // Les champs sont l'autre voie, sans glisser
    await page.getByLabel("Largeur").fill("300");
    await page.getByLabel("Hauteur").fill("400");
    await page.getByLabel("x", { exact: true }).fill("100");
    await page.getByLabel("y", { exact: true }).fill("200");
    await shot(page, "s2-cartes-un-boss");
    await save.click();
    await expect(page.getByText("Enregistré ·")).toBeVisible();
    expect((await place(db))!.frame).toEqual({ x: 100, y: 200, w: 300, h: 400 });
    await expect(page.getByText("Feuille 1 · cadre tracé")).toBeVisible();
    // Un cadre qui sortirait de la carte est ramené dedans
    await page.getByLabel("x", { exact: true }).fill("900");
    await expect(page.getByLabel("x", { exact: true })).toHaveValue("700");
    await page.getByRole("button", { name: "Retirer le cadre" }).click();
    await save.click();
    await expect(page.getByText("Enregistré ·")).toBeVisible();
    expect((await place(db))!.frame).toBeNull();
    await expect(page.getByText("Feuille 1 · sans cadre")).toBeVisible();
  });

  await test.step("la molette zoome, « Réinitialiser le zoom » revient", async () => {
    await expect(page.getByRole("button", { name: "Réinitialiser le zoom" })).toHaveCount(0);
    const m = (await map.boundingBox())!;
    await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
    await page.mouse.wheel(0, -400);
    await expect(page.getByRole("button", { name: "Réinitialiser le zoom" })).toBeVisible();
    await page.getByRole("button", { name: "Réinitialiser le zoom" }).click();
    await expect(page.getByRole("button", { name: "Réinitialiser le zoom" })).toHaveCount(0);
  });

  await test.step("rechargement : la place revient telle quelle ; « Retirer » demande confirmation puis la supprime", async () => {
    await page.reload();
    await page.getByRole("button", { name: "Onyxia's Lair" }).click();
    await expect(page.getByRole("button", { name: "Onyxia (boss 1)" })).toBeVisible();
    await expect(page.getByText("Posé", { exact: true })).toBeVisible();
    page.once("dialog", d => void d.dismiss());
    await page.getByRole("button", { name: "Retirer", exact: true }).click();
    expect(await place(db)).not.toBeNull();
    page.once("dialog", d => void d.accept());
    await page.getByRole("button", { name: "Retirer", exact: true }).click();
    await expect(page.getByText("À poser", { exact: true })).toBeVisible();
    await expect.poll(() => place(db)).toBeNull();
    await expect(page.getByRole("button", { name: "Onyxia (boss 1)" })).toHaveCount(0);
  });
  await db.end();
});

test("un enregistrement refusé garde le brouillon et montre le message du serveur ; quitter prévient", async ({ page, context }) => {
  const db = await admin(context);
  await withSheet(page, 2);
  await page.route("**/api/admin/journal/places/*", route => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Le cadre doit avoir une taille et tenir dans la carte." }) }));
  await page.goto("/admin/signalements");
  await page.getByRole("button", { name: "Onyxia's Lair" }).click();
  await expect(page.locator(".jm-tile.missing")).toHaveCount(0);
  await expect(page.getByText("Tuiles de la feuille : 2 sur 2 présentes sur le serveur.")).toBeVisible();
  await page.locator(".jm-map").click({ position: { x: 100, y: 60 } });
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Le cadre doit avoir une taille et tenir dans la carte.");
  await expect(page.getByText("Changements non enregistrés")).toBeVisible();
  await expect(page.getByRole("button", { name: "Onyxia (boss 1)" })).toBeVisible();
  // Quitter avec un brouillon : le navigateur demande confirmation
  const unload = await page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  expect(unload).toBe(true);
  await page.getByRole("button", { name: "Annuler les changements" }).click();
  await expect(page.getByRole("button", { name: "Onyxia (boss 1)" })).toHaveCount(0);
  await db.end();
});

test("raid sans feuille : carte pas encore relevée ; feuille sans tuile : message pour le serveur ; un joueur non admin ne voit pas la section", async ({ page, context }) => {
  const db = await admin(context);
  if (process.env.SHOTS) { await page.emulateMedia({ colorScheme: "dark" }); }
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/admin/signalements");
  // La page s'ouvre sur le premier raid qui a une feuille (Onyxia), pas sur Barrow Deeps (premier de la liste, sans feuille)
  await expect(page.getByRole("button", { name: "Onyxia's Lair" })).toHaveAttribute("aria-pressed", "true");
  // Onyxia : une feuille, mais aucune tuile sur le serveur des tests (réponse réelle) : la commande à lancer sur le serveur
  await expect(page.getByText("Pas de carte pour ce raid.")).toBeVisible();
  await expect(page.locator("code", { hasText: "bash scripts/fetch-journal-tiles.sh" })).toBeVisible();
  // Barrow Deeps : sa carte n'est pas encore relevée (JOURNAL_SHEETS.bd vide) : le script n'y peut rien, il n'est pas nommé
  await page.getByRole("button", { name: "Barrow Deeps" }).click();
  await expect(page.getByText("La carte de ce raid n'a pas encore été relevée.")).toBeVisible();
  await expect(page.getByText("Pas de carte pour ce raid.")).toHaveCount(0);
  await expect(page.locator("code", { hasText: "bash scripts/fetch-journal-tiles.sh" })).toHaveCount(0);
  await expect(page.locator(".jm-map")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retirer", exact: true })).toHaveCount(0);
  await shot(page, "s2-cartes-vide");
  await db.end();

  const other = await context.browser()!.newContext();
  const page2 = await other.newPage();
  const db2 = await admin(other, false);
  await page2.goto("http://localhost:4173/admin/signalements");
  await expect(page2.getByText("Réservé aux admins du site")).toBeVisible();
  await expect(page2.getByRole("heading", { name: "Cartes des raids" })).toHaveCount(0);
  await db2.end();
  await other.close();
});

/**
 * Faux serveur des cartes pour un raid à plusieurs boss et deux feuilles (le vrai serveur n'accepte la feuille 2 que si
 * JOURNAL_SHEETS la connaît) : GET /journal/maps et PUT /admin/journal/places/:boss en mémoire ; les boss viennent de la
 * vraie réponse. `gate` : si posé, chaque PUT attend qu'on le libère (pour modifier pendant un enregistrement).
 */
async function fakeServer(page: Page) {
  const places = new Map<string, Place & { boss: string }>();
  const puts: { boss: string; body: Place | null }[] = [];
  const sheet = (name: string, tiles: number[]) => ({ name, w: 512, h: 256, present: tiles.length, tiles: tiles.map((file, i) => ({ file, x: i * 256, y: 0, w: 256, h: 256, rot: 0 })) });
  const gate: { wait: Promise<void> | null } = { wait: null };
  await page.route("**/api/journal/maps", async route => {
    const res = await route.fetch();
    const json = await res.json() as { raids: { key: string; sheets: unknown[]; bosses: { key: string; place: unknown }[] }[] };
    const raid = json.raids.find(r => r.key === "hyjal")!;
    raid.sheets = [sheet("Hyjal 1", [9001, 9002]), sheet("Hyjal 2", [9003, 9004])];
    for (const b of raid.bosses) b.place = places.get(b.key) ?? null;
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/journal/tiles/*.png", route => route.fulfill({ contentType: "image/png", body: png(40 + Number(route.request().url().match(/(\d)\.png/)![1]) * 30, 70, 90) }));
  await page.route("**/api/admin/journal/places/*", async route => {
    const boss = decodeURIComponent(route.request().url().split("/").pop()!);
    const body = route.request().postDataJSON() as Place | null;
    puts.push({ boss, body });
    if (gate.wait) await gate.wait;
    if (body) places.set(boss, { boss, ...body }); else places.delete(boss);
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ place: body && { boss, ...body } }) });
  });
  return { places, puts, gate };
}
const hyjal = async (page: Page) => {
  await page.goto("/admin/signalements");
  await page.getByRole("button", { name: "Hyjal Summit" }).click();
  await expect(page.locator(".jm-map")).toBeVisible();
};
const dotOf = (page: Page, n: number) => page.locator(".jm-dot", { hasText: new RegExp(`^${n}$`) });

test("deux feuilles : un boss posé sur la feuille 1 vient sur la feuille 2 sans son cadre ; le boss posé reste le boss choisi", async ({ page, context }) => {
  const db = await admin(context);
  const fake = await fakeServer(page);
  if (process.env.SHOTS) await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1360, height: 1500 });
  await hyjal(page);
  const map = page.locator(".jm-map");
  const row = (name: string) => page.locator(".jm-row", { hasText: name });

  await test.step("plusieurs boss : le boss posé reste choisi (pas de saut au suivant)", async () => {
    await expect(row("Bandalar")).toHaveClass(/sel/);
    await map.click({ position: { x: 100, y: 60 } });
    await expect(row("Bandalar")).toHaveClass(/sel/);
    await expect(row("Bandalar")).toContainText("Feuille 1 · sans cadre");
    // le geste naturel suivant, tracer son cadre, vaut pour lui
    await page.getByRole("button", { name: "Tracer le cadre" }).click();
    await expect(page.getByText(/tracer le cadre de la salle de Bandalar/)).toBeVisible();
    const m = (await map.boundingBox())!;
    await page.mouse.move(m.x + m.width * 0.35, m.y + m.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(m.x + m.width * 0.7, m.y + m.height * 0.85, { steps: 6 });
    await page.mouse.up();
    await expect(row("Bandalar")).toContainText("Feuille 1 · cadre tracé");
    await expect(row("Ancient of Decay")).toContainText("À poser");
    // Capture de relecture : un second boss posé, le premier de nouveau choisi (cadre visible)
    await page.getByRole("button", { name: "Poser le boss" }).click();
    await row("Ancient of Decay").getByRole("button", { name: /Ancient of Decay/ }).click();
    await map.click({ position: { x: 380, y: 90 } });
    await row("Bandalar").getByRole("button", { name: /Bandalar/ }).click();
    await shot(page, "s2-cartes");
  });

  await test.step("feuille 2 : un clic place le boss ici et lui retire son cadre, la liste le dit avant d'enregistrer", async () => {
    await page.getByRole("button", { name: "Poser le boss" }).click();
    await page.getByRole("button", { name: "Feuille 2", exact: true }).click();
    await expect(page.locator(".jm-dot")).toHaveCount(0);
    await map.click({ position: { x: 300, y: 100 } });
    await expect(dotOf(page, 1)).toBeVisible();
    await expect(row("Bandalar")).toContainText("Feuille 2 · sans cadre");
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Enregistré ·")).toBeVisible();
    expect(fake.puts.findLast(x => x.boss === "hyjal:bandalar")!.body).toMatchObject({ sheet: 2, frame: null });
    await page.getByRole("button", { name: "Feuille 1", exact: true }).click();
    await expect(dotOf(page, 1)).toHaveCount(0);
    await expect(dotOf(page, 2)).toBeVisible();
    await page.getByRole("button", { name: "Feuille 2", exact: true }).click();
    await expect(dotOf(page, 1)).toBeVisible();
  });

  await test.step("choisir un boss d'une autre feuille ramène sa feuille ; flèches et champs valent pour la feuille affichée", async () => {
    await row("Ancient of Decay").getByRole("button", { name: /Ancient of Decay/ }).click();
    await map.click({ position: { x: 200, y: 50 } });
    await page.getByRole("button", { name: "Feuille 1", exact: true }).click();
    await row("Bandalar").getByRole("button", { name: /Bandalar/ }).click();
    // Bandalar est sur la feuille 2 : la feuille 2 revient
    await expect(page.getByRole("button", { name: "Feuille 2", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Feuille 1", exact: true }).click();
    await page.getByLabel("Boss x").fill("700");
    await expect(row("Bandalar")).toContainText("Feuille 1 · sans cadre");
    await expect(dotOf(page, 1)).toBeVisible();
  });

  await test.step("le cadre se trace sur la feuille du boss : ailleurs, « Pose d'abord… » et les commandes du cadre sont éteintes", async () => {
    // Ancient of Decay est sur la feuille 1 : on regarde la feuille 2
    await row("Ancient of Decay").getByRole("button", { name: /Ancient of Decay/ }).click();
    await expect(row("Ancient of Decay")).toContainText("Feuille 1 · sans cadre");
    await page.getByRole("button", { name: "Feuille 2", exact: true }).click();
    await page.getByRole("button", { name: "Tracer le cadre" }).click();
    await expect(page.getByText("Pose d'abord Ancient of Decay sur cette feuille")).toBeVisible();
    await expect(page.getByRole("button", { name: "Ajouter un cadre" })).toBeDisabled();
    const m = (await map.boundingBox())!;
    await page.mouse.move(m.x + m.width * 0.1, m.y + m.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(m.x + m.width * 0.4, m.y + m.height * 0.9, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator(".jm-frame")).toHaveCount(0);
    await expect(row("Ancient of Decay")).toContainText("Feuille 1 · sans cadre");
    // Le poser ici (sans cadre), puis son cadre devient possible
    await page.getByRole("button", { name: "Poser au centre" }).click();
    await expect(row("Ancient of Decay")).toContainText("Feuille 2 · sans cadre");
    await page.getByRole("button", { name: "Ajouter un cadre" }).click();
    await expect(row("Ancient of Decay")).toContainText("Feuille 2 · cadre tracé");
  });
  await db.end();
});

test("au clavier seul : poser au centre, déplacer aux flèches, régler par les champs, choisir un boss depuis son point", async ({ page, context }) => {
  const db = await admin(context);
  const fake = await fakeServer(page);
  await hyjal(page);
  await test.step("« Poser au centre » donne un point au boss choisi", async () => {
    await page.getByRole("button", { name: "Poser au centre" }).focus();
    await page.keyboard.press("Enter");
    const dot = page.getByRole("button", { name: "Bandalar (boss 1)" });
    await expect(dot).toBeVisible();
    await expect(page.getByLabel("Boss x")).toHaveValue("500");
    // Le bouton a disparu : le focus est passé au point, les flèches marchent tout de suite
    await expect(dot).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowUp");
    await expect(page.getByLabel("Boss x")).toHaveValue("505");
    await expect(page.getByLabel("Boss y")).toHaveValue("450");
    await page.getByLabel("Boss y").fill("120");
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Enregistré ·")).toBeVisible();
    expect(fake.puts.at(-1)!.body).toEqual({ sheet: 1, x: 505, y: 120, frame: null });
  });
  await test.step("Entrée sur un point le choisit", async () => {
    await page.getByRole("button", { name: "Ancient of Decay" }).click();
    await expect(page.locator(".jm-row.sel")).toContainText("Ancient of Decay");
    await page.getByRole("button", { name: "Bandalar (boss 1)" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".jm-row.sel")).toContainText("Bandalar");
  });
  await db.end();
});

test("modifier pendant un enregistrement n'est pas perdu ; pas de second enregistrement ni de retrait en vol", async ({ page, context }) => {
  const db = await admin(context);
  const fake = await fakeServer(page);
  let release!: () => void;
  fake.gate.wait = new Promise<void>(r => { release = r; });
  await hyjal(page);
  const map = page.locator(".jm-map");
  const save = page.getByRole("button", { name: "Enregistrer", exact: true });
  await map.click({ position: { x: 100, y: 60 } });
  await save.click();
  await expect(save).toBeDisabled();
  await expect(page.getByRole("button", { name: "Retirer", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Annuler les changements" })).toBeDisabled();
  // pendant l'envoi, le point est déplacé
  await map.click({ position: { x: 400, y: 120 } });
  release();
  fake.gate.wait = null;
  await expect(page.getByText("Changements non enregistrés")).toBeVisible();
  await expect(save).toBeEnabled();
  const sent = fake.puts.at(-1)!.body!;
  await save.click();
  await expect(page.getByText("Enregistré ·")).toBeVisible();
  const last = fake.puts.at(-1)!.body!;
  expect(last.x).toBeGreaterThan(sent.x + 100);
  expect(fake.places.get("hyjal:bandalar")!.x).toBe(last.x);
  expect(fake.puts).toHaveLength(2);
  await db.end();
});

test("zoomé, en mode « Tracer le cadre » avec un boss posé, « Déplacer la vue » fait glisser la vue sans bouger le boss ni tracer ; il se coupe avec le zoom", async ({ page, context }) => {
  const db = await admin(context);
  await fakeServer(page);
  await page.setViewportSize({ width: 1360, height: 1500 });
  await hyjal(page);
  const map = page.locator(".jm-map");
  await page.getByRole("button", { name: "Poser au centre" }).click();
  await page.getByRole("button", { name: "Tracer le cadre" }).click();
  await expect(page.getByText(/tracer le cadre de la salle de Bandalar/)).toBeVisible();
  await map.scrollIntoViewIfNeeded();
  const m = (await map.boundingBox())!;
  await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
  await page.mouse.wheel(0, -600);
  const pan = page.getByRole("button", { name: "Déplacer la vue" });
  await expect(pan).toBeVisible();
  const transform = () => page.locator(".jm-inner").evaluate(el => (el as HTMLElement).style.transform);
  const before = await transform();
  await pan.click();
  await expect(pan).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(m.x + 120, m.y + 60);
  await page.mouse.down();
  await page.mouse.move(m.x + 60, m.y + 30, { steps: 6 });
  await page.mouse.up();
  expect(await transform()).not.toBe(before);
  await expect(page.locator(".jm-frame")).toHaveCount(0);
  await expect(page.getByLabel("Boss x")).toHaveValue("500");
  await expect(page.getByLabel("Boss y")).toHaveValue("500");
  await page.getByRole("button", { name: "Réinitialiser le zoom" }).click();
  await page.mouse.wheel(0, -600);
  await expect(page.getByRole("button", { name: "Déplacer la vue" })).toHaveAttribute("aria-pressed", "false");
  await db.end();
});

/** Image d'essai de 64 × 32 : quatre quadrants de couleurs différentes (haut-gauche rouge, haut-droit vert, bas-gauche bleu, bas-droit jaune). */
const RED = [255, 0, 0], GREEN = [0, 200, 0], BLUE = [0, 0, 255], YELLOW = [255, 255, 0];
const QUAD = pngOf(64, 32, (x, y) => (y < 16 ? (x < 32 ? RED : GREEN) : x < 32 ? BLUE : YELLOW) as [number, number, number]);

test("tuiles tournées : une tuile rot 90 est dessinée tournée d'un quart de tour dans son rectangle (couleurs relevées sur la capture)", async ({ page, context }) => {
  const db = await admin(context);
  // Feuille de 96 × 64 : à gauche la tuile tournée (image 64 × 32 → rectangle 32 de large sur 64 de haut), à droite la même image sans rotation (64 × 32)
  const sheet = { name: "Essai", w: 96, h: 64, tiles: [{ file: 9101, x: 0, y: 0, w: 32, h: 64, rot: 90 }, { file: 9102, x: 32, y: 0, w: 64, h: 32, rot: 0 }] };
  await withSheet(page, 2, sheet, true);
  await page.setViewportSize({ width: 1360, height: 1100 });
  await page.goto("/admin/signalements");
  await page.getByRole("button", { name: "Onyxia's Lair" }).click();
  const inner = page.locator(".jm-inner");
  await expect(inner).toBeVisible();
  await expect(page.locator(".jm-tile")).toHaveCount(2);
  await expect.poll(() => page.locator(".jm-tile").evaluateAll(els => els.every(e => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0))).toBe(true);
  const shot = await inner.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/s2-cartes-tourne.png` : undefined });
  const box = (await inner.boundingBox())!;
  // Relire des pixels de la capture : dans une page vierge (sans CSP) via un canvas
  const reader = await context.newPage();
  await reader.goto("about:blank");
  const sample = async (points: [number, number][]) => reader.evaluate(async ({ b64, pts }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    // la capture est en pixels de l'appareil : les points sont donnés en fraction de l'image
    return pts.map(([fx, fy]) => Array.from(g.getImageData(Math.round(fx * (img.width - 1)), Math.round(fy * (img.height - 1)), 1, 1).data.slice(0, 3)));
  }, { b64: shot.toString("base64"), pts: points });
  // Point de la feuille (pixels, 96 × 64) → fraction de la capture
  const at = (x: number, y: number): [number, number] => [x / 96, y / 64];
  const near = (c: number[], want: number[]) => expect(c.every((v, i) => Math.abs(v - want[i]!) <= 12), `couleur ${c} attendue ${want}`).toBe(true);
  const [ul, ur, lr, ll, cUl, cUr, cLl, cLr, edgeIn, belowControl] = await sample([
    at(8, 16), at(24, 16), at(24, 48), at(8, 48),            // tuile tournée : centres des quatre quadrants du rectangle 32 × 64
    at(48, 8), at(80, 8), at(48, 24), at(80, 24),            // contrôle rot 0 : centres des quatre quadrants du rectangle 64 × 32
    at(31, 62),                                              // dernier pixel du rectangle tourné, tout en bas : encore de l'image
    at(60, 48),                                              // sous le contrôle (32 de haut) : fond de la carte, pas d'image
  ]);
  // Règle des coins : haut-gauche ← bas-gauche de l'image (bleu), haut-droit ← haut-gauche (rouge), bas-droit ← haut-droit (vert), bas-gauche ← bas-droit (jaune)
  near(ul, BLUE); near(ur, RED); near(lr, GREEN); near(ll, YELLOW);
  near(cUl, RED); near(cUr, GREEN); near(cLl, BLUE); near(cLr, YELLOW);
  expect(edgeIn.some(v => v > 100), "le rectangle tourné couvre bien toute la hauteur de la feuille").toBe(true);
  near(belowControl, [5, 7, 13]);
  // Position et taille à l'écran : le rectangle tourné occupe le tiers gauche (32 sur 96) de toute la hauteur
  expect(box.width / box.height).toBeCloseTo(96 / 64, 1);
  await reader.close();
  await db.end();
});

/**
 * La vraie feuille d'Onyxia (JOURNAL_SHEETS.ony, réponse réelle du serveur, seul `present` est forcé) : chaque tuile est servie par un PNG généré à sa
 * taille D'ORIGINE (rot 90 : `h` de large, `w` de haut), en quatre quadrants de couleurs propres à la tuile. La couleur
 * attendue en un point de la feuille est celle de la DERNIÈRE tuile qui le couvre (ordre de la feuille), lue dans son image par
 * la règle des coins ; on relève une grille de points sur la capture, loin des bords et des limites de quadrants.
 */
test("vraie feuille d'Onyxia : 11 tuiles à leur taille d'origine, tournées, à leur place, dans l'ordre (couleurs relevées)", async ({ page, context }) => {
  const db = await admin(context);
  type T = { file: number; x: number; y: number; w: number; h: number; rot: 0 | 90 };
  let sheet: { name: string; w: number; h: number; tiles: T[] } | null = null;
  await page.route("**/api/journal/maps", async route => {
    const res = await route.fetch();
    const json = await res.json() as { raids: { key: string; sheets: (NonNullable<typeof sheet> & { present: number })[] }[] };
    const sheets = json.raids.find(r => r.key === "ony")!.sheets;
    sheet = sheets[0] ?? null;
    // Le serveur des tests n'a pas de dossier de tuiles (present = 0, la page dirait « Pas de carte ») : on lui fait dire
    // que les 11 sont là ; la feuille elle-même reste celle du serveur
    if (sheet) sheets[0]!.present = sheet.tiles.length;
    await route.fulfill({ response: res, json });
  });
  const colorOf = (i: number, quad: number): [number, number, number] => [20 + i * 20, 40 + quad * 60, 128];
  const sizes: Record<string, [number, number]> = {};
  await page.route("**/api/journal/tiles/*.png", route => {
    const file = Number(route.request().url().match(/(\d+)\.png/)![1]);
    const i = sheet!.tiles.findIndex(t => t.file === file);
    const t = sheet!.tiles[i]!;
    const [w, h] = t.rot === 90 ? [t.h, t.w] : [t.w, t.h];
    sizes[file] = [w, h];
    // quadrants de l'image : 0 haut-gauche, 1 haut-droit, 2 bas-gauche, 3 bas-droit
    return route.fulfill({ contentType: "image/png", body: pngOf(w, h, (x, y) => colorOf(i, (y < h / 2 ? 0 : 2) + (x < w / 2 ? 0 : 1))) });
  });
  await page.setViewportSize({ width: 1360, height: 1300 });
  await page.goto("/admin/signalements");
  await page.getByRole("button", { name: "Onyxia's Lair" }).click();
  const inner = page.locator(".jm-inner");
  await expect(inner).toBeVisible();
  expect(sheet).not.toBeNull();
  const s = sheet!;
  expect([s.name, s.w, s.h, s.tiles.length]).toEqual(["Onyxia's Lair", 771, 636, 11]);
  await expect(page.locator(".jm-tile")).toHaveCount(11);
  await expect(page.locator(".jm-tile.missing")).toHaveCount(0);
  await expect.poll(() => page.locator(".jm-tile").evaluateAll(els => els.every(e => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0))).toBe(true);
  // Chaque image a bien sa taille d'origine (celle que le serveur rangera) : rot 90 → largeur = h, hauteur = w
  const natural = await page.locator(".jm-tile").evaluateAll(els => els.map(e => { const m = (e as HTMLImageElement).src.match(/(\d+)\.png/)!; return [Number(m[1]), (e as HTMLImageElement).naturalWidth, (e as HTMLImageElement).naturalHeight]; }));
  for (const [file, w, h] of natural) expect([file, w, h]).toEqual([file, ...sizes[file!]!]);
  const box = (await inner.boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(771 / 636, 2);
  const shot = await inner.screenshot();

  // Couleur attendue au point (X, Y) de la feuille, ou null trop près d'un bord de tuile ou d'une limite de quadrant
  const M = 3;
  const expected = (X: number, Y: number): [number, number, number] | "bg" | null => {
    let found: [number, number, number] | "bg" = "bg";
    for (const [i, t] of s.tiles.entries()) {
      const p = (X - t.x) / t.w, q = (Y - t.y) / t.h;
      if (Math.abs(X - t.x) < M || Math.abs(X - t.x - t.w) < M || Math.abs(Y - t.y) < M || Math.abs(Y - t.y - t.h) < M) {
        if (X > t.x - M && X < t.x + t.w + M && Y > t.y - M && Y < t.y + t.h + M) return null;
      }
      if (p < 0 || p > 1 || q < 0 || q > 1) continue;
      const [u, v] = t.rot === 90 ? [q, 1 - p] : [p, q]; // règle des coins : point (p, q) du rectangle ← point (u, v) de l'image
      if (Math.abs(u - 0.5) * (t.rot === 90 ? t.h : t.w) < M || Math.abs(v - 0.5) * (t.rot === 90 ? t.w : t.h) < M) return null;
      found = colorOf(i, (v < 0.5 ? 0 : 2) + (u < 0.5 ? 0 : 1));
    }
    return found;
  };
  const points: [number, number][] = [];
  for (let Y = 5; Y < 636; Y += 9) for (let X = 5; X < 771; X += 9) points.push([X, Y]);
  const reader = await context.newPage();
  await reader.goto("about:blank");
  const got = await reader.evaluate(async ({ b64, pts, w, h }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    return pts.map(([X, Y]) => { const i = (Math.floor(Y / h * img.height) * img.width + Math.floor(X / w * img.width)) * 4; return [d[i]!, d[i + 1]!, d[i + 2]!]; });
  }, { b64: shot.toString("base64"), pts: points, w: 771, h: 636 });
  let checked = 0, tiles = 0;
  const wrong: string[] = [];
  for (const [k, [X, Y]] of points.entries()) {
    const want = expected(X, Y);
    if (want === null || want === "bg") continue; // le fond de la carte n'est pas l'objet de ce test
    checked++;
    if (!got[k]!.every((v, j) => Math.abs(v - want[j]!) <= 8)) wrong.push(`(${X}, ${Y}) : ${got[k]} au lieu de ${want}`);
    else tiles++;
  }
  expect(wrong.slice(0, 10), `${wrong.length} points faux sur ${checked}`).toEqual([]);
  expect(tiles).toBeGreaterThan(3000);
  await reader.close();
  await db.end();
});

/**
 * Le fond d'un plan sur le site (éditeur de plan, onglet « Plan » de la préparation) : le même recadrage que l'addon. L'admin pose
 * Onyxia et trace sa salle sur la vraie feuille (771 × 636, tuiles générées aux tailles d'origine) ; l'éditeur de plan montre
 * les tuiles dans le carré, coupées à la fenêtre du cadre, et le boss à sa place. Nombres : vecteur partagé « large » de
 * apps/web/src/journalMap.test.ts et addon/tests/wow_sim.lua (carré de 250 : image 0 ; 90,6291 ; 250 × 68,7419, boss 62,5 ; 107,8146),
 * ramenés à la taille du carré affiché. Sans cadre : le carré uni, le boss au centre.
 */
test("éditeur de plan : Onyxia cadrée montre sa salle derrière le plan, le boss à sa place ; sans cadre, le carré uni", async ({ page, context }) => {
  test.setTimeout(90_000);
  const db = await admin(context);
  const me = (await db.query("SELECT user_id FROM sessions ORDER BY created_at DESC LIMIT 1")).rows[0].user_id as string;
  const stamp = Date.now();
  const group = (await db.query("INSERT INTO groups (name) VALUES ($1) RETURNING id", [`Les Veilleurs des Cartes ${stamp}`])).rows[0].id as string;
  await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'officer')", [group, me]);
  const prep = JSON.stringify({ instance: "ony", consumables: [], bosses: [] });
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, created_by, prep, size, slots) VALUES ($1, 'Onyxia jeudi', now() + interval '1 day', $2, $3, 40, '[]') RETURNING id",
    [group, me, prep])).rows[0].id as string;
  type T = { file: number; w: number; h: number; rot: 0 | 90 };
  let tiles: T[] = [];
  await page.route("**/api/journal/maps", async route => {
    const res = await route.fetch();
    const json = await res.json() as { raids: { key: string; sheets: { tiles: T[]; present: number }[] }[] };
    const s = json.raids.find(r => r.key === "ony")!.sheets[0]!;
    tiles = s.tiles;
    s.present = s.tiles.length; // le serveur des tests n'a pas de tuiles : on lui fait dire qu'elles y sont toutes
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/journal/tiles/*.png", route => {
    const i = tiles.findIndex(x => x.file === Number(route.request().url().match(/(\d+)\.png/)![1]));
    const t = tiles[i]!;
    const [w, h] = t.rot === 90 ? [t.h, t.w] : [t.w, t.h];
    // une couleur par tuile, damier de 16 px : la capture montre les tuiles et leur coupe
    return route.fulfill({ contentType: "image/png", body: pngOf(w, h, (x, y) => ((x >> 4) + (y >> 4)) % 2 ? [40 + i * 20, 90, 150] : [200 - i * 10, 120, 40]) });
  });
  await page.setViewportSize({ width: 1360, height: 1100 });

  await test.step("l'admin pose Onyxia (250, 350) et trace sa salle (100, 300, 600 × 200)", async () => {
    await page.goto("/admin/signalements");
    await page.getByRole("button", { name: "Onyxia's Lair" }).click();
    await page.getByRole("button", { name: "Poser au centre" }).click();
    await page.getByLabel("Boss x").fill("250");
    await page.getByLabel("Boss y").fill("350");
    await page.getByRole("button", { name: "Tracer le cadre" }).click();
    await page.getByRole("button", { name: "Ajouter un cadre" }).click();
    await page.getByLabel("Largeur").fill("600");
    await page.getByLabel("Hauteur").fill("200");
    await page.getByLabel("x", { exact: true }).fill("100");
    await page.getByLabel("y", { exact: true }).fill("300");
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Enregistré · part dans la synchro de chaque guilde")).toBeVisible();
    expect(await place(db)).toEqual({ sheet: 1, x: 250, y: 350, frame: { x: 100, y: 300, w: 600, h: 200 } });
  });

  const bg = page.locator(".bp-bg");
  const boss = page.locator(".bp-boss");
  const openPlan = async () => {
    await page.goto(`/groups/${group}/raids/${raid}/preparation`);
    await page.getByRole("tab", { name: "Plan", exact: true }).click();
    await expect(page.locator(".bp-board")).toBeVisible();
  };
  const centre = async (l: typeof boss) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

  await test.step("l'éditeur de plan : les tuiles dans la fenêtre du cadre, le boss à sa place (vecteur « large »)", async () => {
    await openPlan();
    await expect(page.locator(".bp-bg .jm-tile").first()).toBeVisible();
    await expect.poll(() => page.locator(".bp-bg .jm-tile").evaluateAll(els => els.length > 0 && els.every(e => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0))).toBe(true);
    const sq = (await bg.boundingBox())!;
    const k = sq.width / 250;
    const crop = (await page.locator(".bp-crop").boundingBox())!;
    expect(Math.abs(crop.x - sq.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(crop.y - (sq.y + 90.6291 * k))).toBeLessThanOrEqual(1);
    expect(Math.abs(crop.width - 250 * k)).toBeLessThanOrEqual(1);
    expect(Math.abs(crop.height - 68.7419 * k)).toBeLessThanOrEqual(1);
    const c = await centre(boss);
    expect(Math.abs(c.x - (sq.x + 62.5 * k))).toBeLessThanOrEqual(1);
    expect(Math.abs(c.y - (sq.y + 107.8146 * k))).toBeLessThanOrEqual(1);
    if (process.env.SHOTS) await page.locator(".bp").screenshot({ path: `${process.env.SHOTS}/plan-editeur-onyxia.png` });
    // Les marqueurs restent en millièmes du carré : un clic au centre pose l'étoile au centre, sur l'image
    await page.getByRole("button", { name: "Marqueur Étoile" }).click();
    await page.locator(".bp-board").click({ position: { x: sq.width / 2, y: sq.height / 2 } });
    await expect(page.getByText("Positions · 1")).toBeVisible();
  });

  const plain = async () => {
    await openPlan();
    await expect(page.locator(".bp-board")).toBeVisible();
    await expect(page.locator(".bp-bg .jm-tile")).toHaveCount(0);
    await expect(page.locator(".bp-crop")).toHaveCount(0);
    const sq = (await bg.boundingBox())!;
    const c = await centre(boss);
    expect(Math.abs(c.x - (sq.x + sq.width / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs(c.y - (sq.y + sq.height / 2))).toBeLessThanOrEqual(1);
  };
  await test.step("cadre sur une partie de la feuille sans tuile (bas gauche) : le carré uni, le boss au centre, comme l'addon", async () => {
    await db.query("UPDATE journal_places SET frame = $2 WHERE boss = $1", [ONY, JSON.stringify({ x: 0, y: 420, w: 150, h: 580 })]);
    await plain();
  });
  await test.step("sans cadre : le carré uni, le boss au centre", async () => {
    await db.query("UPDATE journal_places SET frame = NULL WHERE boss = $1", [ONY]);
    await plain();
  });
  await db.end();
});
