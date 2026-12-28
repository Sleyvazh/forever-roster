import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

/** Liste de Softres.it (28/12/2026) : un officier colle l'export CSV, relie un nom mal écrit, puis retire la liste. Noms inventés. */
const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const PROFS = JSON.stringify({ prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 });
const [GIRDLE, RING] = [19137, 19138];
const CSV = ["Item,ItemId,From,Name,Class,Spec,Note,Plus,Date",
  `"Onslaught Girdle","${GIRDLE}","Ragnaros","Greta","Warrior","Protection","","0","2026-12-28"`, `"Band of Accuria","${RING}","Ragnaros","Greta","Warrior","Protection","","0","2026-12-28"`,
  `"Band of Accuria","${RING}","Ragnaros","Brindile","Rogue","Combat","","0","2026-12-28"`, `"Band of Accuria","${RING}","Ragnaros","Zog","Hunter","Survival","si dispo","0","2026-12-28"`].join("\n");

test("soft reserve : liste Softres.it collée, nom relié, puis retirée", async ({ browser }) => {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  await db.query(`INSERT INTO game_items (id, name, quality, item_level, req_level, class_id, subclass_id, inventory_type) VALUES (${GIRDLE}, 'Onslaught Girdle', 4, 78, 60, 4, 4, 6), (${RING}, 'Band of Accuria', 4, 78, 60, 4, 0, 11) ON CONFLICT DO NOTHING`);
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Oublieux') RETURNING id")).rows[0].id as string;
  const player = async (name: string, cls: string, spec: string, role: string) => {
    const u = (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id", [`${name.toLowerCase()}-sx${stamp}@example.test`, name])).rows[0].id as string;
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)", [group, u, role]);
    const c = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, level, professions) VALUES ($1, $2, 'Human', $3, $4, 60, $5) RETURNING id", [u, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, c, u]);
    return { u, c };
  };
  const greta = await player("Greta", "Warrior", "Protection", "owner"), brindille = await player("Brindille", "Rogue", "Combat", "member");
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, size, loot_mode) VALUES ($1, 'Barrow Deeps', now() + interval '2 days', 10, 'softres') RETURNING id", [group])).rows[0].id as string;
  await db.query("INSERT INTO soft_reserves (raid_id, character_id, user_id, item_id) VALUES ($1, $2, $3, $4)", [raid, brindille.c, brindille.u, GIRDLE]);
  const open = async (u: string, width = 1360) => {
    const token = randomBytes(32).toString("base64url");
    await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')", [u, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: "dark", locale: "fr-FR", deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
    await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
    const p = await ctx.newPage();
    p.on("pageerror", e => { throw e; });
    await p.goto(`/groups/${group}/raids/${raid}/butin`);
    return p;
  };
  const page = await open(greta.u);
  const shot = async (name: string, p = page) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
  const panel = page.getByRole("region", { name: "Soft reserve" });
  const row = (item: string) => panel.getByRole("row", { name: new RegExp(item) });
  await expect(row("Onslaught Girdle")).toContainText("Brindille");
  await shot("sx-1-avant");

  await panel.getByRole("button", { name: "Importer de Softres.it" }).click();
  const d = page.getByRole("dialog", { name: "Importer de Softres.it" });
  await d.getByRole("textbox").fill("eNqVkE1qwzAQha8SZm2DZMd27F1KoYtAKW2zKl2M5YkjIktGkkNC");
  await d.getByRole("button", { name: "Vérifier" }).click();
  await expect(d.getByRole("alert")).toContainText("prévu pour Gargul");
  await d.getByRole("textbox").fill(CSV);
  await d.getByRole("button", { name: "Vérifier" }).click();
  await expect(d.getByRole("status")).toHaveText("4 réservations · 3 joueurs · 2 dans la guilde · 1 de passage");
  // Nom approchant proposé, à vérifier ; inconnu : joueur de passage
  await expect(d.getByRole("combobox", { name: "Perso de Brindile" })).toHaveValue(brindille.c);
  await expect(d.getByRole("combobox", { name: "Perso de Zog" })).toHaveValue("");
  await shot("sx-2-verifier");
  await d.getByRole("button", { name: "Remplacer les réservations" }).click();
  await expect(d).toHaveCount(0);
  await expect(row("Band of Accuria")).toContainText("Greta");
  await expect(row("Band of Accuria")).toContainText("Brindille");
  await expect(row("Band of Accuria")).toContainText("Zog");
  await expect(panel).toContainText("4 réservations · 3 joueurs");
  await expect(panel.getByRole("button", { name: "Réserver un objet" })).toHaveCount(0);
  await shot("sx-3-apres");

  // Un membre, sur téléphone : la liste, sans les boutons d'officier
  const phone = await open(brindille.u, 390);
  await expect(phone.getByText("Pour ce raid, réserve sur Softres.it")).toBeVisible();
  await expect(phone.getByRole("button", { name: "Retirer la liste" })).toHaveCount(0);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await shot("sx-4-telephone", phone);

  await panel.getByRole("button", { name: "Retirer la liste" }).click();
  await panel.getByRole("button", { name: "Retirer", exact: true }).click();
  await expect(row("Onslaught Girdle")).toContainText("Brindille");
  await expect(panel.getByRole("button", { name: "Importer de Softres.it" })).toBeVisible();
  await db.end();
});
