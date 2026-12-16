import { expect, test as base, type Browser, type Locator, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import pg from "pg";

/**
 * Inscrits Discord sans compte (16/12/2026, maquette-discord-sans-compte) : l'officière lie depuis la page du raid un inscrit
 * Discord libre (✱) à son perso de la liste du jeu (① « 🔗 Lier… », alt coché d'office) ; l'inscription montre ensuite son perso
 * et « sans compte » ; Membres › Par joueur montre son Discord et qui l'a lié ; « Supprimer ce compte sans connexion… » rend
 * l'inscription libre (✱) ; ③ « Créer sa fiche… » propose l'inscrit Discord. Un membre qui a un compte sans y avoir lié son
 * Discord : « 🔗 Lier… » rattache son ✱ à son compte (maquette-rattacher-compte). Noms inventés.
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
// GUID et Discord propres à ce passage : un passage précédent (même base) ne les « prend » pas
const RUN = Math.floor(Math.random() * 0xFFFFF) * 16;
const guid = (n: number) => `Player-4620-${(RUN + n).toString(16).toUpperCase().padStart(8, "0")}`;
const DISCORD = String(700000000000000000n + BigInt(RUN));
/** Captures pour la relecture : SHOTS_DIR=/chemin npx playwright test sans-compte */
const shot = async (target: Page | Locator, name: string) => {
  if (!process.env.SHOTS_DIR) return;
  await target.screenshot({ path: path.join(process.env.SHOTS_DIR, name) });
};

/** Session ouverte en base, dans un nouvel onglet. */
async function sessionPage(db: pg.Client, browser: Browser, userId: string) {
  const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [userId, createHash("sha256").update(token).digest("hex"), csrf]);
  const ctx = await browser.newContext({ deviceScaleFactor: 1, colorScheme: process.env.SHOTS_DIR ? "dark" : "light" });
  await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  return ctx.newPage();
}

test("un officier lie un inscrit Discord depuis le raid, puis le supprime", async ({ browser }) => {
  test.setTimeout(120_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id",
    [`${name.toLowerCase()}-${stamp}@example.test`, name])).rows[0].id as string;
  const [miralune, brindille] = [await user("Miralune"), await user("Brindille")];
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Brisants') RETURNING id")).rows[0].id as string;
  await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')", [group, miralune, brindille]);

  // Liste du jeu : Gorrak (Guerrier 60) et son alt Gorrbank (Mage 12), joueur sans compte ; Gorrina seule ; Gorrthul a la fiche de Brindille
  await db.query("INSERT INTO game_guilds (group_id, key, name, realm, faction, linked_by_name, roster_at, roster_by, roster_complete, roster_total, first_roster_at) VALUES ($1, 'Les Brisants-Forever EU-Horde', 'Les Brisants', 'Forever EU', 'Horde', 'Miralune', now(), 'Miralune', true, 4, now())", [group]);
  const roster: [number, string, string, number, string, number][] = [
    [1, "Gorrak", "Warrior", 60, "Raider", 2], [2, "Gorrbank", "Mage", 12, "Reroll", 3], [3, "Gorrina", "Rogue", 34, "Membre", 3], [4, "Gorrthul", "Hunter", 60, "Raider", 2],
  ];
  for (const [g, name, cls, level, rank, ri] of roster) {
    await db.query("INSERT INTO guild_members (group_id, guid, name, cls, level, level_at, rank, rank_index, first_seen_at, seen_at) VALUES ($1, $2, $3, $4, $5, now(), $6, $7, now(), now())",
      [group, guid(g), name, cls, level, rank, ri]);
  }
  const player = (await db.query("INSERT INTO guild_players (group_id, main_guid, created_by) VALUES ($1, $2, $3) RETURNING id", [group, guid(1), miralune])).rows[0].id as string;
  await db.query("INSERT INTO guild_links (group_id, guid, player_id, source, by_id, by_name) VALUES ($1, $2, $4, 'officer', $5, 'Miralune'), ($1, $3, $4, 'officer', $5, 'Miralune')",
    [group, guid(1), guid(2), player, miralune]);
  const gorrthul = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, level, professions, guid) VALUES ($1, 'Gorrthul', 'Troll', 'Hunter', 'Marksmanship', 60, $2, $3) RETURNING id",
    [brindille, PROFS, guid(4)])).rows[0].id as string;
  await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, gorrthul, brindille]);

  // Raid à venir et l'inscription libre de Gorrak_77 (Guerrier Protection) depuis Discord
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, size, created_by) VALUES ($1, 'Molten Core', now() + interval '2 days', 40, $2) RETURNING id",
    [group, miralune])).rows[0].id as string;
  await db.query("INSERT INTO raid_signups (raid_id, discord_user_id, display_name, cls, spec, status) VALUES ($1, $2, 'Gorrak_77', 'Warrior', 'Protection', 'present')", [raid, DISCORD]);

  const page = await sessionPage(db, browser, miralune);
  const signupRow = (name: string) => page.locator(".su-row", { hasText: name });

  await test.step("① « 🔗 Lier… » sur l'inscrit ✱ : Gorrak choisi, Gorrbank coché d'office", async () => {
    await page.goto(`/groups/${group}/raids/${raid}/inscriptions`);
    const row = signupRow("Gorrak_77");
    await expect(row).toContainText("✱");
    await shot(row, "sans-compte-bouton-lier.png");
    await row.getByRole("button", { name: "Lier…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("heading", { name: "Lier Gorrak_77 à son perso" })).toBeVisible();
    await expect(dlg).toContainText("Discord : Gorrak_77 · inscrit à 1 raid depuis le");
    await dlg.getByRole("searchbox").fill("gorr");
    const opts = dlg.getByRole("list", { name: "Persos de la guilde" }).locator(".gd-opt");
    // Même classe que l'inscription (Warrior : noms de classe du jeu) d'abord ; le perso de Brindille (membre, vrai compte) se
    // choisit pour rattacher les ✱ à son compte
    await expect(opts.first()).toContainText("Gorrak");
    await expect(opts.first()).toContainText("Warrior · Raider · pas de fiche sur le site");
    const member = opts.filter({ hasText: "Gorrthul" });
    await expect(member).toContainText("compte de Brindille");
    await expect(member).toContainText("Hunter · fiche de Brindille, membre de la guilde");
    await expect(member.getByRole("radio")).toBeEnabled();
    await opts.filter({ hasText: "Gorrak" }).getByRole("radio").check();
    const alts = dlg.getByRole("group", { name: "Ses autres persos (alts rattachés dans Membres)" });
    await expect(alts.getByRole("checkbox", { name: /Gorrbank/ })).toBeChecked();
    await expect(alts).toContainText("Mage · créer aussi sa fiche");
    await expect(opts.filter({ hasText: "Gorrbank" })).toHaveCount(0);
    await expect(dlg).toContainText("Le site crée pour lui un compte sans connexion « Gorrak », avec son Discord et ces fiches.");
    await expect(dlg).toContainText("prennent Gorrak ; sa présence et son butin comptent comme pour un membre.");
    await shot(dlg, "sans-compte-lier.png");
    await dlg.getByRole("button", { name: "Lier à Gorrak" }).click();
    await expect(dlg).toHaveCount(0);
  });

  await test.step("l'inscription montre Gorrak, « sans compte » et son pseudo Discord", async () => {
    const row = signupRow("Gorrak");
    await expect(row.locator(".su-who b")).toContainText("Gorrak");
    await expect(row).toContainText("sans compte");
    await expect(row).toContainText("Protection · Gorrak_77 (Discord)");
    await expect(row).not.toContainText("✱");
    await expect(row.getByRole("button", { name: "Lier…" })).toHaveCount(0);
    await shot(row, "sans-compte-inscription.png");
  });

  await test.step("Membres › Par joueur : son Discord et qui l'a lié, puis « Supprimer ce compte sans connexion… »", async () => {
    await page.goto(`/groups/${group}/membres/joueurs`);
    const row = page.locator(".gp-r", { hasText: "Gorrak" });
    await expect(row).toContainText("sans compte");
    await expect(row).toContainText("Gorrbank");
    await expect(row).toContainText(/Discord : Gorrak_77 · lié par Miralune le \d{1,2}\/\d{2}/);
    await shot(row, "sans-compte-par-joueur.png");
    await row.getByRole("button", { name: "Actions pour Gorrak" }).click();
    await expect(page.getByRole("menuitem", { name: "Nommer officier" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: /banquier/ })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Créer la fiche d'un autre perso…" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Supprimer ce compte sans connexion…" }).click();
    const ask = page.locator(".gp-ask");
    await expect(ask).toContainText("Ses inscriptions redeviennent des inscriptions Discord sans compte (✱)");
    await expect(ask).toContainText("les corrections du compte du butin de ses persos sont perdues");
    await ask.getByRole("button", { name: "Supprimer" }).click();
    await expect(page.locator(".gp-r", { hasText: "Gorrak" })).not.toContainText("Discord : Gorrak_77");
  });

  await test.step("retour au raid : Gorrak_77 et ✱", async () => {
    await page.goto(`/groups/${group}/raids/${raid}/inscriptions`);
    const row = signupRow("Gorrak_77");
    await expect(row).toContainText("✱");
    await expect(row.getByRole("button", { name: "Lier…" })).toBeVisible();
  });

  await test.step("③ « Créer sa fiche… » de Gorrina propose l'inscrit Discord", async () => {
    await page.goto(`/groups/${group}/membres/persos?vue=jeu`);
    const row = page.locator(".gx-table tbody tr", { hasText: "Gorrina" });
    await row.getByRole("button", { name: "Actions pour Gorrina" }).click();
    await page.getByRole("menuitem", { name: "Créer sa fiche…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("heading", { name: "Créer la fiche de Gorrina" })).toBeVisible();
    const who = dlg.getByLabel("À qui est ce perso ?");
    await expect(who.locator("optgroup[label='Inscrits sur Discord, sans compte'] option")).toHaveText([/^Gorrak_77 \(Discord\) · inscrit le /]);
    await who.selectOption({ label: (await who.locator("optgroup[label='Inscrits sur Discord, sans compte'] option").textContent())! });
    await expect(dlg).toContainText("Gorrak_77 n'a pas de compte : le site lui crée un compte sans connexion, avec son Discord et cette fiche.");
    await dlg.getByRole("button", { name: "Créer la fiche pour Gorrak_77" }).click();
    await expect(dlg).toHaveCount(0);
    await page.goto(`/groups/${group}/membres/joueurs`);
    await expect(page.locator(".gp-r", { hasText: "Gorrina" })).toContainText("Discord : Gorrak_77");
  });

  await test.step("journal de la guilde", async () => {
    await page.goto(`/groups/${group}/admin?section=journal`);
    const line = (text: string) => page.getByRole("row").filter({ hasText: text });
    await expect(line("a lié un inscrit Discord à ses persos · Gorrak_77 → Gorrak, Gorrbank")).toBeVisible();
    await expect(line("a supprimé un compte sans connexion · Gorrak (Gorrak_77)")).toBeVisible();
  });
  await db.end();
});

test("un officier rattache le ✱ d'un membre qui n'a pas lié son Discord au compte de ce membre", async ({ browser }) => {
  test.setTimeout(90_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id",
    [`${name.toLowerCase()}-r-${stamp}@example.test`, name])).rows[0].id as string;
  const [miralune, sfil] = [await user("Miralune"), await user("Sfil")];
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Vagues') RETURNING id")).rows[0].id as string;
  await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')", [group, miralune, sfil]);

  // Liste du jeu : Sfil Dyne (Voleur 60) a la fiche de Sfil, son alt Sfilou (Mage 20) est rattaché à son compte dans Membres
  // (sans fiche) ; Poulpito Laventouse n'est à personne
  await db.query("INSERT INTO game_guilds (group_id, key, name, realm, faction, linked_by_name, roster_at, roster_by, roster_complete, roster_total, first_roster_at) VALUES ($1, 'Les Vagues-Forever EU-Horde', 'Les Vagues', 'Forever EU', 'Horde', 'Miralune', now(), 'Miralune', true, 3, now())", [group]);
  const roster: [number, string, string, number, string, number][] = [[5, "Sfil Dyne", "Rogue", 60, "Raider", 2], [6, "Sfilou", "Mage", 20, "Reroll", 3], [7, "Poulpito Laventouse", "Rogue", 60, "Membre", 3]];
  for (const [g, name, cls, level, rank, ri] of roster) {
    await db.query("INSERT INTO guild_members (group_id, guid, name, cls, level, level_at, rank, rank_index, first_seen_at, seen_at) VALUES ($1, $2, $3, $4, $5, now(), $6, $7, now(), now())",
      [group, guid(g), name, cls, level, rank, ri]);
  }
  const dyne = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, level, professions, guid) VALUES ($1, 'Sfil Dyne', 'Undead', 'Rogue', 'Combat', 60, $2, $3) RETURNING id",
    [sfil, PROFS, guid(5)])).rows[0].id as string;
  await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, dyne, sfil]);
  const player = (await db.query("INSERT INTO guild_players (group_id, user_id, created_by) VALUES ($1, $2, $3) RETURNING id", [group, sfil, miralune])).rows[0].id as string;
  await db.query("INSERT INTO guild_links (group_id, guid, player_id, source, by_id, by_name) VALUES ($1, $2, $3, 'officer', $4, 'Miralune')", [group, guid(6), player, miralune]);

  // Sfil n'a jamais lié son Discord : le bot l'a inscrit en ✱ (Voleur Combat) à un raid à venir
  const discord = String(700000000000000000n + BigInt(RUN + 1));
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, size, created_by) VALUES ($1, 'Zul''Gurub', now() + interval '2 days', 20, $2) RETURNING id",
    [group, miralune])).rows[0].id as string;
  await db.query("INSERT INTO raid_signups (raid_id, discord_user_id, display_name, cls, spec, status) VALUES ($1, $2, 'Sfil', 'Rogue', 'Combat', 'present')", [raid, discord]);

  const page = await sessionPage(db, browser, miralune);
  const signupRow = (name: string) => page.locator(".su-row", { hasText: name });

  await test.step("« 🔗 Lier… » : Sfil Dyne porte « compte de Sfil », « Rattacher au compte de Sfil »", async () => {
    await page.goto(`/groups/${group}/raids/${raid}/inscriptions`);
    await signupRow("Sfil").getByRole("button", { name: "Lier…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("heading", { name: "Lier Sfil à son perso" })).toBeVisible();
    const opts = dlg.getByRole("list", { name: "Persos de la guilde" }).locator(".gd-opt");
    const dyneOpt = opts.filter({ hasText: "Sfil Dyne" });
    await expect(dyneOpt).toContainText("compte de Sfil");
    await expect(dyneOpt).toContainText("Rogue · fiche de Sfil, membre de la guilde");
    await expect(opts.filter({ hasText: "Sfilou" })).toContainText("Mage · joueur : Sfil, membre de la guilde");
    await expect(opts.filter({ hasText: "Poulpito" })).toContainText("Rogue · Membre · pas de fiche sur le site");
    await dyneOpt.getByRole("radio").check();
    await expect(dlg.getByRole("group", { name: "Ses autres persos (alts rattachés dans Membres)" })).toHaveCount(0);
    await expect(dlg).toContainText("Sfil a un compte sur le site, mais son Discord n'y est pas lié. Sa seule inscription faite depuis ce Discord passe sur son compte, avec Sfil Dyne (ou son perso de la même classe). Ses prochains clics sur Discord resteront ✱ tant qu'il n'a pas lié son Discord dans Compte & sécurité. Noté au journal de la guilde.");
    await shot(dlg, "sans-compte-rattacher.png");
    await dlg.getByRole("button", { name: "Rattacher au compte de Sfil" }).click();
    await expect(dlg).toHaveCount(0);
  });

  await test.step("l'inscription montre Sfil Dyne, sans ✱ ; le journal le note", async () => {
    const row = signupRow("Sfil Dyne");
    await expect(row.locator(".su-who b")).toContainText("Sfil Dyne");
    await expect(row).not.toContainText("✱");
    await expect(row.getByRole("button", { name: "Lier…" })).toHaveCount(0);
    expect((await db.query("SELECT discord_id FROM users WHERE id = $1", [sfil])).rows[0].discord_id).toBeNull();
    await page.goto(`/groups/${group}/admin?section=journal`);
    await expect(page.getByRole("row").filter({ hasText: "a rattaché des inscriptions libres (✱) à un compte · Sfil (1 inscription)" })).toBeVisible();
  });
  await db.end();
});
