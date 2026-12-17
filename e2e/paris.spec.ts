import { expect, test as base, type Browser, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

/**
 * Paris de la Taverne (16/12/2026, premier essai, maquette-paris) : choix Death roll | Paris ; l'officier ouvre un pari, un
 * membre achète des parts OUI et voit « Tes parts », un autre propose un pari ; l'officier ferme puis tranche OUI et le
 * solde de la Taverne suit. Noms inventés.
 */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
    page.on("console", m => {
      if (m.type() !== "error") return;
      if ((m.location().url ?? "").includes("/icons/")) return;
      problems.push(`Console : ${m.text().slice(0, 200)}`);
    });
    await use(page);
    expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  },
});

const DB = process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e";
const PROFS = JSON.stringify({ prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 });
const shot = async (target: Page, name: string) => {
  if (process.env.SHOTS) await target.screenshot({ path: `test-results/shots/paris-${name}.png`, fullPage: true });
};

async function sessionPage(db: pg.Client, browser: Browser, userId: string) {
  const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [userId, createHash("sha256").update(token).digest("hex"), csrf]);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  const page = await ctx.newPage();
  if (process.env.SHOTS) await page.emulateMedia({ colorScheme: "dark" });
  return page;
}

test("Paris : ouvrir, acheter, proposer, fermer, trancher", async ({ browser }) => {
  test.setTimeout(120_000);
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const user = async (name: string) => (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', $2) RETURNING id",
    [`${name.toLowerCase()}-${stamp}@example.test`, name])).rows[0].id as string;
  const [thalion, kaelys, tiblou] = [await user("Thalion"), await user("Kaelys"), await user("Tiblou")];
  const group = (await db.query("INSERT INTO groups (name) VALUES ('Les Lanternes') RETURNING id")).rows[0].id as string;
  for (const [u, name, cls, spec, role] of [[thalion, "Brindille", "Druid", "Feral Bear", "officer"], [kaelys, "Kaelys", "Priest", "Holy", "member"], [tiblou, "Tiblou", "Mage", "Frost", "member"]] as const) {
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)", [group, u, role]);
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, 'Troll', $3, $4, '', 60, $5) RETURNING id",
      [u, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, true)", [group, id, u]);
  }
  const off = await sessionPage(db, browser, thalion), kae = await sessionPage(db, browser, kaelys), tib = await sessionPage(db, browser, tiblou);

  await test.step("l'officier allume la Taverne et passe sur Paris", async () => {
    await off.goto(`/groups/${group}/admin?section=addon`);
    await off.getByRole("radio", { name: /^Activée/ }).click();
    await expect(off.getByRole("radio", { name: /^Activée/ })).toBeChecked();
    await off.goto(`/groups/${group}/membres/taverne`);
    await off.getByRole("button", { name: "Paris" }).click();
    await expect(off).toHaveURL(/\/membres\/taverne\/paris$/);
    await expect(off.getByText("Version de départ : le fonctionnement des paris n'est pas encore définitif.")).toBeVisible();
  });

  await test.step("Administration › Discord : code du salon des paris (17/12/2026)", async () => {
    await db.query("UPDATE users SET discord_id = $1, discord_username = $2 WHERE id = $3", [`7${stamp}`, "thalion", thalion]);
    await off.goto(`/groups/${group}/admin?section=discord`);
    const sec = off.locator("section").filter({ has: off.getByRole("heading", { name: "Salon des paris" }) });
    await expect(sec.getByText("Facultatif. Sans lui, les paris de la Taverne se font sur le site seulement.")).toBeVisible();
    await sec.getByRole("button", { name: "Générer un code de liaison" }).click();
    await expect(sec.getByText("Dans le salon Discord des paris, tape cette commande")).toBeVisible();
    await expect(sec.getByRole("button", { name: "Copier" })).toBeVisible();
    await off.goto(`/groups/${group}/membres/taverne/paris`);
  });

  await test.step("« + Pari » : Tiblou ne parie pas", async () => {
    await off.getByRole("button", { name: "+ Pari" }).click();
    await off.getByLabel("Question (réponse oui ou non)").fill("Le tank meurt-il sur Onyxia ?");
    await off.getByRole("checkbox", { name: "Tiblou" }).check();
    await off.getByRole("button", { name: "Ouvrir le pari" }).click();
    await expect(off.getByRole("heading", { name: "Le tank meurt-il sur Onyxia ?" })).toBeVisible();
    await expect(off.getByText("Tu as ouvert ce pari : tu ne peux pas parier dessus.")).toBeVisible();
  });

  await test.step("Kaelys achète 100 jetons de OUI", async () => {
    await kae.goto(`/groups/${group}/membres/taverne/paris`);
    await kae.getByLabel("Jetons à miser").fill("1");
    await expect(kae.getByText("Environ 1 part OUI pour 1 jeton (prix moyen 1,00). Si OUI gagne : 1 jeton.", { exact: false })).toBeVisible();
    await kae.getByLabel("Jetons à miser").fill("100");
    await expect(kae.getByText(/Environ \d+ parts OUI pour 100 jetons/)).toBeVisible();
    await kae.getByRole("button", { name: "Acheter" }).click();
    await expect(kae.locator(".pm-mine")).toContainText("Tes parts");
    await expect(kae.locator(".pm-side.y .p")).not.toHaveText("0,50");
    await shot(kae, "membre");
    if (process.env.SHOTS) { await kae.setViewportSize({ width: 390, height: 844 }); await shot(kae, "telephone"); await kae.setViewportSize({ width: 1280, height: 900 }); }
  });

  await test.step("Tiblou est exclu, et propose un pari", async () => {
    await tib.goto(`/groups/${group}/membres/taverne/paris`);
    await expect(tib.getByText("Tu es concerné par ce pari : tu ne peux pas parier dessus.")).toBeVisible();
    await tib.getByRole("button", { name: "Proposer un pari" }).click();
    await tib.getByLabel("Question (réponse oui ou non)").fill("Ragnaros tombe-t-il au premier essai ?");
    await tib.getByRole("button", { name: "Envoyer la proposition" }).click();
    await expect(tib.getByText("Proposition en attente d'un bookmaker.")).toBeVisible();
  });

  await test.step("l'officier ferme puis tranche OUI ; le solde de Kaelys suit", async () => {
    await off.reload();
    await expect(off.getByRole("button", { name: /^Propositions · 1/ })).toBeVisible();
    await shot(off, "officier");
    await off.getByRole("button", { name: "Gérer le pari" }).click();
    await off.getByRole("menuitem", { name: "Fermer maintenant" }).click();
    await off.getByRole("button", { name: "Confirmer" }).click();
    await off.getByRole("button", { name: /^À trancher · 1/ }).click();
    await off.getByRole("button", { name: "Gérer le pari" }).click();
    await off.getByRole("menuitem", { name: "Trancher : OUI" }).click();
    await off.getByRole("button", { name: "Confirmer" }).click();
    await off.getByRole("button", { name: /^Terminés · 1/ }).click();
    await expect(off.locator(".pm-tag.done")).toHaveText("OUI gagne");
    await kae.goto(`/groups/${group}/membres/taverne`);
    await expect(kae.locator(".tv-mine .tv-sol")).not.toContainText(/^1\s?000/);
  });
  await db.end();
});
