import { expect, test as base, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import pg from "pg";

/**
 * Un salon Discord par raid (11/12/2026) : Administration › Discord, réglage « Où vont les raids » (coupé d'office),
 * salons ouverts (noms seulement) et refus du bot affiché. Le bot est simulé en base. Noms inventés.
 * Captures : SHOTS_DIR=/chemin npx playwright test salons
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
const shot = async (page: Page, name: string, el?: string) => {
  if (!process.env.SHOTS_DIR) return;
  await (el ? page.locator(el).first() : page).screenshot({ path: path.join(process.env.SHOTS_DIR, name), ...(el ? {} : { fullPage: true }) });
};

test("Où vont les raids : un salon pour chaque raid, salons ouverts, refus du bot", async ({ page, context }) => {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const me = (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name, discord_id, discord_username) VALUES ($1, now(), 'x', 'Sylvebrume', $2, 'sylvebrume') RETURNING id",
    [`sylvebrume-${stamp}@example.test`, String(710000000000000000n + BigInt(stamp % 1e9))])).rows[0].id as string;
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [me, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  await context.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  const group = (await db.query("INSERT INTO groups (name, discord_guild_id, discord_channel_id, discord_channel_name) VALUES ('Les Sylves', '121111111111111112', '222222222222222224', 'raids') RETURNING id")).rows[0].id as string;
  await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'officer')", [group, me]);
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at) VALUES ($1, 'Hyjal', now() + interval '2 days') RETURNING id", [group])).rows[0].id as string;
  const sec = page.locator("section.admin-sec").filter({ has: page.getByRole("heading", { name: "Salon Discord", exact: true }) });
  const open = async () => {
    await page.goto(`/groups/${group}/admin`);
    await page.locator(".adm-nav").getByRole("button", { name: "Discord" }).click();
  };

  await test.step("coupé d'office : tous dans #raids", async () => {
    await open();
    await expect(sec.getByRole("heading", { name: "Où vont les raids" })).toBeVisible();
    await expect(sec.getByRole("radio", { name: /Tous dans #raids/ })).toBeChecked();
  });

  await test.step("un salon pour chaque raid : gardé après rechargement", async () => {
    await sec.getByRole("radio", { name: /Un salon pour chaque raid/ }).click();
    await expect(sec.getByRole("radio", { name: /Un salon pour chaque raid/ })).toBeChecked();
    await page.reload();
    await page.locator(".adm-nav").getByRole("button", { name: "Discord" }).click();
    await expect(sec.getByRole("radio", { name: /Un salon pour chaque raid/ })).toBeChecked();
  });

  await test.step("le bot a créé un salon, puis Discord a refusé le suivant", async () => {
    // Identifiant propre à ce passage : la suite peut tourner plusieurs fois sur la même base
    const channelId = String(330000000000000000n + BigInt(stamp % 1e9));
    await db.query("INSERT INTO raid_channels (raid_id, guild_id, channel_id, name) VALUES ($1, '121111111111111112', $2, 'hyjal-jeudi-10-12')", [raid, channelId]);
    await db.query("UPDATE groups SET raid_channel_error = 'permission', raid_channel_retry_at = now() + interval '1 hour' WHERE id = $1", [group]);
    await open();
    await expect(sec.getByText("Salons ouverts :")).toBeVisible();
    await expect(sec.getByText("#hyjal-jeudi-10-12")).toBeVisible();
    await expect(sec.getByRole("alert")).toContainText("Le bot n'a pas le droit de créer le salon du raid");
    await expect(sec.getByRole("alert")).toContainText("#raids");
    await expect(sec).not.toContainText(channelId);
    await shot(page, "salons-par-raid-admin.png", "section.admin-sec");
  });
  await db.end();
});
