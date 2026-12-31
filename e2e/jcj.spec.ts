import { expect, test as base, type Browser, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { sealText } from "../packages/game-data/src";

/**
 * Suivi JcJ (01/01/2027, maquette-jcj-site) : l'officier l'ouvre dans Taverne › JcJ, chaque joueur l'active pour lui ; ses parties
 * arrivent par l'import habituel (lignes PR, PU, PB, PM, PG) ; la guilde ne voit que ceux qui ont coché « Visible par la guilde » ;
 * « Arrêter… » efface tout. Noms inventés.
 */
const test = base.extend<{ page: Page }>({});
const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const PROFS = JSON.stringify({ prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 });
const problems: string[] = [];
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `test-results/shots/jcj-${name}.png`, fullPage: true }); };

async function sessionPage(db: pg.Client, browser: Browser, userId: string, viewport?: { width: number; height: number }) {
  const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [userId, createHash("sha256").update(token).digest("hex"), csrf]);
  const ctx = await browser.newContext({ ...(viewport && { viewport }), colorScheme: "dark" });
  await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  const page = await ctx.newPage();
  page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
  page.on("console", m => { if (m.type() === "error" && !(m.location().url ?? "").includes("/icons/")) problems.push(`Console : ${m.text().slice(0, 200)}`); });
  return { page, csrf };
}

const T = Math.floor(Date.now() / 1000) - 7200;
const STEPS = "750,1650,2700,3900,5250,6750,8400,10200,12150,14250,16600,19100,21750,24750";
const frc = (name: string, cls: string, race: string, level: number, total: number, bg: string, games: number) => {
  const lines = [`PR;1;${level};${total};14;14;${STEPS}`, `PU;1;${level - 1}:${T - 9 * 86400}:14,${level}:${T - 2 * 86400}:12`, `PB;1;1;${bg}`, "PM;999;Combe des Vents",
    ...Array.from({ length: games }, (_, i) => `PG;${T - (games - i) * 1500};1;${[489, 529, 999][i % 3]};${i % 3 === 2 ? "l" : "w"};840;300;${i % 3 === 2 ? 25 : 100};412;3;1;42000;1200;0`)];
  return sealText([`FRC;2;${name};Forever EU;${cls};${race};60;Horde;${T};1.14.0`, ...lines, `END;${lines.length}`].join("\n"));
};

test("Suivi JcJ : ouvrir, activer, recevoir, montrer, arrêter", async ({ browser }) => {
  test.setTimeout(120_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id",
    [`${name.toLowerCase()}-${stamp}@example.test`, name])).rows[0].id as string;
  const [chef, joueur] = [await user("Thalion"), await user("Kaelys")];
  const group = (await db.query("INSERT INTO groups (name, tavern_enabled) VALUES ('Les Lanternes', true) RETURNING id")).rows[0].id as string;
  await db.query("INSERT INTO tavern_seasons (group_id, number, started_by) VALUES ($1, 1, $2)", [group, chef]);
  await db.query("INSERT INTO tavern_toggles (group_id, enabled, by) VALUES ($1, true, $2)", [group, chef]);
  const ids: string[] = [];
  for (const [u, name, cls, spec, race, role] of [[chef, "Brindille", "Druid", "Feral Bear", "Tauren", "officer"], [joueur, "Orval", "Warrior", "Arms", "Orc", "member"]] as const) {
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)", [group, u, role]);
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, $3, $4, $5, '', 60, $6) RETURNING id",
      [u, name, race, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, id, u]);
    ids.push(id);
  }
  const off = await sessionPage(db, browser, chef), mem = await sessionPage(db, browser, joueur, { width: 390, height: 844 });
  const url = `/groups/${group}/membres/taverne/jcj`;
  const send = async (s: { page: Page; csrf: string }, text: string) => {
    const r = await s.page.request.post("/api/addon/import", { data: { text }, headers: { "x-csrf-token": s.csrf, origin: "http://localhost:4173" } });
    expect(r.status(), await r.text()).toBe(200);
  };

  await test.step("fermé d'office : le joueur attend, l'officier ouvre", async () => {
    await mem.page.goto(`/persos/${ids[1]}`);
    await expect(mem.page.getByRole("tab", { name: "Métiers" })).toBeVisible();
    await expect(mem.page.getByRole("tab", { name: "JcJ" })).toHaveCount(0);
    await mem.page.goto(url);
    await expect(mem.page.getByText("Un officier peut l'ouvrir ici.")).toBeVisible();
    await off.page.goto(`/groups/${group}/membres/taverne`);
    await off.page.getByRole("button", { name: "JcJ", exact: true }).click();
    await expect(off.page).toHaveURL(new RegExp(`${url}$`));
    await shot(off.page, "1-ferme");
    await off.page.getByRole("button", { name: "Ouvrir à la guilde" }).click();
    await expect(off.page.getByRole("button", { name: "Activer pour moi" })).toBeVisible();
    await shot(off.page, "2-activer");
  });

  await test.step("chacun l'active ; ses parties arrivent, privées d'office", async () => {
    for (const s of [off, mem]) {
      await s.page.goto(url);
      await s.page.getByRole("button", { name: "Activer pour moi" }).click();
      await expect(s.page.getByText("Ton suivi est actif.")).toBeVisible();
      await expect(s.page.getByRole("checkbox", { name: "Visible par la guilde" })).not.toBeChecked();
    }
    await send(off, frc("Brindille", "DRUID", "Tauren", 5, 5850, "489:13:8:0,529:11:6:0,999:6:3:0,30:2:4:0", 14));
    await send(mem, frc("Orval", "WARRIOR", "Orc", 7, 9100, "489:41:30:0", 4));
    await off.page.goto(`/groups/${group}/membres/persos?perso=${ids[1]}`);
    await expect(off.page.getByRole("region", { name: "Fiche de Orval" })).toBeVisible();
    await expect(off.page.getByRole("tab", { name: "JcJ" })).toHaveCount(0);
  });

  await test.step("ma fiche : frise, récompense, estimation, parties", async () => {
    const p = off.page;
    await p.goto(`/persos/${ids[0]}`);
    await p.getByRole("tab", { name: "JcJ" }).click();
    await expect(p).toHaveURL(/\/jcj$/);
    await expect(p.getByRole("heading", { name: "Adjudant" })).toBeVisible();
    await expect(p.locator(".jc-dt")).toContainText("Au rang 6, Garde de pierre");
    await expect(p.locator(".jc-dt")).toContainText("Encore 12 parties");
    await expect(p.locator(".jc-dt")).toContainText("ou 9 victoires de suite");
    await expect(p.locator(".jc-rec")).toContainText("32 victoires 21 défaites");
    await expect(p.locator(".jc-t tbody tr")).toHaveCount(10);
    await shot(p, "3-fiche");
    await p.getByRole("button", { name: /^rang 5/ }).click();
    await expect(p.locator(".jc-dt")).toContainText("après 12 parties");
    await p.getByRole("button", { name: /^rang 14/ }).click();
    await expect(p.locator(".jc-dt")).toContainText("Armes épiques");
    await p.locator(".jc-t tbody button").first().click();
    await expect(p.locator(".jc-more")).toContainText("42 000 dégâts");
    await p.getByRole("button", { name: "Voir les 14 dernières" }).click();
    await expect(p.locator(".jc-t tbody tr")).toHaveCount(15);
    await shot(p, "4-fiche-ouverte");
  });

  await test.step("visible par la guilde : la liste, par rang, et la fiche", async () => {
    const m = mem.page;
    await m.goto(`/persos/${ids[1]}/jcj`);
    await expect(m.getByRole("heading", { name: "Garde de sang" })).toBeVisible();
    await m.getByRole("checkbox", { name: "Visible par la guilde" }).check();
    await expect(m.getByRole("checkbox", { name: "Visible par la guilde" })).toBeEnabled();
    await expect(m.getByRole("checkbox", { name: "Visible par la guilde" })).toBeChecked();
    expect(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "pas de défilement de côté sur téléphone").toBe(true);
    await shot(m, "5-telephone");
    await off.page.goto(url);
    await off.page.getByRole("checkbox", { name: "Visible par la guilde" }).check();
    await expect(off.page.locator(".jc-list li")).toHaveCount(2);
    await expect(off.page.locator(".jc-list li").first()).toContainText("Orval");
    await shot(off.page, "6-liste");
    await m.goto(url);
    await expect(m.locator(".jc-list li")).toHaveCount(2);
    await shot(m, "7-liste-telephone");
    await off.page.locator(".jc-list a").first().click();
    await off.page.getByRole("tab", { name: "JcJ" }).click();
    await expect(off.page.getByRole("heading", { name: "Garde de sang" })).toBeVisible();
    await expect(off.page.getByRole("checkbox", { name: "Visible par la guilde" })).toHaveCount(0);
  });

  await test.step("arrêter efface tout ; fermer remet tout le monde à zéro", async () => {
    const m = mem.page;
    await m.goto(url);
    await m.getByRole("button", { name: "Arrêter…" }).click();
    await m.getByRole("button", { name: "Arrêter et effacer" }).click();
    await expect(m.getByRole("button", { name: "Activer pour moi" })).toBeVisible();
    expect((await db.query("SELECT 1 FROM character_pvp_games WHERE character_id = $1", [ids[1]])).rowCount).toBe(0);
    await off.page.goto(url);
    await off.page.getByRole("button", { name: "Fermer pour la guilde…" }).click();
    await off.page.getByRole("button", { name: "Fermer et effacer" }).click();
    await expect(off.page.getByRole("button", { name: "Ouvrir à la guilde" })).toBeVisible();
    expect((await db.query("SELECT 1 FROM character_pvp WHERE character_id = $1", [ids[0]])).rowCount).toBe(0);
  });
  expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  await db.end();
});
