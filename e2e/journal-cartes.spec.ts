import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import pg from "pg";

/**
 * Journal de raid, page d'administration « Cartes des raids » (maquette 6, admins du site seulement) : l'admin pose
 * Onyxia sur la carte d'un clic, la déplace au clavier, trace le cadre de sa salle (à la souris, puis aux quatre champs),
 * enregistre, recharge, puis la retire. Noms inventés.
 *
 * `JOURNAL_SHEETS` est vide tant que les feuilles ne sont pas relevées : le test ajoute une feuille d'essai (deux tuiles
 * de 256 × 256, feuille de 512 × 256) à la réponse réelle de GET /api/journal/maps avec page.route, et sert deux tuiles
 * générées ; la tuile 2 est « absente du serveur » (404). Les PUT vont au vrai serveur (feuille 1 acceptée tant que le raid
 * n'a pas de feuille), et la place enregistrée est relue dans la base. Capture : SHOTS=/dossier npx playwright test journal-cartes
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

/** PNG uni (couleur RGB) de 8 × 8, fait à la main : en-tête, un bloc de données, fin. */
function png(r: number, g: number, b: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 8 }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: 8 }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Feuille d'essai d'Onyxia : 512 × 256, deux tuiles côte à côte (fichiers 9001 et 9002). */
const SHEET = { name: "Onyxia's Lair", w: 512, h: 256, tiles: [{ file: 9001, x: 0, y: 0, w: 256, h: 256 }, { file: 9002, x: 256, y: 0, w: 256, h: 256 }] };

/** Ajoute la feuille d'essai à la réponse réelle ; `tiles` : combien de tuiles sont sur le « serveur » (0, 1 ou 2). */
async function withSheet(page: Page, tiles: 1 | 2) {
  await page.route("**/api/journal/maps", async route => {
    const res = await route.fetch();
    const json = await res.json() as { raids: { key: string; sheets: unknown[] }[] };
    json.raids.find(r => r.key === "ony")!.sheets = [{ ...SHEET, present: tiles }];
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/journal/tiles/*.png", route => {
    const file = route.request().url().match(/(\d+)\.png/)![1];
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

test("raid sans feuille : message pour le serveur, aucun boss à poser ; un joueur non admin ne voit pas la section", async ({ page, context }) => {
  const db = await admin(context);
  if (process.env.SHOTS) { await page.emulateMedia({ colorScheme: "dark" }); }
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/admin/signalements");
  await page.getByRole("button", { name: "Onyxia's Lair" }).click();
  await expect(page.getByText("Pas de carte pour ce raid.")).toBeVisible();
  await expect(page.locator("code", { hasText: "bash scripts/fetch-journal-tiles.sh" })).toBeVisible();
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
  const sheet = (name: string, tiles: number[]) => ({ name, w: 512, h: 256, present: tiles.length, tiles: tiles.map((file, i) => ({ file, x: i * 256, y: 0, w: 256, h: 256 })) });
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
