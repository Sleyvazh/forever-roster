import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

/**
 * Fiche d'équipement (refonte du 24/12) : Équipé et Objectif BiS dans le même cadre, détail d'un emplacement au centre, « Où
 * aller », enchantements, avis sur les effets ; et le module BiS (toucher, proposition, classement, poids avec import Pawn)
 * pour un Druide Feral Félin Tauren. Objets réels de Forever (base de Flo, 24/11).
 * Captures : SHOTS_DIR=/chemin npx playwright test bis
 */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
    page.on("console", m => {
      if (m.type() !== "error") return;
      if ((m.location().url ?? "").includes("/icons/")) return; // icônes du jeu absentes en test
      if ((m.location().url ?? "").includes("/effects/")) return; // échec d'enregistrement provoqué exprès
      problems.push(`Console : ${m.text().slice(0, 200)}`);
    });
    await use(page);
    expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  },
});

const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const PROFS = JSON.stringify({ prof1: { name: "Leatherworking", skill: 300 }, prof2: { name: "Skinning", skill: 300 }, cooking: 0, fishing: 0, firstAid: 0 });
const ITEMS_HASH = 0x919be54e;
/** Hand of Justice : le bijou à effet porté. */
const HAND = 11815;
const shot = async (page: Page, name: string, el?: string) => {
  if (!process.env.SHOTS_DIR) return;
  await (el ? page.locator(el).first() : page).screenshot({ path: path.join(process.env.SHOTS_DIR, name), ...(el ? {} : { fullPage: true }) });
};

/** Compte, session, objets réels et Druide Feral Félin Tauren (Nature's Reach 2/2) ; renvoie l'identifiant du perso. */
async function feralCat(context: BrowserContext, opts: { siteAdmin?: boolean; guild?: boolean; spec?: string; head?: string } = {}): Promise<string> {
  // Compte et session créés en base : la suite entière ne dépasse pas la limite de 20 connexions par quart d'heure
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const email = `tournicoti-${Date.now()}@example.test`;
  const me = (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), '$argon2id$v=19$m=19456,t=2,p=1$aW5jb25udQ$aW5jb25udWluY29ubnVpbmNvbm51', 'Tournicoti') RETURNING id", [email])).rows[0].id as string;
  if (opts.siteAdmin) await db.query("UPDATE users SET site_admin = true WHERE id = $1", [me]);
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [me, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  await context.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);

  // Objets réels (stats de Forever), vus en jeu ou non ; Nature's Reach 2/2 relevé par l'addon
  const items = JSON.parse(readFileSync(path.resolve("e2e/fixtures/bis-items.json"), "utf8")) as any[];
  for (const i of items) {
    await db.query(`INSERT INTO game_items (id, name, quality, item_level, req_level, class_id, subclass_id, inventory_type, kind, origin, details)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'forever', $10) ON CONFLICT (id) DO UPDATE SET details = EXCLUDED.details`,
    [i.id, i.name, i.quality, i.item_level, i.req_level, i.class_id, i.subclass_id, i.inventory_type, i.kind, JSON.stringify(i.details)]);
    if (i.seen) await db.query(`INSERT INTO game_hotfixes (table_hash, row_id, push, data, build) VALUES ($1, $2, 1, '\\x01', 71037) ON CONFLICT DO NOTHING`, [ITEMS_HASH, i.id]);
  }
  await db.query(`INSERT INTO game_talents (id, cls, tree, tier, col, link_index, max_rank, name, spell_id) VALUES (990001, 'Druid', 0, 1, 1, 3, 2, 'Nature''s Reach', 16819)
    ON CONFLICT DO NOTHING`);
  const char = (await db.query(`INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions, gear, talent_nodes)
    VALUES ($1, 'Tournicoti', 'Tauren', 'Druid', $5, 'Feral Bear', 60, $2, $3, $4) RETURNING id`,
  [me, PROFS, JSON.stringify({ Head: { cur: "Mask of the Unforgiven", curId: 13404, q: 3, ...(opts.head ? { bis: opts.head, bisId: items.find(i => i.name === opts.head).id, bisQ: 4 } : {}) }, "Trinket 2": { cur: "Hand of Justice", curId: 11815, q: 3 } }),
    JSON.stringify([{ id: 990001, rank: 2, max: 2, x: 0, y: 0, spell: 16819, sub: 0, tree: 0 }]), opts.spec ?? "Feral Cat"])).rows[0].id as string;
  if (opts.guild) {
    // Guilde avec un deuxième membre, qui juge Hand of Justice utile au Félin
    const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Griffes') RETURNING id")).rows[0].id as string;
    const other = (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), '$argon2id$v=19$m=19456,t=2,p=1$aW5jb25udQ$aW5jb25udWluY29ubnVpbmNvbm51', 'Griffon') RETURNING id", [`griffon-${Date.now()}@example.test`])).rows[0].id as string;
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')", [group, me, other]);
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, char, me]);
    await db.query("INSERT INTO bis_effect_ratings (user_id, profile, item_id, rating) VALUES ($1, 'druid-feral-cat', $2, 1)", [other, HAND]);
  }
  await db.end();

  return char;
}

/** Place et taille du cadre et de chaque emplacement, arrondies au pixel, par rapport au haut de la page. */
const boxes = (page: Page) => page.evaluate(() => Object.fromEntries(
  [".panel.fi", ".mp-list", ".gs-top", ".gs-strip", ".doll", ".gmid", ...[...document.querySelectorAll<HTMLElement>(".gslot")].map(e => `.gslot[data-slot="${e.dataset.slot}"]`)]
    .map(q => { const b = document.querySelector(q)!.getBoundingClientRect(); return [q, [b.left, b.top + scrollY, b.width, q === ".panel.fi" || q === ".mp-list" ? 0 : b.height].map(Math.round)]; })));
const slot = (page: Page, s: string) => page.locator(`.gslot[data-slot='${s}']`);
const goBis = (page: Page) => page.getByRole("group", { name: "Vue" }).getByRole("button", { name: "Objectif BiS" }).click();

test("fiche : le même cadre dans les deux vues, au pixel près", async ({ page, context }) => {
  const char = await feralCat(context, { guild: true });
  for (const [width, height] of [[1600, 1000], [1280, 800], [1024, 800], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/persos/${char}/equipement`);
    await expect(slot(page, "Head")).toContainText("Mask of the Unforgiven");
    await expect(page.locator(".gm-tot")).not.toContainText("…");
    const cur = await boxes(page);
    await goBis(page);
    await expect(page.locator(".gs-strip")).toContainText("Toucher, boss de raid");
    expect(await boxes(page), `à ${width} px, rien ne bouge en changeant de vue`).toEqual(cur);
    expect(cur[".gslot[data-slot=\"Head\"]"]![3]).toBe(56);
    if (width >= 1280) expect(cur[".gmid"]!.slice(2)).toEqual([320, 490]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} px : rien ne déborde`).toBeLessThanOrEqual(width);
    // Un détail ouvert ne déplace rien non plus (au-dessus de 820 px de fiche, il est au centre)
    if (width >= 1280) {
      await slot(page, "Trinket 2").click();
      await expect(page.getByRole("complementary", { name: "Détail : Bijou 2" })).toBeVisible();
      expect(await boxes(page)).toEqual(cur);
    }
  }
});

test("BiS du Félin : toucher, proposition, détail, où aller, classement et poids", async ({ page, context }) => {
  const char = await feralCat(context, { head: "Feralheart Cap" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/persos/${char}/equipement`);
  // Vue Équipé : l'objet porté et, au centre, les scores
  await expect(slot(page, "Head")).toContainText("Tête · niv. 57");
  await expect(page.locator(".gmid")).toContainText("Ton équipement");
  await shot(page, "fiche-equipe.png");
  await goBis(page);

  // Bandeau : 4 % de talents, cap de 8 % contre un boss de raid
  const strip = page.locator(".gs-strip");
  await expect(strip).toContainText("4 / 8 %");
  await expect(strip).toContainText("il manque 4 %");
  await expect(strip).toContainText("Nature's Reach 2/2");
  // Rien de visé : l'objet porté en pointillés
  await expect(slot(page, "Trinket 2")).toHaveClass(/nogoal/);
  await expect(slot(page, "Trinket 2")).toContainText("Pas d'objectif : à choisir");

  // Proposer la BiS : aperçu, puis Appliquer. Sans avis, aucun objet à effet
  await page.getByRole("button", { name: "Proposer la BiS" }).click();
  const dlg = page.getByRole("dialog", { name: "Proposer la BiS" });
  await expect(dlg).toContainText("Timbermaw Tunic");
  // Expertise écrite en toutes lettres par un site externe (« Reduces chance to be Dodged or Parried… ») : chiffrée, donc proposée
  const head = dlg.getByRole("listitem").filter({ hasText: "Thaloruun, Crown of the Wild King" });
  await expect(head).toContainText("remplace Feralheart Cap");
  await expect(dlg).not.toContainText("Guise of the Devourer"); // jamais vu, sans provenance
  await expect(dlg).not.toContainText("Marshal's Leather Leggings"); // Alliance
  await expect(dlg).not.toContainText("Hand of Justice"); // effet pas encore jugé
  await shot(page, "bis-proposer.png", "dialog");
  // Garder mon objectif : la ligne se décoche
  await head.getByRole("checkbox").uncheck();
  await dlg.getByRole("button", { name: /^Appliquer \d+ changements$/ }).click();
  await expect(dlg).toHaveCount(0);

  // Chaque emplacement : où trouver l'objet, et ce qu'il apporte
  await expect(slot(page, "Back")).toContainText("Stratholme · Baron Rivendare");
  await expect(slot(page, "Back").locator(".gend")).toHaveText(/^\+\d+$/);
  await expect(slot(page, "Legs")).toContainText("JcJ · rang 12");
  await expect(page.locator(".gmid")).toContainText(/À gagner\s*\+/);
  // Main gauche : prise par l'arme à deux mains de l'objectif
  await expect(slot(page, "Off Hand")).toContainText("Prise par l'arme à deux mains");
  // Set sous les emplacements de gauche
  await expect(page.locator(".gs-sets")).toContainText("Feralheart Raiment");
  await expect(page.locator(".gs-sets")).toContainText(/Prochain bonus \(\d\)/);
  await shot(page, "fiche-bis.png");

  // Détail au centre : provenance entière, objet remplacé, enchantement, bonus de set un par un
  const detail = page.locator(".gmid");
  await slot(page, "Head").click();
  await expect(slot(page, "Head")).toHaveAttribute("aria-expanded", "true");
  await expect(detail).toContainText("Feralheart Cap");
  await expect(detail).toContainText("Saving the Best for Last");
  await expect(detail).toContainText(/À la place de\s*Mask of the Unforgiven · score [\d,]+ → [\d,]+ \(\+\d+\)/);
  await expect(detail).toContainText("Lesser Arcanum of Voracity");
  await expect(detail).toContainText(/\+40 Attack Power\. \+40\s*encore \d pièces/);
  await shot(page, "fiche-detail.png");
  // Marquer comme obtenu, puis revenir en arrière
  await detail.getByRole("button", { name: "Marquer comme obtenu" }).click();
  await expect(slot(page, "Head")).toContainText("Tête · obtenu");
  await expect(detail).toContainText("✓ Obtenu");
  await expect(slot(page, "Head").locator(".gend")).toHaveCount(0);
  await detail.getByRole("button", { name: "Pas encore obtenu" }).click();
  await expect(slot(page, "Head").locator(".gend")).toHaveCount(1);
  // Le détail suit la vue ; Échap le ferme et rend le focus à l'emplacement
  await page.getByRole("button", { name: "Équipé", exact: true }).click();
  await expect(detail).toContainText("Mask of the Unforgiven");
  await expect(detail).toContainText(/Ton objectif\s*Feralheart Cap/);
  await detail.getByRole("button", { name: "Voir l'objectif BiS" }).click();
  await expect(detail).toContainText("Feralheart Cap");
  await page.keyboard.press("Escape");
  await expect(slot(page, "Head")).toHaveAttribute("aria-expanded", "false");
  await expect(slot(page, "Head")).toBeFocused();
  await expect(detail).toContainText("Score de la BiS");

  // Bijou 2 : en faire l'objectif
  await slot(page, "Trinket 2").click();
  await detail.getByRole("button", { name: "En faire l'objectif" }).click();
  await expect(slot(page, "Trinket 2")).not.toHaveClass(/nogoal/);
  await expect(slot(page, "Trinket 2")).toContainText("Bijou 2 · obtenu");
  await detail.getByRole("button", { name: "Fermer le détail" }).click();

  // Où aller : les objets qui manquent, par lieu ; un clic ouvre leur détail
  const more = page.getByRole("region", { name: "Où aller et enchantements" });
  const strat = more.locator(".gs-cards > li", { hasText: "Stratholme" });
  await expect(strat).toContainText("Cape of the Black Baron · Baron Rivendare");
  await expect(more.locator(".gs-cards > li", { hasText: "JcJ" })).toContainText("rang 12");
  await expect(more).not.toContainText("Hand of Justice"); // déjà obtenu
  await strat.getByRole("button", { name: "Cape of the Black Baron" }).click();
  await expect(page.getByRole("complementary", { name: "Détail : Dos" })).toContainText("Stratholme · Baron Rivendare");
  await more.getByRole("button", { name: /^Enchantements/ }).click();
  await expect(more.locator(".gs-cards > li", { hasText: "Poignets" })).toContainText("Agilité supérieure (+9)");
  await expect(more.getByRole("group", { name: "Liste de courses" })).toBeVisible();
  await shot(page, "fiche-enchantements.png");

  // Réglages : cible, puis les poids avec l'import d'une chaîne Pawn
  await page.getByRole("button", { name: "Réglages" }).click();
  const set = page.getByRole("group", { name: "Réglages de la BiS" });
  await set.getByRole("button", { name: /^Donjon/ }).click();
  await expect(strip).toContainText("Toucher, boss de donjon");
  await set.getByRole("button", { name: /^Boss de raid/ }).click();
  await shot(page, "fiche-reglages.png");
  await set.getByRole("button", { name: "Poids : défaut" }).click();
  const wd = page.getByRole("dialog", { name: /Poids/ });
  await expect(wd).toContainText("Poids par défaut : WowSims Forever, Félin");
  await wd.getByLabel("Importer depuis un site de simulation").fill('( Pawn: v1: "Feral sim": Class=Druid, Strength=2.2, Agility=2.1, HitPercent=19.5 )');
  await wd.getByRole("button", { name: "Importer" }).click();
  await expect(wd.getByRole("status")).toContainText("3 caractéristiques reconnues");
  await wd.getByRole("button", { name: "Enregistrer mes poids" }).click();
  await expect(wd.getByRole("status")).toContainText("Poids enregistrés");
  await shot(page, "bis-poids.png", "dialog");
  await page.keyboard.press("Escape");
  await expect(set.getByRole("button", { name: "Poids : les miens" })).toBeVisible();

  // Téléphone : rien ne déborde, le détail s'ouvre en fenêtre plein écran, et la fenêtre de choix par-dessus
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await goBis(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "fiche-tel.png");
  await slot(page, "Legs").click();
  const sheet = page.getByRole("dialog", { name: "Jambes" });
  await expect(sheet).toContainText("JcJ · rang 12");
  expect(await sheet.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
  await shot(page, "fiche-tel-detail.png", "dialog");
  await sheet.getByRole("button", { name: "Changer d'objectif" }).click();
  await expect(sheet.getByRole("button", { name: "Classement BiS" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet.getByRole("button", { name: "Changer d'objectif" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});

test("objets à effet : mon avis entre dans le score, celui de la guilde s'affiche", async ({ page, context }) => {
  const char = await feralCat(context, { guild: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/persos/${char}/equipement`);
  await goBis(page);
  await slot(page, "Trinket 2").click();
  const detail = page.locator(".gmid");
  const rate = detail.getByRole("group", { name: "L'effet de Hand of Justice, pour toi" });
  await expect(detail).toContainText("Guilde : 1 Feral Cat sur 1 le trouve utile");
  await expect(detail).toContainText("Ton avis compte dans ton score");
  await rate.getByRole("button", { name: "Utile", exact: true }).click();
  await expect(rate.getByRole("button", { name: "Utile", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(detail).toContainText(/Ton score : [\d,]+ \+ 20 = [\d,]+/);
  await expect(detail).toContainText("Guilde : 2 Feral Cat sur 2 le trouvent utile");
  await shot(page, "fiche-avis.png");

  // Jugé utile : la proposition peut le prendre
  await page.getByRole("button", { name: "Proposer la BiS" }).click();
  const dlg = page.getByRole("dialog", { name: "Proposer la BiS" });
  await expect(dlg).toContainText("Hand of Justice");
  await expect(dlg).not.toContainText("Behemoth Bones");
  await dlg.getByRole("button", { name: "Annuler" }).click();

  // Fenêtre de choix : une seule liste, l'effet à son rang ; juger ne choisit pas l'objet et reclasse la liste
  await detail.getByRole("button", { name: "Choisir un objectif" }).click();
  const chooser = page.getByRole("dialog", { name: "Bijou 2" });
  await expect(chooser.getByRole("button", { name: "Classement BiS" })).toHaveAttribute("aria-pressed", "true");
  await expect(chooser.getByText("À effet · non chiffré")).toHaveCount(0);
  const names = chooser.locator(".ic-row.bis .ic-name > span:first-child");
  await expect(names.first()).toHaveText("1. Behemoth Bones");
  const hand = chooser.locator(".ic-bisli", { hasText: "Hand of Justice" });
  await hand.getByRole("button", { name: "Très utile" }).click();
  await expect(names.first()).toHaveText("1. Hand of Justice");
  await expect(chooser).toBeVisible();
  await expect(chooser.locator(".ic-bisli", { hasText: "Behemoth Bones" })).toContainText("Guilde : pas encore d'avis");
  await shot(page, "choix-effets.png", "dialog");

  // Échec d'enregistrement : l'avis d'avant revient, et c'est dit
  await page.route("**/api/bis/druid-feral-cat/effects/*", route => route.fulfill({ status: 503, json: { error: "Serveur occupé" } }));
  await hand.getByRole("button", { name: "Ignorer" }).click();
  await expect(chooser.getByRole("alert")).toContainText("Avis non enregistré");
  await expect(hand.getByRole("button", { name: "Très utile" })).toHaveAttribute("aria-pressed", "true");
  await page.unroute("**/api/bis/druid-feral-cat/effects/*");
  // Un clic sur son avis le retire ; la page rechargée s'en souvient
  await hand.getByRole("button", { name: "Très utile" }).click();
  await expect(names.first()).toHaveText("1. Behemoth Bones");
  await page.keyboard.press("Escape");
  await page.reload();
  await goBis(page);
  await slot(page, "Trinket 2").click();
  await expect(detail).toContainText("Guilde : 1 Feral Cat sur 1 le trouve utile");
});

test("vue Objectif BiS en anglais, et objectif saisi à la main dans « Où aller »", async ({ page, context }) => {
  const char = await feralCat(context, { guild: true });
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query("UPDATE characters SET gear = gear || $2::jsonb WHERE id = $1", [char, JSON.stringify({ Neck: { bis: "Collier rêvé" }, "Trinket 2": { bis: "Hand of Justice", bisId: HAND, bisQ: 3 } })]);
  await db.end();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/persos/${char}/equipement`);
  await goBis(page);
  const unknown = page.getByRole("region", { name: "Où aller et enchantements" }).locator(".gs-cards > li", { hasText: "Provenance inconnue" });
  await expect(unknown).toContainText("Collier rêvé · Cou");
  // Effet visé, pas encore jugé : « effet » à la place du gain
  await expect(slot(page, "Trinket 2").locator(".gend")).toHaveText("effet");
  await context.addCookies([{ name: "fr-lang", value: "en", url: "http://localhost:4173" }]);
  await page.reload();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "BiS goal" }).click();
  await expect(page.locator(".gs-strip")).toContainText("Hit, raid boss");
  await expect(page.getByRole("region", { name: "Where to go and enchants" })).toContainText("Unknown source");
  await slot(page, "Trinket 2").click();
  await expect(page.locator(".gmid")).toContainText("Guild: 1 of 1 Feral Cat finds it useful");
  await shot(page, "fiche-anglais.png");
});

test("autre spé : cap des sorts, origine des poids ; un soigneur n'a pas de toucher", async ({ page, context }) => {
  const char = await feralCat(context, { spec: "Balance" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/persos/${char}/equipement`);
  await goBis(page);
  const strip = page.locator(".gs-strip");
  await expect(strip).toContainText("4 / 17 %");
  await expect(page.getByRole("region", { name: "Où aller et enchantements" })).toContainText("Choisis d'abord un objectif");
  await expect(strip).toContainText("Nature's Reach 2/2");
  await page.getByRole("button", { name: "Réglages" }).click();
  const set = page.getByRole("group", { name: "Réglages de la BiS" });
  await expect(set.getByRole("button", { name: "Boss de raid · 17 %" })).toBeVisible();
  await expect(set.getByRole("button", { name: "Donjon · 6 %" })).toBeVisible();
  // Poids : d'où ils viennent, ceux qui comptent pour la spé, les autres à la demande
  await set.getByRole("button", { name: "Poids : défaut" }).click();
  const wd = page.getByRole("dialog", { name: /Poids/ });
  await expect(wd).toContainText("Poids par défaut : WowSims Forever, Équilibre, avant raid (27 décembre 2026).");
  await expect(wd.getByRole("row", { name: /Dégâts des Arcanes/ })).toContainText("0,62");
  await expect(wd.getByRole("row", { name: /^Armure/ })).toHaveCount(0);
  await shot(page, "bis-poids-equilibre.png", "dialog");
  await wd.getByRole("button", { name: "Voir toutes les caractéristiques" }).click();
  await expect(wd.getByRole("row", { name: /^Armure/ })).toBeVisible();
  await page.keyboard.press("Escape");
  // Montage : d'autres poids, et le cap de donjon imposé à plusieurs cibles ; gardé au rechargement
  const build = set.getByLabel("Montage");
  await expect(build).toHaveValue("default");
  await build.selectOption({ label: "Plusieurs cibles (donjon)" });
  await expect(strip).toContainText("4 / 6 %");
  await expect(set.getByRole("button", { name: "Boss de raid · 17 %" })).toBeDisabled();
  await shot(page, "fiche-montage.png");
  await page.reload();
  await goBis(page);
  await page.getByRole("button", { name: "Réglages" }).click();
  await expect(build).toHaveValue("aoe");
  await set.getByRole("button", { name: "Poids : défaut" }).click();
  await expect(wd).toContainText("GearSetImprover-Forever, 4 cibles de niveau 62");
  await expect(wd.getByRole("row", { name: /Dégâts des Arcanes/ })).toContainText("0,26");
  await page.keyboard.press("Escape");
  await build.selectOption({ label: "Une cible" });
  await expect(strip).toContainText("4 / 17 %");

  // Soigneur : ni bandeau du toucher, ni cible
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query("UPDATE characters SET spec1 = 'Restoration' WHERE id = $1", [char]);
  await db.end();
  await page.reload();
  await expect(slot(page, "Head")).toContainText("Mask of the Unforgiven");
  const cur = await boxes(page);
  await goBis(page);
  await expect(strip).toContainText("BiS obtenus");
  expect(await boxes(page)).toEqual(cur);
  await page.getByRole("button", { name: "Réglages" }).click();
  await expect(set).not.toContainText("Boss de raid");
  await expect(set).not.toContainText("Et si…");
  await expect(set.getByLabel("Montage").locator("option")).toHaveText(["Équilibré", "À court de mana", "Mana à volonté"]);
  await expect(set.getByRole("button", { name: "Poids : défaut" })).toBeVisible();
  await page.getByRole("button", { name: "Proposer la BiS" }).click();
  await expect(page.getByRole("dialog", { name: "Proposer la BiS" })).toBeVisible();
});

test("perso sans spé : même cadre, sans toucher ni gain", async ({ page, context }) => {
  const char = await feralCat(context, { spec: "" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/persos/${char}/equipement`);
  await expect(slot(page, "Head")).toContainText("Mask of the Unforgiven");
  const cur = await boxes(page);
  await goBis(page);
  await expect(slot(page, "Head")).toContainText("Pas d'objectif");
  expect(await boxes(page)).toEqual(cur);
  await expect(page.locator(".gs-strip")).toContainText("BiS obtenus");
  await expect(page.getByRole("button", { name: "Proposer la BiS" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Où aller et enchantements" })).toHaveCount(0);
  await slot(page, "Head").click();
  await page.locator(".gmid").getByRole("button", { name: "Choisir un objectif" }).click();
  const chooser = page.getByRole("dialog", { name: "Tête" });
  await chooser.getByRole("button", { name: /^Eye of Rend/ }).click();
  await expect(slot(page, "Head")).toContainText("Eye of Rend");
  await expect(slot(page, "Head")).toContainText("Tête · niv. 63");
});

test("objet à confirmer : étiquette et infobulle", async ({ page, context }) => {
  // Admin du site : « Marquer non obtenable » n'est pas proposé pour cet objet (il n'est dans aucune base)
  const char = await feralCat(context, { siteAdmin: true });
  // Un casque que seul un site externe connaît (raid-items-web.ts) : ajouté à la réponse réelle du site
  const NOTE = "Stats et provenance lues sur CoachCarry, pas encore vues en jeu.";
  await page.route("**/api/bis/druid-feral-cat/items", async route => {
    const res = await route.fetch();
    const body = await res.json() as { items: { name: string; details: object }[] };
    const cap = body.items.find(i => i.name === "Feralheart Cap")!;
    const helm = {
      ...cap, id: 990101, name: "Crown of the Crescent Hunt", seen: false, details: { ...cap.details, set: undefined, stats: [[3, 60], [4, 40], [7, 30]] },
      source: { kind: "raid", where: "Hyjal Summit", npc: "Bandalar", from: "seed" }, web: { site: "CoachCarry", ref: "https://example.test/crown" },
    };
    await route.fulfill({ response: res, json: { ...body, items: [...body.items, helm] } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/persos/${char}/equipement`);
  await goBis(page);
  await page.getByRole("button", { name: "Proposer la BiS" }).click();
  const dlg = page.getByRole("dialog", { name: "Proposer la BiS" });
  await expect(dlg).toContainText("Crown of the Crescent Hunt");
  await dlg.getByRole("button", { name: /^Appliquer \d+ changements$/ }).click();

  // Emplacement Tête : la provenance ; dans le détail, « À confirmer » avec son explication
  const head = slot(page, "Head");
  await expect(head).toContainText("Hyjal Summit · Bandalar");
  await head.click();
  await expect(page.locator(".gmid")).toContainText("À confirmer");
  await expect(page.locator(".gmid")).toContainText(NOTE);
  await shot(page, "bis-a-confirmer.png", ".gmid");

  // Fenêtre de choix : étiquette sur la ligne, et l'infobulle de l'objet commence par la même phrase
  await page.locator(".gmid").getByRole("button", { name: "Changer d'objectif" }).click();
  const row = page.getByRole("dialog").locator(".ic-row.bis", { hasText: "Crown of the Crescent Hunt" });
  await expect(row.locator(".tag.warn")).toHaveText("⚠ À confirmer");
  const li = page.locator(".ic-bisli", { hasText: "Crown of the Crescent Hunt" });
  await expect(li).toHaveCount(1);
  await expect(li.getByRole("button", { name: "Marquer non obtenable" })).toHaveCount(0);
  await expect(page.locator(".ic-bisli", { hasText: "Feralheart Cap" }).getByRole("button", { name: "Marquer non obtenable" })).toHaveCount(1);
  await row.hover();
  await expect(page.getByRole("tooltip")).toContainText(NOTE);
  await shot(page, "bis-a-confirmer-choix.png", "dialog");
});

test("set réservé à une autre classe : absent du classement et de « Tous les objets »", async ({ page, context }) => {
  const char = await feralCat(context);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(`INSERT INTO game_items (id, name, quality, item_level, req_level, class_id, subclass_id, inventory_type, kind, origin, details) VALUES
    (280876, 'Grimstitch Hood', 4, 66, 60, 4, 2, 1, 'Armor · Leather', 'forever', '{"classes": 8, "stats": [[3, 40]]}'),
    (281003, 'Grovekeeper Helm', 4, 66, 60, 4, 2, 1, 'Armor · Leather', 'forever', '{"classes": 1024, "stats": [[3, 30]]}') ON CONFLICT DO NOTHING`);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/persos/${char}/equipement`);
    await goBis(page);
    await slot(page, "Head").click();
    await page.locator(".gmid").getByRole("button", { name: "Choisir un objectif" }).click();
    const chooser = page.getByRole("dialog", { name: "Tête" });
    await chooser.getByRole("searchbox").fill("gr");
    await expect(chooser).not.toContainText("Grimstitch Hood");
    await chooser.getByRole("button", { name: "Tous les objets" }).click();
    await expect(chooser.getByRole("button", { name: /Grovekeeper Helm/ })).toBeVisible();
    await expect(chooser).not.toContainText("Grimstitch Hood");
  } finally {
    await db.query("DELETE FROM game_items WHERE id IN (280876, 281003)");
    await db.end();
  }
});

// Les autres tests partagent la base : on retire les objets ajoutés ici (ils changeraient la liste des objets de la Tête)
test.afterAll(async () => {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const ids = (JSON.parse(readFileSync(path.resolve("e2e/fixtures/bis-items.json"), "utf8")) as { id: number }[]).map(i => i.id);
  await db.query("DELETE FROM game_hotfixes WHERE table_hash = $1 AND row_id = ANY($2::int[])", [ITEMS_HASH, ids]);
  await db.query("DELETE FROM game_items WHERE id = ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM game_recipes WHERE created_item_id = game_items.id)", [ids]);
  await db.query("DELETE FROM game_talents WHERE id = 990001");
  await db.end();
});
