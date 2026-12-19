import { expect, test as base, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

/**
 * Journal de raid sur le site : onglet « Plan » de la fiche d'un boss (maquette 5). L'officier pose un marqueur d'un clic
 * et un autre en le glissant, nomme la position, lui donne un rôle et un joueur, enregistre ; après rechargement le plan
 * revient tel quel. Noms inventés.
 */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
    page.on("console", m => {
      if (m.type() !== "error") return;
      if ((m.location().url ?? "").includes("/icons/")) return; // icônes du jeu absentes en test
      problems.push(`Console : ${m.text().slice(0, 200)}`);
    });
    await use(page);
    expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  },
});

const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const PROFS = JSON.stringify({ prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 });
/** Capture pour la relecture : SHOTS=/chemin/capture.png npx playwright test journal */
const shot = async (page: Page) => {
  if (!process.env.SHOTS) return;
  await page.locator(".bp").screenshot({ path: process.env.SHOTS });
  await page.screenshot({ path: process.env.SHOTS.replace(/\.png$/, "-page.png"), fullPage: true });
};

test("fiche d'Onyxia : une position créée, un joueur ajouté, plan relu après rechargement", async ({ page, context }) => {
  test.setTimeout(90_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const me = (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', 'Thalion') RETURNING id",
    [`thalion-plan-${stamp}@example.test`])).rows[0].id as string;
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [me, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  await context.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  if (process.env.SHOTS) await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1360, height: 900 });

  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Veilleurs du Plan') RETURNING id")).rows[0].id as string;
  await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'officer')", [group, me]);
  const char = async (name: string, cls: string, spec: string) => {
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, 'Orc', $3, $4, '', 60, $5) RETURNING id",
      [me, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, false)", [group, id, me]);
    return id;
  };
  const compo: [string, string, string][] = [
    ["Gorrak", "Warrior", "Protection"], ["Brakka", "Warrior", "Fury"], ["Vex", "Rogue", "Combat"], ["Tournicoti", "Druid", "Feral"],
    ["Orvane", "Mage", "Frost"], ["Pikou", "Hunter", "Marksmanship"], ["Ysalis", "Warlock", "Affliction"],
    ["Nyssaël", "Priest", "Holy"], ["Greta", "Shaman", "Restoration"],
  ];
  const ids: string[] = [];
  for (const [n, cls, spec] of compo) ids.push(await char(n, cls, spec));
  const slots = JSON.stringify(ids.map((characterId, i) => ({ group: Math.floor(i / 5) + 1, pos: (i % 5) + 1, characterId })));
  const prep = JSON.stringify({ instance: "ony", consumables: [], bosses: [] });
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, created_by, prep, size, slots) VALUES ($1, 'Onyxia jeudi', now() + interval '1 day', $2, $3, 40, $4) RETURNING id",
    [group, me, prep, slots])).rows[0].id as string;
  const board = page.locator(".bp-board");
  const openPlan = async () => {
    await page.goto(`/groups/${group}/raids/${raid}/preparation`);
    await page.getByRole("tab", { name: "Plan", exact: true }).click();
    await expect(board).toBeVisible();
  };

  await test.step("onglet Plan : un marqueur posé d'un clic, un autre glissé sur le plan", async () => {
    await openPlan();
    await expect(page.getByText("Positions · 0")).toBeVisible();
    // Clic sur l'étoile, puis clic sur le plan
    await page.getByRole("button", { name: "Marqueur Étoile" }).click();
    await expect(page.getByRole("button", { name: "Marqueur Étoile" })).toHaveAttribute("aria-pressed", "true");
    const box = (await board.boundingBox())!;
    await board.click({ position: { x: box.width * 0.5, y: box.height * 0.15 } });
    await expect(page.getByText("Positions · 1")).toBeVisible();
    await expect(page.getByRole("button", { name: "Marqueur Étoile" })).toBeDisabled();
    // Le cercle glissé sur le plan (souris : appuyer, bouger, lâcher)
    const circle = (await page.getByRole("button", { name: "Marqueur Cercle" }).boundingBox())!;
    await page.mouse.move(circle.x + circle.width / 2, circle.y + circle.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByText("Positions · 2")).toBeVisible();
    await expect(page.getByRole("button", { name: "Cercle : Cercle" })).toBeVisible();
  });

  await test.step("nom, rôle et joueur de la position, remplir d'après la compo, enregistrer", async () => {
    await page.getByRole("textbox", { name: "Nom de la position Étoile" }).fill("Tank");
    await page.getByRole("combobox", { name: "Rôle de la position Étoile" }).selectOption({ label: "Tanks" });
    await page.getByRole("textbox", { name: "Nom de la position Cercle" }).fill("Mêlée gauche");
    await page.getByRole("combobox", { name: "Rôle de la position Cercle" }).selectOption({ label: "Mêlée" });
    await page.getByRole("combobox", { name: "Ajouter un joueur : Tank" }).selectOption({ label: "Gorrak" });
    await expect(page.locator(".bp-row").first()).toContainText("Gorrak");
    // Le losange au clavier : marqueur choisi, Entrée sur le plan (au centre)
    await page.getByRole("button", { name: "Marqueur Losange" }).focus();
    await page.keyboard.press("Enter");
    await board.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Positions · 3")).toBeVisible();
    // Un marqueur posé se retire au clavier (Suppr)
    await page.getByRole("button", { name: "Marqueur Crâne" }).click();
    await board.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Positions · 4")).toBeVisible();
    await page.getByRole("button", { name: "Crâne : Crâne" }).focus();
    await page.keyboard.press("Delete");
    await expect(page.getByText("Positions · 3")).toBeVisible();
    await expect(page.getByRole("button", { name: "Marqueur Crâne" })).toBeEnabled();
    await page.getByRole("textbox", { name: "Nom de la position Losange" }).fill("Distance");
    await page.getByRole("combobox", { name: "Rôle de la position Losange" }).selectOption({ label: "Distance" });
    page.once("dialog", dlg => void dlg.accept());
    await page.getByRole("button", { name: "Remplir d'après la compo" }).click();
    await expect(page.locator(".bp-row").nth(1)).toContainText("Vex");
    await expect(page.locator(".bp-row").nth(2)).toContainText("Orvane");
    await page.getByRole("button", { name: "Enregistrer le plan" }).click();
    await expect(page.getByText("Enregistré · envoyé à l'addon avec la synchro de la soirée")).toBeVisible();
  });

  await test.step("rechargé : le plan revient tel quel", async () => {
    await openPlan();
    await expect(page.getByText("Positions · 3")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Nom de la position Étoile" })).toHaveValue("Tank");
    await expect(page.getByRole("combobox", { name: "Rôle de la position Cercle" })).toHaveValue("melee");
    await expect(page.locator(".bp-row").first()).toContainText("Gorrak");
    await expect(page.getByRole("button", { name: "Étoile : Tank" })).toBeVisible();
    const saved = (await db.query("SELECT plans FROM raids WHERE id = $1", [raid])).rows[0].plans;
    const star = saved.bosses[0].positions.find((p: { marker: number }) => p.marker === 1);
    expect(saved.bosses[0].boss).toBe("ony:onyxia");
    expect(star).toMatchObject({ name: "Tank", role: "tank", characterIds: [ids[0]] });
    // Posé à mi-largeur, à 15 % du haut (à quelques unités près : pixels arrondis)
    expect(Math.abs(star.x - 500)).toBeLessThanOrEqual(8);
    expect(Math.abs(star.y - 150)).toBeLessThanOrEqual(8);
    await shot(page);
  });

  await db.end();
});
