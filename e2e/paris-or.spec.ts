import { expect, test as base, type Browser, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

/**
 * Paris en or (17/12/2026, maquettes or-site-membre / or-site-caisse) : l'officier nomme la caissière ; elle note un dépôt ;
 * l'officier ouvre un pari en or ; un membre mise, voit « Ta mise » et « Ton or », demande un retrait ; la caissière le
 * paie. Noms inventés.
 */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
    page.on("console", m => {
      if (m.type() !== "error") return;
      if ((m.location().url ?? "").includes("/icons/")) return;
      problems.push(`Console : ${m.text().slice(0, 200)}`);
    });
    await use(page);
    expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  },
});

const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const PROFS = JSON.stringify({ prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 });
const shot = async (target: Page, name: string) => {
  if (process.env.SHOTS) await target.screenshot({ path: `test-results/shots/paris-${name}.png`, fullPage: true });
};

async function sessionPage(db: pg.Client, browser: Browser, userId: string) {
  const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [userId, createHash("sha256").update(token).digest("hex"), csrf]);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  const page = await ctx.newPage();
  if (process.env.SHOTS) await page.emulateMedia({ colorScheme: "dark" });
  return page;
}

test("Paris en or : caissière, dépôt, mise, retrait payé", async ({ browser }) => {
  test.setTimeout(120_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id",
    [`${name.toLowerCase()}-or-${stamp}@example.test`, name])).rows[0].id as string;
  const [thalion, kaelys, tiblou] = [await user("Thalion"), await user("Kaelys"), await user("Tiblou")];
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Écus') RETURNING id")).rows[0].id as string;
  for (const [u, name, cls, spec, role] of [[thalion, "Brindille", "Druid", "Feral Bear", "officer"], [kaelys, "Kaelys", "Priest", "Holy", "member"], [tiblou, "Tiblou", "Mage", "Frost", "member"]] as const) {
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)", [group, u, role]);
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, 'Troll', $3, $4, '', 60, $5) RETURNING id",
      [u, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, id, u]);
  }
  const off = await sessionPage(db, browser, thalion), kae = await sessionPage(db, browser, kaelys), tib = await sessionPage(db, browser, tiblou);

  await test.step("l'officier allume la Taverne et nomme Kaelys caissière", async () => {
    await off.goto(`/groups/${group}/admin?section=addon`);
    await off.getByRole("radio", { name: /^Activée/ }).click();
    await expect(off.getByRole("radio", { name: /^Activée/ })).toBeChecked();
    await off.goto(`/groups/${group}/membres/joueurs`);
    await off.getByRole("button", { name: "Actions pour Kaelys" }).click();
    await off.getByRole("menuitem", { name: "Nommer caissier" }).click();
    await expect(off.getByText("Caissier", { exact: true })).toBeVisible();
  });

  await test.step("Kaelys ouvre la Caisse et note 200 po pour Tiblou", async () => {
    await kae.goto(`/groups/${group}/membres/taverne/paris`);
    await kae.getByRole("link", { name: /Caisse/ }).click();
    await expect(kae).toHaveURL(/\/membres\/taverne\/paris\/caisse$/);
    await expect(kae.getByText("Blizzard ne prend pas en charge les jeux d'argent : une perte n'est jamais remboursée par le support.")).toBeVisible();
    await kae.getByRole("combobox", { name: "Joueur" }).selectOption({ label: "Tiblou" });
    await kae.getByLabel("Pièces d'or (po)").fill("200");
    await kae.getByRole("button", { name: "Noter le dépôt" }).click();
    await expect(kae.locator(".pg-tbl")).toContainText("Tiblou");
    await expect(kae.locator(".pg-kpi.main")).toContainText("200 po");
    await shot(kae, "or-caisse");
    if (process.env.SHOTS) { await kae.setViewportSize({ width: 390, height: 844 }); await shot(kae, "or-caisse-telephone"); await kae.setViewportSize({ width: 1280, height: 900 }); }
  });

  await test.step("l'officier ouvre un pari en or", async () => {
    await off.goto(`/groups/${group}/membres/taverne/paris`);
    await off.getByRole("button", { name: "+ Pari" }).click();
    await off.getByLabel("Question (réponse oui ou non)").fill("Le tank meurt-il sur Onyxia ?");
    await off.getByRole("button", { name: "Or", exact: true }).click();
    await expect(off.getByLabel("Cote de départ de OUI (%)")).toHaveCount(0);
    await off.getByRole("button", { name: "Ouvrir le pari" }).click();
    await expect(off.getByText("Pari en or · pot commun")).toBeVisible();
  });

  await test.step("Tiblou mise 25 po sur OUI puis demande un retrait de 50 po", async () => {
    await tib.goto(`/groups/${group}/membres/taverne/paris`);
    await tib.getByLabel("Pièces d'or à miser").fill("25");
    await expect(tib.locator(".pm-sum")).toContainText("Si OUI gagne : environ 25 po");
    await tib.getByRole("button", { name: "Miser" }).click();
    await expect(tib.locator(".pm-mine")).toContainText("Ta mise : 25 po sur OUI");
    await expect(tib.locator(".pg-wallet-card .tv-sol")).toContainText("175");
    await shot(tib, "or-membre");
    await tib.getByRole("button", { name: "Retirer…" }).click();
    await tib.getByLabel("Pièces d'or à retirer").fill("50");
    await tib.getByRole("button", { name: "Demander le retrait" }).click();
    await expect(tib.getByText("Retrait demandé : 50 po")).toBeVisible();
  });

  await test.step("Kaelys paie le retrait", async () => {
    await kae.reload();
    const todo = kae.locator(".pg-todo");
    await expect(todo).toContainText("Tiblou");
    await expect(todo).toContainText("50 po");
    await todo.getByRole("button", { name: "Payé" }).click();
    await expect(kae.getByText("Aucun retrait à payer.")).toBeVisible();
    await expect(kae.locator(".pg-kpi.main")).toContainText("150 po");
  });

  await test.step("Taverne coupée : Tiblou voit toujours son or, la caissière garde l'accès à la Caisse", async () => {
    await off.goto(`/groups/${group}/admin?section=addon`);
    await off.getByRole("radio", { name: /^Coupée/ }).click();
    await expect(off.getByRole("radio", { name: /^Coupée/ })).toBeChecked();
    await tib.goto(`/groups/${group}/membres/taverne`);
    await expect(tib.getByText("La Taverne est coupée par la guilde.")).toBeVisible();
    await expect(tib.locator(".pg-wallet-card .tv-sol")).toContainText("125");
    await expect(tib.getByRole("button", { name: "Retirer…" })).toBeEnabled();
    await kae.goto(`/groups/${group}/membres/taverne`);
    await kae.locator(".pg-wallet-card").getByRole("link", { name: /Caisse/ }).click();
    await expect(kae.locator(".pg-kpi.main")).toContainText("150 po");
  });
  await db.end();
});
