import { expect, test as base, type Browser, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { duelLine, sealText, type DuelReport } from "../packages/game-data/src";

/**
 * Taverne (14/12/2026, maquette-taverne-site) : l'officier l'allume dans Administration › Addon, l'onglet « Taverne » paraît sous
 * Membres ; les duels comptent par l'import habituel (bloc FRC avec lignes DL envoyé par le compte du PERDANT) ; classement,
 * chiffres de la saison et derniers duels ; « Nouvelle saison… » demande confirmation ; un membre simple n'a pas le bouton.
 * Noms inventés.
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
const shot = async (target: Page | ReturnType<Page["locator"]>, name: string) => {
  if (process.env.SHOTS) await target.screenshot({ path: `test-results/shots/taverne-${name}.png` });
};

/** Session ouverte en base, dans un nouvel onglet ; renvoie aussi le jeton CSRF pour l'import. */
async function sessionPage(db: pg.Client, browser: Browser, userId: string) {
  const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [userId, createHash("sha256").update(token).digest("hex"), csrf]);
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  return { page: await ctx.newPage(), csrf };
}

test("Taverne : allumer, jetons, classement, chiffres, nouvelle saison", async ({ browser }) => {
  test.setTimeout(120_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id",
    [`${name.toLowerCase()}-${stamp}@example.test`, name])).rows[0].id as string;
  const [thalion, kaelys, tiblou] = [await user("Thalion"), await user("Kaelys"), await user("Tiblou")];
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Lanternes') RETURNING id")).rows[0].id as string;
  for (const [u, name, cls, spec, role] of [[thalion, "Brindille", "Druid", "Feral Bear", "officer"], [kaelys, "Kaelys", "Priest", "Holy", "member"], [tiblou, "Tiblou", "Mage", "Frost", "member"]] as const) {
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)", [group, u, role]);
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, 'Troll', $3, $4, '', 60, $5) RETURNING id",
      [u, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, id, u]);
  }
  const off = await sessionPage(db, browser, thalion), kae = await sessionPage(db, browser, kaelys), tib = await sessionPage(db, browser, tiblou);
  if (process.env.SHOTS) for (const s of [off, kae, tib]) await s.page.emulateMedia({ colorScheme: "dark" });
  const page = off.page;
  const tab = (p: Page) => p.getByRole("tab", { name: /^Taverne/ });
  const jetons = (p: Page) => p.locator(".tv-mine .tv-sol");

  await test.step("coupée d'office : pas d'onglet, une phrase si on y va", async () => {
    await page.goto(`/groups/${group}/membres`);
    await expect(page.getByRole("tab", { name: /^Sondages/ })).toBeVisible();
    await expect(tab(page)).toHaveCount(0);
    await page.goto(`/groups/${group}/membres/taverne`);
    await expect(page.getByText("La Taverne est coupée par la guilde.")).toBeVisible();
  });

  await test.step("Administration › Addon : l'officier l'allume", async () => {
    await page.goto(`/groups/${group}/admin?section=addon`);
    await expect(page.getByRole("heading", { name: "Taverne" })).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Coupée/ })).toBeChecked();
    await page.getByRole("radio", { name: /^Activée/ }).click();
    await expect(page.getByRole("radio", { name: /^Activée/ })).toBeChecked();
  });

  await test.step("l'onglet Taverne paraît sous Membres : saison 1 et 1 000 jetons", async () => {
    await page.goto(`/groups/${group}/membres`);
    await tab(page).click();
    await expect(page).toHaveURL(new RegExp(`/groups/${group}/membres/taverne$`));
    await expect(page.getByRole("heading", { name: /saison 1/i })).toBeVisible();
    await expect(page.getByText("Tes jetons")).toBeVisible();
    await expect(jetons(page)).toContainText(/^1\s000/);
    await expect(page.getByText("Aucun duel en jetons dans cette saison pour l'instant.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Nouvelle saison…" })).toBeVisible();
  });

  await test.step("deux duels comptés par l'import des perdants", async () => {
    const t = Math.floor(Date.now() / 1000);
    const report = (id: string, loser: string, winner: string, o: Partial<DuelReport>): DuelReport => ({
      groupId: group, duelId: id, loser, loserGuid: null, winner, winnerGuid: null, challenger: "w", stake: 200, start: 1000,
      rolls: [523, 87, 12, 9, 4, 1], rollCount: 6, endedAt: t + 2, ...o,
    });
    const send = async (s: { page: Page; csrf: string }, name: string, cls: string, d: DuelReport) => {
      const r = await s.page.request.post("/api/addon/import", {
        headers: { "x-csrf-token": s.csrf, origin: "http://localhost:4173" },
        data: { text: sealText([`FRC;2;${name};Forever EU;${cls};Troll;60;Horde;${t};1.10.0;;`, duelLine(d), "END;1"].join("\n")) },
      });
      expect(r.ok(), await r.text()).toBe(true);
      expect((await r.json()).results[0].message).toContain("1 duel compté");
    };
    await send(kae, "Kaelys", "PRIEST", report("Duel1x", "Kaelys", "Tiblou", { stake: 200 }));
    await send(tib, "Tiblou", "MAGE", report("Duel2x", "Tiblou", "Kaelys", { stake: 100, rolls: [700, 1], rollCount: 2, endedAt: t + 3 }));
  });

  await test.step("classement, chiffres de la saison, derniers duels", async () => {
    await page.reload();
    const rows = page.locator(".tv-rank tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Tiblou");
    await expect(rows.nth(0)).toContainText(/1\s100/);
    await expect(rows.nth(1)).toContainText("Kaelys");
    await expect(rows.nth(1)).toContainText(/900/);
    await expect(page.getByText("Victoire la plus rapide")).toBeVisible();
    await expect(page.locator(".tv-stat").filter({ hasText: "Victoire la plus rapide" })).toContainText("2 jets · Kaelys");
    await expect(page.locator(".tv-stat").filter({ hasText: "Plus gros duel gagné" })).toContainText("200 jetons · Tiblou");
    await expect(page.locator(".tv-stat").filter({ hasText: "Duels joués" })).toContainText("2 · 300 jetons misés");
    await expect(page.getByText("Derniers duels")).toBeVisible();
    const recent = page.locator(".tv-recent li");
    await expect(recent).toHaveCount(2);
    await expect(recent.nth(0)).toContainText("Kaelys gagne 100 jetons contre Tiblou · 2 jets");
    await expect(recent.nth(1)).toContainText("Tiblou gagne 200 jetons contre Kaelys · 6 jets");
    await expect(page.getByText("Personne n'est affiché en bas du classement.")).toBeVisible();
    await shot(page.locator(".tv"), "1-page");
  });

  await test.step("360 px : pas de défilement horizontal, colonne « Plus gros gain » masquée", async () => {
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(page.locator(".tv-rank tbody tr")).toHaveCount(2);
    await expect(page.locator(".tv-rank th.tv-best")).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step("un membre simple voit la page, sans le bouton ; son solde est le sien", async () => {
    await kae.page.goto(`/groups/${group}/membres/taverne`);
    await expect(tab(kae.page)).toBeVisible();
    await expect(jetons(kae.page)).toContainText(/^900/);
    await expect(kae.page.locator(".tv-rank tbody tr").nth(1)).toHaveClass(/me/);
    await expect(kae.page.getByRole("button", { name: "Nouvelle saison…" })).toHaveCount(0);
  });

  await test.step("« Nouvelle saison… » demande confirmation, puis saison 2 à 1 000", async () => {
    await page.getByRole("button", { name: "Nouvelle saison…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("heading", { name: "Lancer la saison 2 ?" })).toBeVisible();
    await expect(dlg).toContainText("Tout le monde repart à 1 000 jetons. Le classement de la saison 1 reste consultable. Cette action ne s'annule pas.");
    await shot(dlg, "2-nouvelle-saison");
    await dlg.getByRole("button", { name: "Annuler" }).click();
    await expect(page.getByRole("heading", { name: /saison 1/i })).toBeVisible();
    await page.getByRole("button", { name: "Nouvelle saison…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Lancer la saison 2" }).click();
    await expect(page.getByRole("heading", { name: /saison 2/i })).toBeVisible();
    await expect(jetons(page)).toContainText(/^1\s000/);
    await expect(page.locator(".tv-rank tbody tr")).toHaveCount(0);
    // la saison 1 reste consultable
    await page.getByRole("button", { name: "Saison 1", exact: true }).click();
    await expect(page.getByRole("heading", { name: /saison 1/i })).toBeVisible();
    await expect(page.locator(".tv-rank tbody tr")).toHaveCount(2);
  });

  await test.step("saison commencée le 1er du mois : « depuis le 1er »", async () => {
    await db.query("UPDATE tavern_seasons SET started_at = (date_trunc('month', now() AT TIME ZONE 'Europe/Paris') + interval '10 hours') AT TIME ZONE 'Europe/Paris' WHERE group_id = $1 AND number = 2", [group]);
    await page.reload();
    await expect(page.getByRole("heading", { name: /saison 2/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Classement · depuis le 1er \S+$/ })).toBeVisible();
  });

  await test.step("coupée par l'officier : l'onglet disparaît", async () => {
    await page.goto(`/groups/${group}/admin?section=addon`);
    await page.getByRole("radio", { name: /^Coupée/ }).click();
    await expect(page.getByRole("radio", { name: /^Coupée/ })).toBeChecked();
    await page.goto(`/groups/${group}/membres`);
    await expect(page.getByRole("tab", { name: /^Sondages/ })).toBeVisible();
    await expect(tab(page)).toHaveCount(0);
  });
  await db.end();
});
