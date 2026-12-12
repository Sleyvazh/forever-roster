import { expect, test as base, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

/**
 * Plan des soins (addon 1.8.0, maquette site v4) : l'officier ouvre l'onglet « Soins », remplit d'après la compo, décoche
 * une case, enregistre ; la grille revient telle quelle ; un soigneur retiré de la compo est signalé « ne vient pas ce
 * soir », avec la carte d'alerte. Rien ne déborde de la page à 390 px. Noms inventés.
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
const shot = async (target: Page | ReturnType<Page["locator"]>, name: string) => {
  if (process.env.SHOTS) await target.screenshot({ path: `test-results/shots/soins-${name}.png` });
};

test("plan des soins : remplir, cocher, enregistrer, absent", async ({ page, context }) => {
  test.setTimeout(90_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const me = (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', 'Lysandre') RETURNING id",
    [`lysandre-${stamp}@example.test`])).rows[0].id as string;
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [me, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  await context.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  if (process.env.SHOTS) await page.emulateMedia({ colorScheme: "dark" });

  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Veilleurs du Soir') RETURNING id")).rows[0].id as string;
  await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'officer')", [group, me]);
  const char = async (name: string, cls: string, spec: string) => {
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, 'Tauren', $3, $4, '', 60, $5) RETURNING id",
      [me, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, false)", [group, id, me]);
    return id;
  };
  const brakka = await char("Brakka", "Warrior", "Protection"), lysia = await char("Lysia", "Priest", "Holy"), tourni = await char("Tournicoti", "Druid", "Restoration");
  const slots = (list: [number, number, string][]) => JSON.stringify(list.map(([group, pos, characterId]) => ({ group, pos, characterId })));
  const prep = JSON.stringify({ instance: "hyjal", consumables: [], bosses: [] });
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, created_by, prep, size, slots) VALUES ($1, 'Hyjal Summit', now() + interval '1 day', $2, $3, 20, $4) RETURNING id",
    [group, me, prep, slots([[1, 1, brakka], [1, 2, lysia], [2, 1, tourni]])])).rows[0].id as string;
  const cell = (who: string, col: string) => page.getByRole("button", { name: `${who} · ${col}`, exact: true });

  await test.step("onglet Soins : remplir d'après la compo", async () => {
    await page.goto(`/groups/${group}/raids/${raid}/soins`);
    await expect(page.getByRole("tab", { name: "Soins" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Boss de Hyjal Summit")).toBeVisible();
    page.once("dialog", d => void d.accept());
    await page.getByRole("button", { name: "✦ Remplir d'après la compo" }).click();
    await expect(cell("Lysia", "Brakka")).toHaveAttribute("aria-pressed", "true");
    await expect(cell("Tournicoti", "Groupe 2")).toHaveAttribute("aria-pressed", "true");
    // Un prêtre ne décurse pas : case hachurée, pas de bouton
    await expect(cell("Lysia", "Malédiction")).toHaveCount(0);
  });

  await test.step("décocher, enregistrer, recharger : la grille revient telle quelle", async () => {
    await cell("Tournicoti", "Groupe 2").click();
    await expect(cell("Tournicoti", "Groupe 2")).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("textbox", { name: "Consigne de Lysia" }).fill("Bouclier sur Brakka avant le pull");
    await page.getByRole("button", { name: "Enregistrer le plan" }).click();
    await expect(page.getByText("Enregistré · chargé dans l'addon à l'entrée en raid")).toBeVisible();
    await page.reload();
    await expect(cell("Lysia", "Brakka")).toHaveAttribute("aria-pressed", "true");
    await expect(cell("Tournicoti", "Groupe 2")).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("textbox", { name: "Consigne de Lysia" })).toHaveValue("Bouclier sur Brakka avant le pull");
    await shot(page.locator(".hs"), "1-grille");
  });

  await test.step("soigneur retiré de la compo : « ne vient pas ce soir » et la carte d'alerte", async () => {
    await db.query("UPDATE raids SET slots = $2 WHERE id = $1", [raid, slots([[1, 1, brakka], [1, 2, lysia]])]);
    await page.reload();
    await expect(page.locator(".hs-row.absent").filter({ hasText: "Tournicoti" })).toContainText("ne vient pas ce soir");
    await expect(page.getByText("⚠ Tournicoti ne vient pas ce soir")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Réassigner ses cases" })).toBeVisible();
  });

  await test.step("390 px : la grille défile dans son cadre, la page ne déborde pas", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(cell("Lysia", "Brakka")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  await test.step("brouillon gardé d'un onglet à l'autre ; fermer la page avec un brouillon : le navigateur demande", async () => {
    const other = await context.newPage();
    await other.goto(`/groups/${group}/raids/${raid}/soins`);
    await other.getByRole("button", { name: "Lysia · Groupe 1", exact: true }).click();
    await expect(other.getByText("Changements non enregistrés.")).toBeVisible();
    await other.getByRole("tab", { name: "Compo" }).click();
    await other.getByRole("tab", { name: "Soins" }).click();
    await expect(other.getByRole("button", { name: "Lysia · Groupe 1", exact: true })).toHaveAttribute("aria-pressed", "true");
    await other.getByRole("tab", { name: "Compo" }).click();
    await expect(other.getByRole("tab", { name: "Compo" })).toHaveAttribute("aria-selected", "true");
    await expect(other.getByRole("button", { name: "Lysia · Groupe 1", exact: true })).toHaveCount(0);
    const asked = new Promise<string>(resolve => { other.once("dialog", d => { resolve(d.type()); void d.dismiss(); }); setTimeout(() => resolve("aucune"), 3000); });
    await other.close({ runBeforeUnload: true });
    expect(await asked).toBe("beforeunload");
  });

  await db.end();
});
