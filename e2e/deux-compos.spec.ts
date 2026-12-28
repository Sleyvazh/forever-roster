import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import pg from "pg";

/**
 * Raid « 2 × 10 » (28/12/2026, maquette-deux-compos-v3) : un raid à 20 devient deux compos sur une page d'inscription ; place
 * libre réservée, un export et un bilan par compo. Noms inventés.
 */
const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const PROFS = JSON.stringify({ prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 });
/** [nom, classe, spé, place « groupe:position » dans le raid à 20] */
const TEAM: [string, string, string, string][] = [
  ["Greta", "Warrior", "Protection", "1:1"], ["Sylve", "Priest", "Holy", "1:2"], ["Morvh", "Mage", "Frost", "1:3"], ["Isendra", "Shaman", "Restoration", "1:4"], ["Gorrak", "Warrior", "Protection", "1:5"],
  ["Nyssa", "Hunter", "Marksmanship", "2:1"], ["Vesper", "Rogue", "Combat", "2:2"], ["Tavish", "Warlock", "Affliction", "2:3"], ["Elwin", "Druid", "Restoration", "2:4"],
  ["Thalwen", "Druid", "Feral Bear", "3:1"], ["Hadrien", "Priest", "Holy", "3:2"], ["Lysandre", "Mage", "Fire", "3:3"], ["Sorcha", "Shaman", "Restoration", "3:4"], ["Kaelis", "Rogue", "Combat", "3:5"],
  ["Orlane", "Hunter", "Beast Mastery", "4:1"], ["Brindille", "Warlock", "Destruction", ""], ["Korrin", "Hunter", "Survival", ""],
];

function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
  page.on("console", m => { if (m.type() === "error" && !(m.location().url ?? "").includes("/icons/")) problems.push(`Console : ${m.text().slice(0, 200)}`); });
  return problems;
}

test("raid « 2 × 10 » : deux compos, place réservée, un export et un bilan par compo", async ({ browser }) => {
  test.setTimeout(120_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id", [`${name.toLowerCase()}-dc${stamp}@example.test`, name])).rows[0].id as string;
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Oublieux') RETURNING id")).rows[0].id as string;
  const raid = async (name: string, when: string, size: number, comps: number) => (await db.query(`INSERT INTO raids (group_id, name, scheduled_at, size, comps) VALUES ($1, $2, now() + interval '${when}', $3, $4) RETURNING id`, [group, name, size, comps])).rows[0].id as string;
  const [next, last] = [await raid("Barrow Deeps", "2 days", 20, 1), await raid("Barrow Deeps d'hier", "-1 day", 10, 2)];
  const ids = new Map<string, string>();
  let flo = "";
  for (const [i, [name, cls, spec]] of TEAM.entries()) {
    const u = await user(name);
    if (!i) flo = u;
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)", [group, u, i ? "member" : "owner"]);
    const c = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, level, professions) VALUES ($1, $2, 'Human', $3, $4, 60, $5) RETURNING id", [u, name, cls, spec, PROFS])).rows[0].id as string;
    ids.set(name, c);
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, c, u]);
    for (const r of [next, last]) await db.query("INSERT INTO raid_signups (raid_id, user_id, character_id, display_name, cls, spec, status) VALUES ($1, $2, $3, $4, $5, $6, 'present')", [r, u, c, name, cls, spec]);
  }
  const slots = TEAM.filter(x => x[3]).map(([name, , , at]) => ({ group: Number(at[0]), pos: Number(at[2]), characterId: ids.get(name) }));
  await db.query("UPDATE raids SET slots = $2 WHERE id = ANY($1)", [[next, last], JSON.stringify(slots)]);

  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')", [flo, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 }, colorScheme: "dark", locale: "fr-FR", deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  // Captures : icônes de classe et de rôle prises dans ICONS (jamais dans le dépôt)
  const IC = process.env.ICONS;
  if (IC) await ctx.route("**/icons/**", r => {
    const p = new URL(r.request().url()).pathname, k = /class\/([a-z]+)/.exec(p)?.[1], role = /roles\/(tank|heal|dps)/i.exec(p)?.[1];
    const f = k ? `${IC}/${{ warlock: "wlk", warrior: "war" }[k] ?? k.slice(0, 3)}.png` : role ? `${IC}/${role[0]!.toUpperCase()}.png` : "";
    return f && existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: "" });
  });
  const page = await ctx.newPage();
  const problems = watch(page);
  const shot = async (name: string) => { if (process.env.SHOTS) { await page.mouse.move(0, 0); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); } };
  const compo = (n: number) => page.getByRole("region", { name: `Compo ${n}`, exact: true });

  await test.step("un raid à 20 passe en 2 × 10 : les groupes 3 et 4 deviennent la compo 2", async () => {
    await page.goto(`/groups/${group}/raids/${next}/compo`);
    await expect(page.locator(".rgroup")).toHaveCount(4);
    await shot("0-vingt");
    await page.getByRole("tab", { name: "Réglages" }).click();
    await page.getByRole("group", { name: "Format du raid" }).getByRole("button", { name: "2 × 10" }).click();
    await expect(page.getByText("Deux raids de 10 avec la même page d'inscription")).toBeVisible();
    await page.getByRole("tab", { name: "Compo" }).click();
    await expect(page.locator(".rp-meta")).toContainText("2 × 10 joueurs");
    await expect(compo(1).getByRole("button", { name: "Compo 1, groupe 2, place 1 : Nyssa" })).toBeVisible();
    await expect(compo(2).getByRole("button", { name: "Compo 2, groupe 1, place 1 : Thalwen" })).toBeVisible();
    await expect(compo(2).getByRole("heading", { name: /Groupe 1/ })).toBeVisible();
    await expect(compo(1).locator(".cb-need")).toHaveText("Il manque 1 DPS");
  });

  await test.step("place libre réservée : classe, spé et note ; cachée quand quelqu'un la prend", async () => {
    await page.getByRole("button", { name: "Compo 1, groupe 2, place 5 : libre" }).click();
    const d = page.getByRole("dialog", { name: "Réserver la place" });
    await d.getByRole("button", { name: "Hunter" }).click();
    await d.getByRole("button", { name: "Survival" }).click();
    await d.getByLabel("Note").fill("si Korrin vient");
    await shot("1-reserver");
    await d.getByRole("button", { name: "Réserver", exact: true }).click();
    const held = page.getByRole("button", { name: /Compo 1, groupe 2, place 5 : libre, réservée/ });
    await expect(held).toContainText("Survival");
    await expect(compo(1).locator(".cb-need")).toHaveText("Il manque 1 DPS"); // ne compte pas comme un joueur
    await page.getByRole("button", { name: "Compo 2, groupe 2, place 2 : libre" }).click();
    await d.getByLabel("Note").fill("off-tank ou DPS");
    await d.getByRole("button", { name: "Réserver", exact: true }).click();
    await expect(page.getByRole("button", { name: /Compo 2, groupe 2, place 2 : libre, réservée/ })).toContainText("off-tank ou DPS");
    await shot("2-compo");
    // Korrin prend la place réservée, puis repart : la réservation revient
    await page.locator(".rp-bi .slot").filter({ hasText: "Korrin" }).click();
    await held.click();
    await expect(page.getByRole("button", { name: "Compo 1, groupe 2, place 5 : Korrin" })).toBeVisible();
    await expect(compo(1).locator(".cb-full")).toHaveText("Rôles au complet");
    await page.getByRole("button", { name: "Compo 1, groupe 2, place 5 : Korrin" }).hover();
    await page.getByRole("button", { name: "Retirer Korrin" }).click();
    await expect(held).toBeVisible();
  });

  await test.step("qui peut venir et couverture : une compo à la fois", async () => {
    await compo(2).getByRole("button", { name: "Voir qui peut venir" }).click();
    const ra = page.getByRole("region", { name: "Qui peut venir · Compo 2" });
    await expect(ra).toContainText("Brindille");
    await expect(ra).not.toContainText("Gorrak"); // placé dans la compo 1
    await shot("3-qui-peut-venir");
    await ra.getByRole("listitem").filter({ hasText: "Brindille" }).getByRole("button", { name: /Placer/ }).click();
    await expect(page.getByRole("button", { name: "Compo 2, groupe 2, place 2 : Brindille" })).toBeVisible();
    await ra.getByRole("button", { name: "Fermer" }).click();
    await compo(1).getByRole("button", { name: /^Couverture/ }).click();
    await expect(page.getByRole("region", { name: "Couverture · Compo 1" })).toContainText("Windfury Totem");
    await shot("4-couverture");
    await page.getByRole("region", { name: "Couverture · Compo 1" }).getByRole("button", { name: "Fermer" }).click();
  });

  await test.step("export : un texte par compo, groupes aux numéros du jeu", async () => {
    await page.getByText("Export pour le jeu").click();
    const box = page.locator("#ex-addon");
    await expect(box).toHaveValue(/;Barrow Deeps · compo 1\n/);
    await expect(box).toHaveValue(/M;Nyssa;HUNTER;DPS;Marksmanship;2;1;/);
    await expect(box).not.toHaveValue(/Thalwen/);
    await page.locator("details").filter({ has: box }).getByRole("button", { name: "Compo 2" }).click();
    await expect(box).toHaveValue(/M;Thalwen;DRUID;Tank;Feral Bear;1;1;/);
    await expect(box).not.toHaveValue(/Nyssa/);
    await shot("5-export");
  });

  await test.step("un bilan par compo : présence cochée d'après la compo", async () => {
    await page.goto(`/groups/${group}/raids/${last}/bilan`);
    const comps = page.locator(".pane").getByRole("group", { name: "Compo" });
    await comps.getByRole("button", { name: /Compo 2/ }).click();
    await page.getByRole("button", { name: "Noter la présence" }).click();
    const d = page.getByRole("dialog", { name: "Noter la présence" });
    await expect(d.getByRole("checkbox", { name: /Thalwen/ })).toBeChecked();
    await expect(d.getByRole("checkbox", { name: /Greta/ })).not.toBeChecked();
    await d.getByRole("button", { name: "Enregistrer · 6 présents" }).click();
    await expect(d).toHaveCount(0);
    const bilan = page.getByRole("region", { name: "Bilan du raid" });
    await expect(bilan.getByRole("row", { name: /Thalwen/ })).toContainText("Présent");
    await shot("6-bilan");
    await comps.getByRole("button", { name: /Compo 1/ }).click();
    await expect(bilan).not.toContainText("Thalwen");
  });

  if (process.env.SHOTS) {
    await page.goto(`/groups/${group}/raids/${next}/compo`);
    await expect(compo(1)).toBeVisible();
    await page.emulateMedia({ colorScheme: "light" }); await shot("7-clair"); await page.emulateMedia({ colorScheme: "dark" });
    for (const [w, n] of [[390, "8-telephone"], [820, "9-tablette"], [1100, "10-petit-ecran"], [1700, "11-grand-ecran"]] as const) { await page.setViewportSize({ width: w, height: 900 }); await shot(n); }
  }
  // Téléphone : rien ne dépasse de l'écran
  await page.goto(`/groups/${group}/raids/${next}/compo`);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(compo(2)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => { const r = document.querySelector(".raid")!.getBoundingClientRect().right; return [...document.querySelectorAll(".raid .slot")].filter(e => e.getBoundingClientRect().right > r + 1).length; })).toBe(0);
  expect(problems).toEqual([]);
  await db.end();
});
