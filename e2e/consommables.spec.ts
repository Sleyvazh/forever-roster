import { expect, test as base, type Browser, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { sealText } from "../packages/game-data/src/seal";

/**
 * Suivi des consommables au choix de la guilde (allègement du 08/12/2026, maquettes du 08/12) : l'officier l'active dans
 * Administration › Addon ; un membre voit « Consommables » dans À faire et accepte ; après sa synchro, la Préparation montre
 * ses quantités, et « ne partage pas » pour les autres ; Compte garde son choix ; l'officier coupe : une phrase remplace le
 * tableau, la liste reste. Noms inventés.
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
const ITEM = 13457;
/** Captures pour Flo (SHOTS=1), thème sombre comme les maquettes. */
const shot = async (target: Page | ReturnType<Page["locator"]>, name: string) => {
  if (process.env.SHOTS) await target.screenshot({ path: `test-results/shots/conso-${name}.png` });
};

/** Session ouverte en base (la suite ne dépasse pas la limite de connexions), dans un nouvel onglet. */
async function sessionPage(db: pg.Client, browser: Browser, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [userId, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  return ctx.newPage();
}

test("consommables : activer, accepter, Préparation, Compte, couper", async ({ page, context, browser }) => {
  test.setTimeout(90_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id",
    [`${name.toLowerCase()}-${stamp}@example.test`, name])).rows[0].id as string;
  const me = await user("Thalion");
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [me, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  await context.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);

  // Les Lanternes : Thalion officier (Brindille), Kaelys et Tiblou membres ; un raid demain qui demande 2 potions à tous
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Lanternes') RETURNING id")).rows[0].id as string;
  const addMain = async (u: string, name: string, cls: string, spec: string, role: string) => {
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)", [group, u, role]);
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, 'Troll', $3, $4, '', 60, $5) RETURNING id",
      [u, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, id, u]);
    return id;
  };
  const kaelys = await user("Kaelys"), tiblou = await user("Tiblou");
  const chars = {
    Brindille: await addMain(me, "Brindille", "Druid", "Feral Bear", "officer"),
    Kaelys: await addMain(kaelys, "Kaelys", "Priest", "Holy", "member"),
    Tiblou: await addMain(tiblou, "Tiblou", "Mage", "Frost", "member"),
  };
  await db.query("INSERT INTO game_items (id, name, quality, item_level, req_level, class_id, subclass_id, inventory_type) VALUES ($1, 'Greater Fire Protection Potion', 1, 48, 38, 0, 0, 0) ON CONFLICT DO NOTHING", [ITEM]);
  const prep = JSON.stringify({ instance: "mc", consumables: [{ itemId: ITEM, n: 2, for: "all", name: "Greater Fire Protection Potion" }], bosses: [] });
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, created_by, prep) VALUES ($1, 'Molten Core', now() + interval '1 day', $2, $3) RETURNING id", [group, me, prep])).rows[0].id as string;
  for (const [name, u] of [["Brindille", me], ["Kaelys", kaelys], ["Tiblou", tiblou]] as const) {
    await db.query("INSERT INTO raid_signups (raid_id, user_id, character_id, display_name, cls, spec, status) VALUES ($1, $2, $3, $4, (SELECT cls FROM characters WHERE id = $3), (SELECT spec1 FROM characters WHERE id = $3), 'present')",
      [raid, u, chars[name], name]);
  }
  const member = await sessionPage(db, browser, kaelys);
  if (process.env.SHOTS) for (const p of [page, member]) await p.emulateMedia({ colorScheme: "dark" });

  await test.step("Préparation, suivi coupé d'office : la liste et une phrase, pas de tableau", async () => {
    await page.goto(`/groups/${group}/raids/${raid}/preparation`);
    await expect(page.locator(".pr-crow, .pr-clist li").first()).toContainText("Greater Fire Protection Potion");
    await expect(page.getByText("Suivi des consommables coupé par la guilde (Administration › Addon) : l'addon ne compte rien et il n'y a pas d'appel en raid. Chacun voit la liste pour savoir quoi apporter.")).toBeVisible();
    await expect(page.locator(".pr-table")).toHaveCount(0);
    await shot(page.locator("section[aria-labelledby=pr-cons]"), "5-preparation-coupe");
  });

  await test.step("Administration › Addon : l'officier active le suivi", async () => {
    await page.goto(`/groups/${group}/admin?section=addon`);
    await expect(page.getByRole("heading", { name: "Suivi des consommables par l'addon" })).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Coupé / })).toBeChecked();
    // Case contrôlée : elle se coche quand le site a répondu
    await page.getByRole("radio", { name: /^Activé, avec l'accord de chacun/ }).click();
    await expect(page.getByRole("radio", { name: /^Activé, avec l'accord de chacun/ })).toBeChecked();
    await expect(page.locator(".cs-counts")).toHaveText("Accord des membres : 0 accepte · 0 refuse · 3 n'ont pas encore répondu");
    await expect(page.getByText("Passer à « Coupé » efface les quantités déjà comptées.")).toBeVisible();
    await expect(page.getByRole("button", { name: /Addon/ })).toContainText("activé");
    await shot(page.locator(".adm"), "1-administration");
  });

  await test.step("Accueil du membre : « Consommables » dans À faire, il accepte", async () => {
    await member.goto("/");
    const line = member.getByRole("list", { name: "Pour toi" }).getByRole("listitem").filter({ hasText: "Consommables" });
    await expect(line).toContainText("Consommables · la guilde aimerait que ton addon compte tes flacons et potions");
    await expect(line).toContainText("ceux demandés pour les raids, dans tes sacs et ta banque ; visible des membres dans l'onglet Préparation");
    await shot(member.locator(".hm-card.td"), "2-accueil");
    await line.getByRole("button", { name: "Accepter" }).click();
    await expect(line).toHaveCount(0);
  });

  await test.step("synchro du membre : ses quantités dans la Préparation, « ne partage pas » pour les autres", async () => {
    const at = Math.floor(Date.now() / 1000) - 30;
    await member.evaluate(t => {
      const dt = new DataTransfer();
      dt.setData("text/plain", t);
      (document.activeElement as HTMLElement | null)?.blur();
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
    }, sealText(`FRC;2;Kaelys;Forever EU;PRIEST;Troll;60;Horde;${at};1.7.9\nK;${ITEM}:3\nEND;1`));
    // Le panneau Synchro montre l'aperçu ; rien n'est enregistré avant « Mettre à jour »
    await member.getByRole("button", { name: "Mettre à jour 1 perso" }).click();
    await expect(member.getByText(/fiche mise à jour/).first()).toBeVisible();
    await page.goto(`/groups/${group}/raids/${raid}/preparation`);
    const row = (name: string) => page.locator(".pr-table tbody tr").filter({ hasText: name });
    await expect(row("Kaelys").locator("td.num")).toHaveText("3");
    await expect(row("Tiblou")).toContainText("ne partage pas ses consommables");
    await expect(row("Brindille")).toContainText("ne partage pas ses consommables");
    await expect(page.locator(".pr-ready")).toContainText("Prêts 1/3");
    await expect(page.locator(".pr-ready")).toContainText("Pas comptés 2");
    await shot(page.locator("section[aria-labelledby=pr-cons]"), "4-preparation");
  });

  await test.step("Compte du membre : sa case cochée ; il peut changer d'avis", async () => {
    await member.goto("/account?section=appareils");
    const box = member.getByRole("checkbox", { name: "Les Lanternes : mon addon peut compter mes consommables" });
    await expect(box).toBeChecked();
    await expect(member.getByText("Coupé : rien n'est compté ni envoyé, et ce qui l'a été est effacé.")).toBeVisible();
    await shot(member.locator("section").filter({ hasText: "Ton addon compte les consommables" }), "3-compte");
  });

  await test.step("l'officier coupe : la phrase remplace le tableau ; Compte dit « suivi coupé par la guilde »", async () => {
    await page.goto(`/groups/${group}/admin?section=addon`);
    await page.getByRole("radio", { name: /^Coupé / }).click();
    await expect(page.getByRole("radio", { name: /^Coupé / })).toBeChecked();
    await expect(page.locator(".cs-counts")).toHaveCount(0);
    await page.goto(`/groups/${group}/raids/${raid}/preparation`);
    await expect(page.getByText(/Suivi des consommables coupé par la guilde/)).toBeVisible();
    await expect(page.locator(".pr-table")).toHaveCount(0);
    await member.goto("/account?section=appareils");
    const box = member.getByRole("checkbox", { name: "Les Lanternes : suivi coupé par la guilde" });
    await expect(box).toBeDisabled();
    // L'accord reste (rallumer le suivi ne redemande rien) ; la case n'est pas cochée tant que le suivi est coupé
    await expect(box).not.toBeChecked();
    expect((await db.query("SELECT consumables FROM characters WHERE id = $1", [chars.Kaelys])).rows[0].consumables).toEqual({});
  });

  await member.context().close();
  await db.end();
});

test("fiche de boss : rotation et rappel de strat (notes de strat, addon 1.9.0)", async ({ page, context, browser }) => {
  test.setTimeout(60_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id",
    [`${name.toLowerCase()}-strat-${stamp}@example.test`, name])).rows[0].id as string;
  const me = await user("Orselle"), other = await user("Vaskel");
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [me, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  await context.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Braises') RETURNING id")).rows[0].id as string;
  const addMain = async (u: string, name: string, cls: string, spec: string, role: string) => {
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)", [group, u, role]);
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, 'Troll', $3, $4, '', 60, $5) RETURNING id",
      [u, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, id, u]);
    return id;
  };
  await addMain(me, "Gorrak", "Warrior", "Protection", "officer");
  await addMain(other, "Vesper", "Rogue", "Combat", "member");
  const prep = JSON.stringify({ instance: "mc", consumables: [], bosses: [] });
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, created_by, prep) VALUES ($1, 'Molten Core', now() + interval '2 day', $2, $3) RETURNING id", [group, me, prep])).rows[0].id as string;
  const member = await sessionPage(db, browser, other);

  await test.step("l'officier : ligne « Kick » dans l'ordre, ordre changé, rappel de strat", async () => {
    // Réseau inégal, comme sur la CI : le 1er enregistrement arrive après les suivants. Aucun ajout ne doit se perdre
    // (ni par un enregistrement en retard, ni par la relecture qui suit un enregistrement)
    let puts = 0;
    await page.route(`**/api/groups/${group}/raids/${raid}/prep`, async r => {
      if (r.request().method() === "PUT") await new Promise(res => setTimeout(res, ++puts === 1 ? 1200 : 100));
      await r.continue();
    });
    await page.goto(`/groups/${group}/raids/${raid}/preparation`);
    await page.getByRole("tab", { name: /Ragnaros/ }).click();
    await page.getByRole("button", { name: "+ Ligne" }).click();
    const label = page.getByRole("textbox", { name: "Intitulé" }).last();
    await label.fill("Kick");
    await label.blur();
    await page.getByRole("combobox", { name: "Ajouter un perso : Kick" }).selectOption({ label: "Gorrak (pas inscrit)" });
    await page.getByRole("combobox", { name: "Ajouter un perso : Kick" }).selectOption({ label: "Vesper (pas inscrit)" });
    // Case contrôlée : elle se coche quand le site a répondu
    await page.getByRole("checkbox", { name: "Dans l'ordre (rotation)" }).click();
    await expect(page.getByRole("checkbox", { name: "Dans l'ordre (rotation)" })).toBeChecked();
    const chips = page.getByRole("combobox", { name: "Ajouter un perso : Kick" }).locator("..").locator(".pr-pc");
    await expect(chips.nth(0)).toContainText("1Gorrak");
    await expect(chips.nth(1)).toContainText("2Vesper");
    await page.getByRole("button", { name: "Reculer Gorrak" }).click();
    await expect(chips.nth(0)).toContainText("1Vesper");
    const strat = page.getByRole("textbox", { name: "Rappel de strat, ligne 1" });
    await strat.fill("Fils de la flamme à la submersion : tout le monde dessus");
    await strat.blur();
    await expect(page.getByRole("tab", { name: /Ragnaros/ })).toContainText("1 ligne · strat");
    await expect(page.locator(".pr-prev")).toContainText("Vesper verra en ciblant Ragnaros, et pendant le combat : « Kick : 1er (puis Gorrak) », puis le rappel de strat.");
  });

  await test.step("après rechargement : ordre et rappel gardés", async () => {
    await page.waitForLoadState("networkidle"); // enregistrements partis
    await page.reload();
    await page.getByRole("tab", { name: /Ragnaros/ }).click();
    const chips = page.getByRole("combobox", { name: "Ajouter un perso : Kick" }).locator("..").locator(".pr-pc");
    await expect(chips.nth(0)).toContainText("1Vesper");
    await expect(page.getByRole("checkbox", { name: "Dans l'ordre (rotation)" })).toBeChecked();
    await expect(page.getByRole("textbox", { name: "Rappel de strat, ligne 1" })).toHaveValue("Fils de la flamme à la submersion : tout le monde dessus");
  });

  await test.step("un membre : rotation numérotée et rappel, en lecture seule", async () => {
    await member.goto(`/groups/${group}/raids/${raid}/preparation`);
    const chips = member.locator(".pr-arow").filter({ hasText: "Kick" }).locator(".pr-pc");
    await expect(chips.nth(0)).toContainText("1Vesper");
    await expect(chips.nth(1)).toContainText("2Gorrak");
    await expect(member.locator(".pr-strat")).toContainText("Fils de la flamme à la submersion : tout le monde dessus");
    await expect(member.getByRole("textbox", { name: "Rappel de strat, ligne 1" })).toHaveCount(0);
    await expect(member.getByRole("button", { name: /Reculer|Avancer/ })).toHaveCount(0);
  });

  await member.context().close();
  await db.end();
});
