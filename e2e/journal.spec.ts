import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

/**
 * Journal de raid sur le site : onglet « Plan » de la fiche d'un boss (maquette 5). L'officier pose un marqueur d'un clic
 * et un autre en le glissant, nomme la position, lui donne un rôle et un joueur, enregistre ; après rechargement le plan
 * revient tel quel. Noms inventés.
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
/** Capture pour la relecture : SHOTS=/chemin/capture.png npx playwright test journal */
const shot = async (page: Page) => {
  if (!process.env.SHOTS) return;
  await page.locator(".bp").screenshot({ path: process.env.SHOTS });
  await page.screenshot({ path: process.env.SHOTS.replace(/\.png$/, "-page.png"), fullPage: true });
};

/** Officier Thalion connecté, sa guilde, neuf persos dans la compo et un raid du Journal (dans un jour). */
async function prepare(page: Page, context: BrowserContext, raidName: string, instance: string) {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const stamp = Date.now();
  const me = (await db.query("INSERT INTO users (email, email_verified_at, password_hash, display_name) VALUES ($1, now(), 'x', 'Thalion') RETURNING id",
    [`thalion-plan-${stamp}@example.test`])).rows[0].id as string;
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
    [me, createHash("sha256").update(token).digest("hex"), randomBytes(32).toString("base64url")]);
  await context.addCookies([{ name: "fr_sid", value: token, url: "http://localhost:4173" }]);
  if (process.env.SHOTS) await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1360, height: 900 });

  const group = (await db.query("INSERT INTO groups (name) VALUES ($1) RETURNING id", [`Les Veilleurs du Plan ${stamp}`])).rows[0].id as string;
  await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'officer')", [group, me]);
  const char = async (name: string, cls: string, spec: string) => {
    const id = (await db.query("INSERT INTO characters (user_id, name, race, cls, spec1, spec2, level, professions) VALUES ($1, $2, 'Orc', $3, $4, '', 60, $5) RETURNING id",
      [me, name, cls, spec, PROFS])).rows[0].id as string;
    await db.query("INSERT INTO group_characters (group_id, character_id, user_id, is_main) VALUES ($1, $2, $3, false)", [group, id, me]);
    return id;
  };
  const compo: [string, string, string][] = [
    ["Gorrak", "Warrior", "Protection"], ["Brakka", "Warrior", "Fury"], ["Vex", "Rogue", "Combat"], ["Tournicoti", "Druid", "Feral"],
    ["Orvane", "Mage", "Frost"], ["Pikou", "Hunter", "Marksmanship"], ["Ysalis", "Warlock", "Affliction"],
    ["Nyssaël", "Priest", "Holy"], ["Greta", "Shaman", "Restoration"],
  ];
  const ids: string[] = [];
  for (const [n, cls, spec] of compo) ids.push(await char(n, cls, spec));
  const slots = JSON.stringify(ids.map((characterId, i) => ({ group: Math.floor(i / 5) + 1, pos: (i % 5) + 1, characterId })));
  const prep = JSON.stringify({ instance, consumables: [], bosses: [] });
  const raid = (await db.query("INSERT INTO raids (group_id, name, scheduled_at, created_by, prep, size, slots) VALUES ($1, $2, now() + interval '1 day', $3, $4, 40, $5) RETURNING id",
    [group, raidName, me, prep, slots])).rows[0].id as string;
  return { db, group, raid, ids };
}

test("fiche d'Onyxia : une position créée, un joueur ajouté, plan relu après rechargement", async ({ page, context }) => {
  test.setTimeout(90_000);
  const { db, group, raid, ids } = await prepare(page, context, "Onyxia jeudi", "ony");
  const board = page.locator(".bp-board");
  const openPlan = async () => {
    await page.goto(`/groups/${group}/raids/${raid}/preparation`);
    await page.getByRole("tab", { name: "Plan", exact: true }).click();
    await expect(board).toBeVisible();
  };

  await test.step("onglet Plan : un marqueur posé d'un clic, un autre glissé sur le plan", async () => {
    await openPlan();
    await expect(page.getByText("Positions · 0")).toBeVisible();
    // Clic sur l'étoile, puis clic sur le plan
    await page.getByRole("button", { name: "Marqueur Étoile" }).click();
    await expect(page.getByRole("button", { name: "Marqueur Étoile" })).toHaveAttribute("aria-pressed", "true");
    const box = (await board.boundingBox())!;
    await board.click({ position: { x: box.width * 0.5, y: box.height * 0.15 } });
    await expect(page.getByText("Positions · 1")).toBeVisible();
    await expect(page.getByRole("button", { name: "Marqueur Étoile" })).toBeDisabled();
    // Le cercle glissé sur le plan (souris : appuyer, bouger, lâcher)
    const circle = (await page.getByRole("button", { name: "Marqueur Cercle" }).boundingBox())!;
    await page.mouse.move(circle.x + circle.width / 2, circle.y + circle.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByText("Positions · 2")).toBeVisible();
    await expect(page.getByRole("button", { name: "Cercle : Cercle" })).toBeVisible();
  });

  await test.step("nom, rôle et joueur de la position, remplir d'après la compo, enregistrer", async () => {
    await page.getByRole("textbox", { name: "Nom de la position Étoile" }).fill("Tank");
    await page.getByRole("combobox", { name: "Rôle de la position Étoile" }).selectOption({ label: "Tanks" });
    await page.getByRole("textbox", { name: "Nom de la position Cercle" }).fill("Mêlée gauche");
    await page.getByRole("combobox", { name: "Rôle de la position Cercle" }).selectOption({ label: "Mêlée" });
    await page.getByRole("combobox", { name: "Ajouter un joueur : Tank" }).selectOption({ label: "Gorrak" });
    await expect(page.locator(".bp-row").first()).toContainText("Gorrak");
    // Le losange au clavier : marqueur choisi, Entrée sur le plan (au centre)
    await page.getByRole("button", { name: "Marqueur Losange" }).focus();
    await page.keyboard.press("Enter");
    await board.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Positions · 3")).toBeVisible();
    // Un marqueur posé se retire au clavier (Suppr)
    await page.getByRole("button", { name: "Marqueur Crâne" }).click();
    await board.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Positions · 4")).toBeVisible();
    await page.getByRole("button", { name: "Crâne : Crâne" }).focus();
    await page.keyboard.press("Delete");
    await expect(page.getByText("Positions · 3")).toBeVisible();
    await expect(page.getByRole("button", { name: "Marqueur Crâne" })).toBeEnabled();
    await page.getByRole("textbox", { name: "Nom de la position Losange" }).fill("Distance");
    await page.getByRole("combobox", { name: "Rôle de la position Losange" }).selectOption({ label: "Distance" });
    page.once("dialog", dlg => void dlg.accept());
    await page.getByRole("button", { name: "Remplir d'après la compo" }).click();
    await expect(page.locator(".bp-row").nth(1)).toContainText("Vex");
    await expect(page.locator(".bp-row").nth(2)).toContainText("Orvane");
    await page.getByRole("button", { name: "Enregistrer le plan" }).click();
    await expect(page.getByText("Enregistré · envoyé à l'addon avec la synchro de la soirée")).toBeVisible();
  });

  await test.step("rechargé : le plan revient tel quel", async () => {
    await openPlan();
    await expect(page.getByText("Positions · 3")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Nom de la position Étoile" })).toHaveValue("Tank");
    await expect(page.getByRole("combobox", { name: "Rôle de la position Cercle" })).toHaveValue("melee");
    await expect(page.locator(".bp-row").first()).toContainText("Gorrak");
    await expect(page.getByRole("button", { name: "Étoile : Tank" })).toBeVisible();
    const saved = (await db.query("SELECT plans FROM raids WHERE id = $1", [raid])).rows[0].plans;
    const star = saved.bosses[0].positions.find((p: { marker: number }) => p.marker === 1);
    expect(saved.bosses[0].boss).toBe("ony:onyxia");
    expect(star).toMatchObject({ name: "Tank", role: "tank", characterIds: [ids[0]] });
    // Posé à mi-largeur, à 15 % du haut (à quelques unités près : pixels arrondis)
    expect(Math.abs(star.x - 500)).toBeLessThanOrEqual(8);
    expect(Math.abs(star.y - 150)).toBeLessThanOrEqual(8);
    await shot(page);
  });

  await db.end();
});

test("Hyjal : « Copier vers… » garde les joueurs, un modèle appliqué donne les positions sans joueurs", async ({ page, context }) => {
  test.setTimeout(90_000);
  const { db, group, raid, ids } = await prepare(page, context, "Hyjal Summit", "hyjal");
  const board = page.locator(".bp-board");
  const bossPlan = async (boss: string) => {
    await page.getByRole("tab", { name: new RegExp(`^${boss}`) }).click();
    await page.getByRole("tab", { name: "Plan", exact: true }).click();
    await expect(board).toBeVisible();
  };
  const stored = async (key: string) => ((await db.query("SELECT plans FROM raids WHERE id = $1", [raid])).rows[0].plans.bosses as { boss: string; positions: { marker: number; name: string; characterIds: string[] }[] }[])
    .find(b => b.boss === key);
  const clickPlan = async (fx: number, fy: number) => {
    const box = (await board.boundingBox())!;
    await board.click({ position: { x: box.width * fx, y: box.height * fy } });
  };

  await test.step("plan de Bandalar, copié vers Ancient of Decay, enregistré", async () => {
    await page.goto(`/groups/${group}/raids/${raid}/preparation`);
    await bossPlan("Bandalar");
    await page.getByRole("button", { name: "Marqueur Étoile" }).click();
    await clickPlan(0.5, 0.2);
    await page.getByRole("textbox", { name: "Nom de la position Étoile" }).fill("Tank");
    await page.getByRole("combobox", { name: "Ajouter un joueur : Tank" }).selectOption({ label: "Gorrak" });
    await page.getByRole("button", { name: "Marqueur Triangle" }).click();
    await clickPlan(0.3, 0.7);
    await page.getByRole("textbox", { name: "Nom de la position Triangle" }).fill("Distance");
    await page.getByRole("combobox", { name: "Ajouter un joueur : Distance" }).selectOption({ label: "Orvane" });
    await page.getByText("Copier vers… ▾").click();
    await page.getByRole("checkbox", { name: "Ancient of Decay" }).check();
    await page.getByRole("button", { name: "Copier vers 1 plan" }).click();
    await page.getByRole("button", { name: "Enregistrer le plan" }).click();
    await expect(page.getByText("Enregistré · envoyé à l'addon avec la synchro de la soirée")).toBeVisible();
  });

  await test.step("rechargé : Ancient of Decay a les mêmes positions et les mêmes joueurs", async () => {
    await page.reload();
    await bossPlan("Ancient of Decay");
    await expect(page.getByText("Positions · 2")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Nom de la position Étoile" })).toHaveValue("Tank");
    await expect(page.locator(".bp-row").nth(0)).toContainText("Gorrak");
    await expect(page.locator(".bp-row").nth(1)).toContainText("Orvane");
    const copy = await stored("hyjal:ancient of decay"), src = await stored("hyjal:bandalar");
    expect(copy!.positions).toEqual(src!.positions);
    expect(copy!.positions.map(p => [p.marker, p.name, p.characterIds])).toEqual([[1, "Tank", [ids[0]]], [4, "Distance", [ids[4]]]]);
  });

  await test.step("modèle enregistré depuis Bandalar, appliqué à Time-Lost Battalion : positions sans joueurs", async () => {
    await bossPlan("Bandalar");
    await page.getByText("Modèles ▾").click();
    await page.getByRole("textbox", { name: "Nom du modèle" }).fill("Hyjal, deux flancs");
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByRole("button", { name: "Hyjal, deux flancs", exact: true })).toBeVisible();
    await bossPlan("Time-Lost Battalion");
    await expect(page.getByText("Positions · 0")).toBeVisible();
    await page.getByText("Modèles ▾").click();
    await page.getByRole("button", { name: "Hyjal, deux flancs", exact: true }).click();
    await expect(page.getByText("Positions · 2")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Nom de la position Triangle" })).toHaveValue("Distance");
    await expect(page.locator(".bp-chip")).toHaveCount(0);
    await page.getByRole("button", { name: "Enregistrer le plan" }).click();
    await expect(page.getByText("Enregistré · envoyé à l'addon avec la synchro de la soirée")).toBeVisible();
    const applied = await stored("hyjal:time lost battalion");
    expect(applied!.positions.map(p => [p.marker, p.name, p.characterIds])).toEqual([[1, "Tank", []], [4, "Distance", []]]);
    // Bandalar garde ses joueurs
    expect((await stored("hyjal:bandalar"))!.positions.map(p => p.characterIds)).toEqual([[ids[0]], [ids[4]]]);
  });

  await db.end();
});

test("Tactique : un bloc en cours d'écriture est gardé en changeant de boss ou d'onglet, et la page prévient avant de partir", async ({ page, context }) => {
  test.setTimeout(90_000);
  const { db, group, raid } = await prepare(page, context, "Hyjal Summit", "hyjal");
  const tank = page.getByRole("textbox", { name: "Tank", exact: true });
  const bossTactic = async (boss: string) => {
    await page.getByRole("tab", { name: new RegExp(`^${boss}`) }).click();
    await page.getByRole("tab", { name: "Tactique", exact: true }).click();
    await expect(tank).toBeVisible();
  };
  const draft = "Gorrak tient le boss dos au mur\nBrakka prend les adds";

  await test.step("bloc Tank de Bandalar écrit, pas enregistré : gardé en passant par un autre boss et par l'onglet Plan", async () => {
    await page.goto(`/groups/${group}/raids/${raid}/preparation`);
    await bossTactic("Bandalar");
    await tank.fill(draft);
    await bossTactic("Ancient of Decay");
    await expect(tank).not.toHaveValue(draft);
    await bossTactic("Bandalar");
    await expect(tank).toHaveValue(draft);
    await page.getByRole("tab", { name: "Plan", exact: true }).click();
    await expect(page.locator(".bp-board")).toBeVisible();
    await page.getByRole("tab", { name: "Tactique", exact: true }).click();
    await expect(tank).toHaveValue(draft);
    await expect(page.locator(".bt-block").filter({ has: tank }).getByRole("button", { name: "Enregistrer", exact: true })).toBeEnabled();
  });

  await test.step("quitter la page avec un brouillon : le navigateur demande confirmation", async () => {
    const asked = new Promise<string>(resolve => page.once("dialog", d => { resolve(d.type()); void d.dismiss(); }));
    await page.close({ runBeforeUnload: true });
    expect(await asked).toBe("beforeunload");
  });

  await db.end();
});
