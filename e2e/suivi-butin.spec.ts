import { expect, test as base, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { sealText } from "../packages/game-data/src/seal";

/**
 * Suivi du butin jusqu'au vrai receveur (19/12/2026, maquette 2) : le bilan montre les objets gardés par le maître du butin
 * (à remettre, en attente, gardé), un officier change le receveur d'un objet puis annule son changement ; le changement
 * compte dans Raids › Présence. Noms inventés.
 */
const test = base;
/** Erreurs JS et violations CSP de la page du test : relevées sur la page réellement utilisée (créée avec son cookie de session). */
function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
  page.on("console", m => {
    if (m.type() !== "error") return;
    if ((m.location().url ?? "").includes("/icons/")) return; // icônes du jeu absentes en test
    problems.push(`Console : ${m.text().slice(0, 200)}`);
  });
  return problems;
}

const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const PROFS = JSON.stringify({ prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 });

test("bilan : objet à remettre, puis receveur changé par un officier", async ({ browser }) => {
  test.setTimeout(120_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id",
    [`${name.toLowerCase()}-${stamp}@example.test`, name])).rows[0].id as string;
  const [flo, brindille] = [await user("Flo"), await user("Brindille")];
  await db.query(`INSERT INTO game_items (id, name, quality, item_level, req_level, class_id, subclass_id, inventory_type) VALUES
    (19865, 'Warblade of the Hakkari', 4, 66, 60, 2, 7, 21), (19863, 'Primalist''s Seal', 4, 65, 60, 4, 0, 11), (19862, 'Aegis of the Blood God', 4, 66, 60, 4, 6, 14) ON CONFLICT DO NOTHING`);
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Veilleurs') RETURNING id")).rows[0].id as string;
  await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')", [group, flo, brindille]);
  const char = async (u: string, name: string, cls: string, spec: string, main: boolean) => {
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, level, professions) VALUES ($1, $2, 'Human', $3, $4, 60, $5) RETURNING id", [u, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, $4)", [group, id, u, main]);
    return id;
  };
  await char(flo, "Thalion", "Paladin", "Holy", true);
  await char(brindille, "Pikou", "Hunter", "Marksmanship", true);
  await char(brindille, "Vex", "Rogue", "Combat", false);
  await char(brindille, "Ysalis", "Priest", "Holy", false);
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, size, created_by) VALUES ($1, 'Molten Core', now() - interval '30 minutes', 40, $2) RETURNING id", [group, flo])).rows[0];
  const at = (await db.query("SELECT extract(epoch from scheduled_at)::int AS at FROM raids WHERE id = $1", [raid.id])).rows[0].at as number;
  const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')", [flo, createHash("sha256").update(token).digest("hex"), csrf]);
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1360, height: 1000 } });
  await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  const page = await ctx.newPage();
  const problems = watch(page);

  await test.step("bilan relevé par l'addon, avec trois objets gardés par le maître du butin, collé en jeu", async () => {
    // Warblade : à remettre à Pikou (jet MS 87) ; Seal : en attente ; Aegis : vieux de plus de 2 h, donc gardé
    const frb = sealText([
      `FRB;1;${raid.id};${at - 4 * 3600};${at + 3600};Thalion;Molten Core`,
      `A;Thalion;${at - 600};${at + 3600};190`, `A;Pikou;${at - 600};${at + 3600};190`, `A;Vex;${at - 600};${at + 3600};190`,
      `L;19865;Thalion;${at - 300};Ragnaros;roll;;MS 87;hand;Pikou;`,
      `L;19863;Thalion;${at - 200};Ragnaros;;;;wait;;`,
      `L;19862;Thalion;${at - 3 * 3600};Lucifron;;;;wait;;`,
      "END;6",
    ].join("\n"));
    await page.goto("/");
    await page.locator(".topnav").getByRole("link", { name: "Mes persos" }).click();
    await page.evaluate(text => {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      (document.activeElement as HTMLElement | null)?.blur();
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
    }, frb);
    const dialog = page.getByRole("dialog", { name: "Synchro" });
    await dialog.getByRole("button", { name: "Enregistrer le bilan" }).click();
    await expect(dialog).toContainText("enregistré");
    await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
  });

  const bilan = page.getByRole("region", { name: "Bilan du raid" });
  const row = (item: string) => bilan.getByRole("row", { name: new RegExp(item) });

  await test.step("les trois états, chacun avec sa puce, et rien de compté pour le maître du butin", async () => {
    await page.goto(`/groups/${group}/raids/${raid.id}/bilan`);
    const hand = row("Warblade");
    await expect(hand).toContainText("à remettre à Pikou · jet MS 87");
    await expect(hand).toContainText("ne compte pas · à remettre");
    await expect(hand.getByRole("button", { name: "Ne pas compter" })).toHaveCount(0);
    await expect(row("Primalist")).toContainText("en attente · chez Thalion");
    await expect(row("Primalist")).toContainText("ne compte pas · en attente");
    await expect(row("Aegis")).toContainText("gardé par le maître du butin");
    await expect(row("Aegis")).toContainText("ne compte pas · gardé");
    await expect(row("Aegis").getByRole("button", { name: "Changer le receveur" })).toBeVisible();
  });

  await test.step("« Changer le receveur » : le gagnant prévu d'abord, puis Pikou prend l'objet", async () => {
    await row("Warblade").getByRole("button", { name: "Changer le receveur" }).click();
    const dialog = page.getByRole("dialog", { name: "Changer le receveur" });
    await expect(dialog).toContainText("Warblade of the Hakkari · Ragnaros");
    await expect(dialog).toContainText("Noté pour Thalion, à remettre à Pikou (jet MS 87).");
    const opts = dialog.locator(".gd-opt");
    await expect(opts.first()).toContainText("Pikou");
    await expect(opts.first()).toContainText("prévu par le maître du butin · prend l'attribution : jet MS 87");
    // Objet gardé : le maître du butin qui le garde reste dans la liste (il peut l'avoir gardé comme vrai butin)
    await expect(opts.nth(1)).toContainText("Thalion");
    await expect(opts.nth(1)).toContainText("présent au raid · compte avec « maître du butin », sans catégorie");
    await expect(opts.nth(2)).toContainText("Vex");
    await expect(opts.nth(2)).toContainText("présent au raid · compte avec « maître du butin », sans catégorie");
    await expect(dialog.getByLabel("Ysalis")).toHaveCount(0); // pas au raid : seulement par la recherche
    await dialog.getByRole("searchbox").fill("ysa");
    await expect(opts.filter({ hasText: "Ysalis" })).toContainText("pas au raid");
    await dialog.getByRole("searchbox").fill("");
    await expect(dialog.getByRole("button", { name: "Changer", exact: true })).toBeDisabled();
    await dialog.getByLabel("Pikou").check();
    await dialog.getByRole("button", { name: "Changer", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const hand = row("Warblade");
    await expect(hand).toContainText(/changé par Flo · avant : Thalion/);
    await expect(hand).toContainText("Pikou");
    await expect(hand).not.toContainText("à remettre");
    await expect(hand.getByRole("button", { name: "Annuler le changement" })).toBeVisible();
  });

  await test.step("Raids › Présence : Pikou a 1 objet reçu", async () => {
    await page.goto(`/groups/${group}/raids/presence`);
    await expect(page.getByRole("row", { name: /Pikou.*Warblade of the Hakkari/ })).toBeVisible();
    await expect(page.getByRole("row", { name: /Pikou/ }).locator("td.r .num")).toHaveText("1");
  });

  await test.step("« Annuler le changement » remet l'objet à remettre", async () => {
    await page.goto(`/groups/${group}/raids/${raid.id}/bilan`);
    await row("Warblade").getByRole("button", { name: "Annuler le changement" }).click();
    await expect(row("Warblade")).toContainText("à remettre à Pikou · jet MS 87");
    await expect(row("Warblade")).not.toContainText("changé par");
  });
  expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  await db.end();
});
