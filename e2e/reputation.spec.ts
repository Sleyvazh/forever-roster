import { expect, test as base, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import pg from "pg";

/**
 * Réputation envers la guilde (01/12/2026) : carte de l'Accueil (ma barre, palier d'un autre membre), puis un officier
 * renomme un titre dans Administration › Réputation. Gains posés en base. Noms inventés.
 * Captures : SHOTS_DIR=/chemin npx playwright test reputation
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

test("réputation : carte de l'Accueil et titres des officiers", async ({ page, context }) => {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  try {
    const me = (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', 'Isolde') RETURNING id", [`isolde-${Date.now()}@example.test`])).rows[0].id as string;
    const token = randomBytes(32).toString("base64url");
    await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
      [me, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
    await context.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);

    // Guilde déjà relevée une fois (les paliers suivants sont annoncés)
    const group = (await db.query("INSERT INTO groups (name, rep_synced_at) VALUES ('Les Braises', now()) RETURNING id")).rows[0].id as string;
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'officer')", [group, me]);
    const other = (await db.query("INSERT INTO users (email, display_name, email_verified_at, password_hash) VALUES ($1, 'Corvin', now(), 'x') RETURNING id", [`corvin-${Date.now()}@example.test`])).rows[0].id as string;
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'member')", [group, other]);
    for (const [user, name] of [[me, "Isolde"], [other, "Corvin"]] as const) {
      const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, 'Troll', 'Mage', 'Frost', '', 60, $3) RETURNING id", [user, name, PROFS])).rows[0].id as string;
      await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, id, user]);
    }
    // Moi : 6 230 (Honoré) ; Corvin : vient de passer Amical
    await db.query("INSERT INTO reputation_adjustments (group_id, user_id, delta, reason, by_name) VALUES ($1, $2, 5000, 'Fondatrice', 'X'), ($1, $2, 1230, 'Raids d''avant', 'X')", [group, me]);
    await db.query("INSERT INTO reputation_milestones (group_id, user_id, tier, at, announced) VALUES ($1, $2, 'friendly', now(), true)", [group, other]);
    await db.query("INSERT INTO reputation_adjustments (group_id, user_id, delta, reason, by_name) VALUES ($1, $2, 1600, 'Bonus', 'X')", [group, other]);

    await page.goto(`/groups/${group}`);
    const card = page.getByRole("region", { name: /Réputation/ });
    await expect(card.getByRole("progressbar", { name: "Réputation : Honoré" })).toBeVisible();
    await expect(card.getByText("6 230 / 10 500")).toBeVisible();
    await expect(card.getByText("« Pilier de la guilde »")).toBeVisible();
    await expect(card.getByText("Corvin est maintenant Amical")).toBeVisible();
    if (process.env.SHOTS_DIR) await card.screenshot({ path: path.join(process.env.SHOTS_DIR, "reputation-accueil.png") });

    await page.goto(`/groups/${group}/admin?section=reputation`);
    await expect(page.getByRole("heading", { name: "Titres de réputation" })).toBeVisible();
    await page.getByLabel("Honoré").fill("Roc de {guilde}");
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText("Titres enregistrés.")).toBeVisible();
    if (process.env.SHOTS_DIR) await page.locator(".adm-body").screenshot({ path: path.join(process.env.SHOTS_DIR, "reputation-admin.png") });

    await page.goto(`/groups/${group}`);
    await expect(page.getByRole("region", { name: /Réputation/ }).getByText("« Roc de Les Braises »")).toBeVisible();
  } finally {
    await db.end();
  }
});
