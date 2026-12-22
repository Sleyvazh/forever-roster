import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { sealText } from "../packages/game-data/src/seal";

/**
 * Bilan rempli à la main (22/12/2026, maquette-butin-main) : raid passé sans bilan de l'addon ; un officier note la présence,
 * ajoute des objets un par un, colle une liste, modifie et supprime ; puis un bilan de l'addon arrive. Noms inventés.
 */
const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const PROFS = JSON.stringify({ prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 });
const [GIRDLE, RING, CLOAK] = [19137, 19138, 17102];

function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
  page.on("console", m => { if (m.type() === "error" && !(m.location().url ?? "").includes("/icons/")) problems.push(`Console : ${m.text().slice(0, 200)}`); });
  return problems;
}

test("raid sans addon : présence et butin notés à la main, puis bilan de l'addon reçu", async ({ browser }) => {
  test.setTimeout(120_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id", [`${name.toLowerCase()}-bm${stamp}@example.test`, name])).rows[0].id as string;
  const [flo, membre] = [await user("Flo"), await user("Brindille")];
  await db.query(`INSERT INTO game_items (id, name, quality, item_level, req_level, class_id, subclass_id, inventory_type) VALUES
    (${GIRDLE}, 'Onslaught Girdle', 4, 78, 60, 4, 4, 6), (${RING}, 'Band of Accuria', 4, 78, 60, 4, 0, 11), (${CLOAK}, 'Cloak of the Shrouded Mists', 4, 74, 60, 4, 1, 16) ON CONFLICT DO NOTHING`);
  await db.query("INSERT INTO loot_catalog (instance, boss, item_id) VALUES ('molten core', 'Ragnaros', $1), ('molten core', 'Ragnaros', $2), ('molten core', 'Ragnaros', $3) ON CONFLICT DO NOTHING", [GIRDLE, RING, CLOAK]);
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Oublieux') RETURNING id")).rows[0].id as string;
  await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')", [group, flo, membre]);
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, size, created_by) VALUES ($1, 'Molten Core', now() - interval '1 hour', 40, $2) RETURNING id, extract(epoch from scheduled_at)::int AS at", [group, flo])).rows[0] as { id: string; at: number };
  const char = async (u: string, name: string, cls: string, spec: string, signup: string | null) => {
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, level, professions) VALUES ($1, $2, 'Human', $3, $4, 60, $5) RETURNING id", [u, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, $4)", [group, id, u, !!signup]);
    if (signup) await db.query("INSERT INTO raid_signups (raid_id, user_id, character_id, display_name, cls, spec, status) VALUES ($1, $2, $3, $4, $5, $6, $7)", [raid.id, u, id, name, cls, spec, signup]);
    return id;
  };
  await char(flo, "Greta", "Warrior", "Fury", "present");
  await char(membre, "Vex", "Rogue", "Combat", "late");
  await char(membre, "Pikou", "Hunter", "Marksmanship", null);
  const session = async (u: string) => {
    const token = randomBytes(32).toString("base64url");
    await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')", [u, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
    await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
    return ctx.newPage();
  };
  const page = await session(flo);
  const problems = watch(page);
  const bilan = page.getByRole("region", { name: "Bilan du raid" });
  const row = (item: string) => bilan.getByRole("row", { name: new RegExp(item) });
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

  await test.step("présence : inscrits cochés d'avance, un perso venu sans s'inscrire", async () => {
    await page.goto(`/groups/${group}/raids/${raid.id}`);
    await page.getByRole("tab", { name: "Bilan" }).click(); // une heure après le début : l'onglet est là pour un officier
    await shot("1-vide");
    await bilan.getByRole("button", { name: "Noter la présence" }).click();
    const d = page.getByRole("dialog", { name: "Noter la présence" });
    await expect(d.getByRole("checkbox", { name: /Greta/ })).toBeChecked();
    await d.getByRole("checkbox", { name: /Vex/ }).uncheck();
    await d.getByRole("searchbox").fill("pik");
    await d.getByRole("checkbox", { name: /Pikou/ }).check();
    await shot("2-presence");
    await d.getByRole("button", { name: "Enregistrer · 2 présents" }).click();
    await expect(d).toHaveCount(0);
    await expect(bilan.getByRole("row", { name: /Pikou/ })).toContainText("Présent");
    await expect(bilan.getByRole("row", { name: /Vex/ })).toContainText("absent");
    await expect(bilan).toContainText("Rempli à la main par Flo");
  });

  await test.step("deux objets à la suite, dont un à un joueur de passage", async () => {
    await bilan.getByRole("button", { name: "Ajouter un objet" }).click();
    const d = page.getByRole("dialog", { name: "Ajouter un objet" });
    await d.getByLabel("Boss").selectOption("Ragnaros");
    await d.getByRole("radio", { name: "Onslaught Girdle" }).check();
    await d.getByRole("radio", { name: /Greta/ }).check();
    await d.getByRole("radio", { name: "BiS" }).check();
    await shot("3-ajouter");
    await d.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(d.getByRole("status")).toContainText("Onslaught Girdle → Greta : ajouté.");
    await expect(d.getByLabel("Boss")).toHaveValue("Ragnaros");
    await expect(d.getByRole("radio", { name: "Sans précision" })).toBeChecked();
    await d.getByRole("searchbox", { name: "Objet" }).fill("accuria");
    await d.getByRole("radio", { name: "Band of Accuria" }).check();
    await d.getByRole("searchbox", { name: "Reçu par" }).fill("Zorglub");
    await d.getByRole("radio", { name: /Zorglub/ }).check();
    await d.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(d.getByRole("status")).toContainText("Band of Accuria → Zorglub");
    await d.getByRole("button", { name: "Terminé" }).click();
    await expect(row("Onslaught Girdle")).toContainText("conseil · BiS");
    await expect(row("Onslaught Girdle")).toContainText("ajouté par Flo");
    await expect(row("Band of Accuria")).toContainText("joueur de passage · ne compte pas");
  });

  await test.step("liste collée : compris, inconnu et déjà noté", async () => {
    await bilan.getByRole("button", { name: "Coller une liste" }).click();
    const d = page.getByRole("dialog", { name: "Coller une liste" });
    await d.getByRole("textbox", { name: "Liste du butin" }).fill("Vex - Cloak of the Shrouded Mist - MS\nGreta - Onslaught Girdle - BiS\nGrumsh - Band of Accuria\nblabla");
    await d.getByRole("button", { name: "Vérifier" }).click();
    await expect(d.getByRole("checkbox")).toHaveCount(4);
    await expect(d.getByRole("listitem").nth(0)).toContainText("nom corrigé, vérifie");
    await expect(d.getByRole("listitem").nth(1)).toContainText("déjà noté pour ce joueur");
    await expect(d.getByRole("listitem").nth(2)).toContainText("pas dans la guilde");
    await expect(d.getByRole("checkbox").nth(3)).toBeDisabled();
    await shot("4-liste");
    await d.getByRole("button", { name: "Ajouter 1 objet" }).click();
    await expect(row("Shrouded Mists")).toContainText("jet · MS");
  });

  await test.step("modifier, supprimer avec confirmation", async () => {
    await row("Band of Accuria").getByRole("button", { name: "Modifier" }).click();
    const d = page.getByRole("dialog", { name: "Modifier l'objet" });
    await d.getByRole("searchbox", { name: "Reçu par" }).fill("pik");
    await d.getByRole("radio", { name: /Pikou/ }).check();
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(row("Band of Accuria")).toContainText("Pikou");
    await shot("5-rempli");
    await row("Band of Accuria").getByRole("button", { name: "Supprimer" }).click();
    await row("Band of Accuria").getByRole("button", { name: "Confirmer ?" }).click();
    await expect(row("Band of Accuria")).toHaveCount(0);
  });

  await test.step("Présence & butin compte la saisie ; un membre ne peut rien modifier", async () => {
    await page.goto(`/groups/${group}/raids/presence`);
    await expect(page.getByRole("row", { name: /Greta/ })).toContainText("1/1");
    await expect(page.getByRole("row", { name: /Greta/ })).toContainText("Onslaught Girdle");
    const other = await session(membre);
    await other.goto(`/groups/${group}/raids/${raid.id}/bilan`);
    const seen = other.getByRole("region", { name: "Bilan du raid" });
    await expect(seen).toContainText("Onslaught Girdle");
    await expect(seen.getByRole("button")).toHaveCount(0);
    await other.context().close();
  });

  await test.step("bilan de l'addon reçu ensuite : objets gardés, comptés une fois, présence de l'addon", async () => {
    const frb = sealText([`FRB;1;${raid.id};${raid.at};${raid.at + 3000};Vex;Molten Core`, `A;Greta;${raid.at};${raid.at + 3000};50`, `A;Vex;${raid.at};${raid.at + 3000};50`, `L;${GIRDLE};Greta;${raid.at + 100};Ragnaros`, "END;3"].join("\n"));
    await page.goto("/");
    await page.locator(".topnav").getByRole("link", { name: "Mes persos" }).click();
    await expect(page).toHaveURL(/persos|characters/);
    await page.evaluate(text => { const dt = new DataTransfer(); dt.setData("text/plain", text); document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true })); }, frb);
    const dialog = page.getByRole("dialog", { name: "Synchro" });
    await dialog.getByRole("button", { name: "Enregistrer le bilan" }).click();
    await expect(dialog).toContainText("enregistré");
    await page.goto(`/groups/${group}/raids/${raid.id}/bilan`);
    await expect(bilan).toContainText("Relevé par l'addon de Vex");
    await expect(row("Onslaught Girdle")).toHaveCount(1);
    await expect(row("Onslaught Girdle")).toContainText("conseil · BiS");
    await expect(row("Shrouded Mists")).toContainText("ajouté par Flo");
    await expect(bilan.getByRole("row", { name: /Vex.*Présent/ })).toHaveCount(1);
    await expect(bilan.getByRole("button", { name: "Modifier la présence" })).toHaveCount(0);
    await expect(bilan.getByRole("button", { name: "Ajouter un objet" })).toBeVisible();
  });

  expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  await db.end();
});
