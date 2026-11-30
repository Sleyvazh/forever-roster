import { expect, test as base, type Page } from "@playwright/test";
import path from "node:path";
import pg from "pg";

/**
 * Résumé du raid et podium (Warcraft Logs, 30/11/2026) : la page publique /resume/<id> sans connexion (podium, prix,
 * boss, présents), puis introuvable une fois retirée. Le résumé est posé en base (Warcraft Logs n'est pas joignable en test).
 * Captures : SHOTS_DIR=/chemin npx playwright test podium
 */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
    page.on("console", m => {
      if (m.type() !== "error") return;
      const url = m.location().url ?? "";
      if (url.includes("/icons/")) return; // icônes du jeu absentes en test
      if (url.includes("/api/public/raid-summaries/")) return; // 404 attendu après le retrait
      problems.push(`Console : ${m.text().slice(0, 200)}`);
    });
    await use(page);
    expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  },
});

const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const start = Date.parse("2026-11-26T20:05:00Z");
const summary = {
  title: "MC jeudi", zone: "Molten Core", startTime: start, endTime: start + 3 * 3_600_000, durationMs: (2 * 60 + 14) * 60_000,
  bosses: [{ name: "Lucifron", kill: true, tries: 2 }, { name: "Magmadar", kill: true, tries: 1 }, { name: "Ragnaros", kill: false, tries: 1 }],
  kills: 2, wipes: 2, deaths: 7,
  podium: [{ name: "Tardif", cls: "Warlock", dps: 2012, damage: 201_200 }, { name: "Yara", cls: "Mage", dps: 1200, damage: 312_000 }, { name: "Thalwen", cls: "Rogue", dps: 1000, damage: 260_000 }],
  prizes: [
    { key: "guardian", names: [{ name: "Brindille", cls: "Druid" }], value: 500_000 },
    { key: "bulwark", names: [{ name: "Gorrak", cls: "Warrior" }], value: 800_000 },
    { key: "standing", names: [{ name: "Brindille", cls: "Druid" }, { name: "Gorrak", cls: "Warrior" }], value: 2 },
  ],
  players: [],
};

test("page publique du résumé, puis retirée", async ({ page }) => {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  try {
    const g = (await db.query("INSERT INTO groups (name) VALUES ('Amis Forever') RETURNING id")).rows[0].id as string;
    const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at) VALUES ($1, 'Molten Core', $2) RETURNING id", [g, new Date(start)])).rows[0].id as string;
    await db.query("INSERT INTO raid_logs (raid_id, started_at, ended_at, attendees) VALUES ($1, $2, $3, $4)",
      [raid, new Date(start), new Date(start + 3 * 3_600_000), JSON.stringify([{ name: "Gorrak", first: 0, last: 1, samples: 3 }, { name: "Brindille", first: 0, last: 1, samples: 3 }])]);
    const slug = `e2e${Date.now()}`.slice(0, 16);
    await db.query("INSERT INTO raid_summaries (group_id, raid_id, code, slug, title, zone, started_at, ended_at, summary) VALUES ($1, $2, 'aBcD1234eFgH5678', $3, 'MC jeudi', 'Molten Core', $4, $5, $6)",
      [g, raid, slug, new Date(start), new Date(start + 3 * 3_600_000), JSON.stringify(summary)]);

    await page.goto(`/resume/${slug}`);
    await expect(page.getByRole("heading", { name: "Molten Core", level: 2 })).toBeVisible();
    const podium = page.getByRole("region", { name: "Podium des DPS" });
    await expect(podium.getByRole("listitem")).toHaveText([/Tardif.*2\s012 DPS/, /Yara.*1\s200 DPS/, /Thalwen.*1\s000 DPS/]);
    await expect(page.getByText("Ange gardien")).toBeVisible();
    await expect(page.getByText("Rempart")).toBeVisible();
    await expect(page.getByText("Silence !")).toHaveCount(0);
    await expect(page.getByText("2 / 3 boss · 2 essais · 7 morts dans le raid")).toBeVisible();
    await expect(page.getByText("tombé au 2e essai")).toBeVisible();
    await expect(page.getByRole("heading", { name: "2 présents" })).toBeVisible();
    await expect(page.locator(".rs-names").first()).toHaveText("Brindille, Gorrak");
    await expect(page.getByRole("link", { name: /Le rapport sur Warcraft Logs/ })).toHaveAttribute("href", "https://forever.warcraftlogs.com/reports/aBcD1234eFgH5678");
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, "resume-raid.png"), fullPage: true });

    await db.query("UPDATE raid_summaries SET removed_at = now() WHERE slug = $1", [slug]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Résumé introuvable" })).toBeVisible();
  } finally { await db.end(); }
});
