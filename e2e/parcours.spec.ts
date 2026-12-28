import { expect, request as pwRequest, test as base, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { sealText } from "../packages/game-data/src/seal";

/**
 * Parcours complet d'un joueur, sur le site construit comme en production.
 * Chaque test échoue s'il y a une erreur JavaScript ou une violation de la CSP :
 * c'est ce qui avait bloqué l'envoi d'image en production sans qu'aucun test ne le voie.
 */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", e => problems.push(`Erreur JS : ${e.message}`));
    page.on("console", m => {
      if (m.type() !== "error") return;
      const url = m.location().url ?? "";
      if (url.includes("/icons/")) return; // icônes du jeu absentes en test : repli prévu par le site
      problems.push(`Console : ${m.text().slice(0, 200)}`);
    });
    await use(page);
    expect(problems, "erreurs ou violations CSP pendant le test").toEqual([]);
  },
});

const LOG = path.resolve("test-results/api.log");
/** Dernier lien de confirmation envoyé à cette adresse (e-mails journalisés par l'API en mode test). */
function lastToken(email: string, kind: "verify-email" | "reset-password") {
  const lines = readFileSync(LOG, "utf8").split("\n").filter(l => l.includes(email) && l.includes(kind));
  const m = lines.at(-1)?.match(new RegExp(`${kind}#([A-Za-z0-9_-]{20,})`));
  if (!m) throw new Error(`Aucun lien ${kind} pour ${email}`);
  return m[1]!;
}

test("inscription, fiche, portrait, patrons, équipement, groupe", async ({ page }) => {
  const email = `e2e-${Date.now()}@example.test`;
  const password = "une phrase de passe pour les tests";

  await test.step("inscription et confirmation de l'adresse", async () => {
    await page.goto("/register");
    await page.fill("#dn", "Testeur");
    await page.fill("#em", email);
    await page.fill("#pw", password);
    await page.getByRole("button", { name: /créer/i }).click();
    await expect(page.getByText("Vérifie tes e-mails")).toBeVisible();
    await expect.poll(() => { try { return lastToken(email, "verify-email"); } catch { return ""; } }).not.toBe("");
    await page.goto(`/verify-email#${lastToken(email, "verify-email")}`);
    await expect(page.getByText("Adresse confirmée")).toBeVisible();
  });

  await test.step("connexion", async () => {
    await page.goto("/login");
    await page.fill("#email", email);
    await page.fill("#password", password);
    await page.getByRole("button", { name: /se connecter/i }).click();
    // Forever (refonte du 23/10) : sans guilde, la page d'arrivée propose un lien d'invitation ou de créer sa guilde
    await expect(page).toHaveURL(/\/bienvenue$/);
    await expect(page.getByRole("heading", { name: "Ta guilde" })).toBeVisible();
  });

  await test.step("lien de confirmation ouvert en étant déjà connecté (signalement du 11/10 : « Jeton CSRF invalide »)", async () => {
    const other = `e2e-autre-${Date.now()}@example.test`;
    const base = test.info().project.use.baseURL!;
    const api = await pwRequest.newContext({ baseURL: base, extraHTTPHeaders: { origin: new URL(base).origin } });
    expect((await api.post("/api/auth/register", { data: { email: other, password, displayName: "Autre" } })).status()).toBe(202);
    await api.dispose();
    await expect.poll(() => { try { return lastToken(other, "verify-email"); } catch { return ""; } }).not.toBe("");
    await page.goto(`/verify-email#${lastToken(other, "verify-email")}`);
    await expect(page.getByText("Adresse confirmée")).toBeVisible();
    await page.goto("/");
  });

  await test.step("création d'un perso et sauvegarde automatique", async () => {
    // Compte sans perso : Mes persos propose tout de suite le premier (nom, classe et spé d'un clic)
    await page.locator(".topnav").getByRole("link", { name: "Mes persos" }).click();
    await expect(page.getByRole("heading", { name: "Ton premier perso" })).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/start.png", fullPage: true });
    await page.fill("#nc-n", "Tournicoti");
    await expect(page.getByRole("button", { name: "Créer le perso" })).toBeDisabled();
    await page.getByRole("group", { name: "Classe" }).getByRole("button", { name: "Druid" }).click();
    await page.getByRole("group", { name: "Spé" }).getByRole("button", { name: /Feral Cat/ }).click();
    await page.getByRole("button", { name: "Créer le perso" }).click();
    await expect(page).toHaveURL(/\/persos\/[0-9a-f-]{36}$/);
    // L'identité en texte dans l'en-tête, Équipement par défaut ; « Modifier le profil » ouvre l'édition (refonte du 09/11)
    await expect(page.getByRole("tab", { name: "Équipement" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Profil" })).toHaveCount(0);
    await page.getByRole("button", { name: "Modifier le profil" }).click();
    // Un seul doré pendant l'édition : « + Ajouter un perso » et les onglets sont désactivés
    await expect(page.getByRole("button", { name: "+ Ajouter un perso" })).toBeDisabled();
    await expect(page.getByRole("tab", { name: "Métiers" })).toBeDisabled();
    await expect(page.getByRole("group", { name: "Spé" }).getByRole("button", { name: /Feral Cat/ })).toHaveAttribute("aria-pressed", "true");
    // La spé choisie est désactivée dans l'off-spec ; « Aucune » en premier
    await expect(page.getByRole("group", { name: "Off-spec" }).getByRole("button", { name: /Feral Cat/ })).toBeDisabled();
    await expect(page.getByRole("group", { name: "Off-spec" }).getByRole("button").first()).toHaveText("Aucune");
    await page.selectOption("#f-race", "Tauren");
    await page.fill("#f-level", "60");
    await page.locator("#f-level").blur();
    await page.getByRole("button", { name: "Valider le profil" }).click();
    await expect(page.locator(".fi-state")).toContainText("Enregistré ✓");
    await page.reload();
    await expect(page.locator(".fi-head h2")).toContainText("Tournicoti");
    await expect(page.locator(".fi-specs")).toContainText("Feral Cat");
    await expect(page.locator(".fi-head .sub").first()).toHaveText("Niv. 60 · Druid · Tauren");
    // Talents sous l'équipement (13/11), le bouton de l'en-tête y mène ; pas encore relevés : « Remplir à la main › »
    await page.getByRole("button", { name: /^Talents/ }).click();
    await expect(page.locator(".pane #fi-talents")).toBeInViewport();
    await expect(page.getByRole("tab", { name: "Équipement" })).toHaveAttribute("aria-selected", "true");
    await page.locator("#fi-talents").getByRole("button", { name: "Remplir à la main ›" }).click();
    // Import d'un build ForeverChanges : répartition calculée, puis appliquée à la spé principale
    await page.fill("#f-import", "https://foreverchanges.pro/talents/priest?b=5");
    await expect(page.locator(".bi-result")).toContainText("Ce build est pour la classe Priest");
    await page.fill("#f-import", "https://foreverchanges.pro/talents/druid?b=050022-5520002123032213051-05");
    await expect(page.locator(".bi-result")).toContainText("Build complet : 51/51 points.");
    await page.getByRole("button", { name: "Appliquer à la spé principale" }).click();
    await expect(page.locator("#f-tal-main")).toHaveValue("9/37/5");
    await expect(page.locator(".tt.main .tt-pts").first()).toHaveText("37");
    // Vue « Arbres » : les vrais arbres de Forever, rangs lus depuis le lien
    await page.getByRole("group", { name: "Affichage des arbres" }).getByRole("button", { name: "Arbres" }).click();
    await expect(page.locator(".tt-col.main .tg-slot.on").first()).toBeVisible();
    await expect(page.locator(".build").first().locator(".tt-col.main .tg-slot.on")).toHaveCount(14);
    await page.locator(".build").first().getByLabel("Ferocity : 5/5").hover();
    await expect(page.locator(".itip")).toContainText("Rang 5/5");
    await page.mouse.move(0, 0);
  });

  await test.step("portrait : recadrage puis envoi (sous la CSP de production)", async () => {
    await page.getByRole("button", { name: "Changer le portrait de Tournicoti" }).click();
    await page.locator(".upl input[type=file]").setInputFiles(path.resolve("e2e/fixtures/portrait.png"));
    const save = page.locator(".upl .btn.primary");
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.locator(".fi-head .portrait-img")).toBeVisible();
    await expect(page.locator(".fi-head .portrait-img")).toHaveJSProperty("naturalWidth", 200);
  });

  await test.step("métiers : cocher un patron", async () => {
    await page.getByRole("tab", { name: "Métiers" }).click();
    // Perso et onglet dans l'adresse : rechargement et retour arrière
    await expect(page).toHaveURL(/\/persos\/[0-9a-f-]{36}\/metiers$/);
    await page.reload();
    await expect(page.getByRole("tab", { name: "Métiers" })).toHaveAttribute("aria-selected", "true");
    await page.goBack();
    await expect(page.getByRole("tab", { name: "Équipement" })).toHaveAttribute("aria-selected", "true");
    await page.goForward();
    // Liste + détail : « Modifier à la main » ouvre la saisie du métier choisi (refonte du 09/11)
    await expect(page.locator(".pf-row").first()).toContainText("Pas encore choisi");
    await page.getByRole("button", { name: "Modifier à la main" }).click();
    await page.selectOption("#p1-n", "Leatherworking");
    await page.fill("#p1-s", "300");
    await page.locator("#p1-s").press("ArrowDown");
    await expect(page.locator("#p1-s")).toHaveValue("295");
    await page.locator("#p1-s").fill("0450");
    await expect(page.locator("#p1-s")).toHaveValue("300");
    await expect(page.locator(".pf-row").first()).toContainText("Artisan");
    const shown = page.getByRole("group", { name: "Patrons affichés" });
    await shown.getByRole("button", { name: /^Tous/ }).click();
    await page.getByRole("searchbox", { name: "Chercher un patron" }).fill("Warbear");
    await page.getByRole("button", { name: "Je connais Warbear Woolies" }).click();
    await expect(page.getByRole("button", { name: "Je connais Warbear Woolies" })).toHaveAttribute("aria-pressed", "true");
    await expect(shown.getByRole("button", { name: /^Connus/ })).toHaveText("Connus · 1");
    await expect(page.locator(".pf-row").first()).toContainText("1 patron");
    // « Je le recherche » se marque toujours, même hors saisie
    await page.getByRole("button", { name: "Terminer la saisie" }).click();
    await expect(page.locator(".pf-rl li").filter({ hasText: "Warbear Woolies" })).toContainText("✓ Connu");
  });

  await test.step("équipement : choisir un objet dans la liste de l'emplacement", async () => {
    await page.getByRole("tab", { name: "Équipement" }).click();
    // Pas encore relevé : l'équipé se remplit à la main ; l'objectif BiS, toujours
    await expect(page.locator(".gear-none")).toContainText("Pas encore relevé");
    await page.getByRole("button", { name: "remplis à la main ›" }).click();
    await page.getByRole("button", { name: /^Tête : vide/ }).click();
    // Liste des objets de l'emplacement (15/11) : au départ, ce que le druide niv. 60 peut porter (cuir, vert et plus)
    const list = page.getByRole("dialog", { name: "Tête" });
    await expect(list).toContainText("Objet équipé · Tournicoti");
    await expect(list.locator(".ic-scope")).toHaveText("Cuir · tous niveaux · vert et plus · 1 objet");
    await expect(list.getByRole("button", { name: "Leather Hat, niv. 22, requiert 17" })).toBeVisible();
    await expect(list.getByRole("button", { name: /Helm of Might/ })).toHaveCount(0);
    // Filtres : les plaques sont grisées pour un druide ; Échap ferme le menu, pas la fenêtre
    await list.getByRole("button", { name: "Filtres", exact: true }).click();
    await expect(list.getByRole("checkbox", { name: "Cuir" })).toBeChecked();
    await expect(list.getByRole("checkbox", { name: "Plaques" })).toBeDisabled();
    await list.getByRole("group", { name: "Qualité" }).getByRole("button", { name: "Épique" }).click();
    await expect(list).toContainText("Aucun objet ne correspond aux filtres.");
    await list.getByRole("button", { name: "Revenir aux filtres de départ" }).click();
    await page.keyboard.press("Escape");
    await expect(list.getByRole("group", { name: "Filtres" })).toHaveCount(0);
    await expect(list).toBeVisible();
    // Le champ filtre à chaque lettre : nom, type ou caractéristique
    const filter = list.getByRole("searchbox", { name: "Filtrer la liste des objets" });
    await filter.fill("plaques");
    await expect(list).toContainText("Aucun objet ne correspond aux filtres.");
    await filter.fill("hat cuir");
    // Survol : l'infobulle de l'objet ; clic : il est choisi et la fenêtre se ferme
    await list.getByRole("button", { name: /^Leather Hat/ }).hover();
    await expect(page.locator(".itip")).toContainText("Niveau d'objet 22");
    await list.getByRole("button", { name: /^Leather Hat/ }).click();
    await expect(list).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Tête : Leather Hat/ })).toBeFocused();
    // Absent de la liste (une pièce de plaque) : saisie à la main, avec la recherche dans la base
    await page.getByRole("button", { name: /^Tête : Leather Hat/ }).click();
    await expect(list.getByRole("button", { name: "Leather Hat, niv. 22, requiert 17, équipé" })).toBeVisible();
    await list.getByRole("button", { name: "Introuvable ? Le saisir à la main" }).click();
    await list.getByRole("combobox", { name: "Équipé : Tête" }).fill("helm");
    await page.getByRole("option", { name: /Helm of Might/ }).click();
    await list.getByRole("button", { name: "Fermer" }).click();
    await expect(list).toHaveCount(0);
    await page.getByRole("button", { name: /^Tête : Helm of Might/ }).hover();
    await expect(page.locator(".itip")).toContainText("Niveau d'objet 66");
    await expect(page.locator(".itip")).toContainText("608 Armure");
    await expect(page.locator(".itip")).toContainText("+19 Force");
    await expect(page.locator(".itip")).toContainText("Battlegear of Might");
    // Sur téléphone, la liste prend tout l'écran
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: /^Tête : Helm of Might/ }).click();
    await expect(list).toBeVisible();
    expect(await list.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    await list.getByRole("button", { name: "Fermer" }).click();
    await page.setViewportSize(size);
  });

  await test.step("addon : mise à jour de la fiche depuis l'export du jeu", async () => {
    // Ctrl+V n'importe où (lot F) : le panneau Synchro s'ouvre sur l'aperçu, la mise à jour part au bouton (refonte du 09/11)
    await expect(page.locator(".fi-state")).toContainText("Jamais synchronisé");
    await page.evaluate(text => {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      (document.activeElement as HTMLElement | null)?.blur();
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
    }, readFileSync(path.resolve("addon/tests/sample.frc"), "utf8"));
    const pasted = page.getByRole("dialog", { name: "Synchro" });
    await expect(pasted).toContainText("Rien n'est encore enregistré.");
    await expect(pasted.getByRole("list", { name: "Persos reconnus" })).toContainText("Tournicoti");
    await pasted.getByRole("button", { name: "Mettre à jour 1 perso" }).click();
    await expect(pasted.getByRole("status", { name: "Résultat de la synchro" })).toContainText("1 perso à jour");
    // Le nom complet lu en jeu (addon 1.6.2) est gardé à côté de la fiche
    await expect(pasted).toContainText("Tournicoti · fiche mise à jour · nom complet : Tournicoti Ventfeuille · 2 patrons cochés");
    await pasted.getByRole("button", { name: "Fermer la synchro" }).click();
    await expect(pasted).toHaveCount(0);
    await expect(page.locator(".fi-state")).toContainText("À jour");
    await expect(page.locator(".fi-state")).toContainText("relevé par l'addon à l'instant");
    // Relevés par l'addon : en lecture ; « Modifier à la main » en secours
    if (!(await page.locator("#fi-talents").isVisible())) await page.getByRole("button", { name: /^Talents/ }).click();
    await expect(page.locator("#fi-talents")).toContainText("relevés par l'addon");
    const talEdit = page.locator("#fi-talents").getByRole("button", { name: /^(Modifier à la main|Terminer la saisie)$/ });
    if ((await talEdit.textContent()) === "Modifier à la main") await talEdit.click();
    await expect(page.locator("#f-tal-main")).toHaveValue("0/8/0");
    await expect(page.locator("#f-link-main")).toHaveValue("https://foreverchanges.pro/talents/druid?b=-53");
    await expect(page.locator(".build").first().locator(".tt-col.main .tg-slot.on")).toHaveCount(2);
    await page.getByRole("tab", { name: "Équipement" }).click();
    await expect(page.getByRole("button", { name: /^Jambes : Warbear Woolies/ })).toBeVisible();
  });

  await test.step("guilde créée depuis la page Bienvenue ; Guilde › Artisans montre le patron coché", async () => {
    // Sans guilde, Accueil mène à Bienvenue : « Créer ma guilde »
    await page.locator(".topnav .nav").getByRole("link", { name: "Accueil" }).click();
    await expect(page).toHaveURL(/\/bienvenue$/);
    await page.getByRole("button", { name: "Créer ma guilde" }).click();
    await page.fill("#g-name", "Les Testeurs");
    await page.getByRole("button", { name: "Créer", exact: true }).click();
    await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
    await expect(page.locator(".page-head .eyebrow")).toHaveText("Les Testeurs");
    // Cinq entrées dans la barre, les mêmes en bas sur téléphone
    await expect(page.locator(".topnav .nav a")).toHaveText(["Accueil", "Sorties", "Raids", "Guilde", "Mes persos"]);
    await expect(page.locator(".topnav .nav").getByRole("link", { name: "Accueil" })).toHaveAttribute("aria-current", "page");
    await page.locator(".topnav").getByRole("link", { name: "Guilde" }).click();
    await page.getByRole("tab", { name: "Artisans" }).click();
    await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}\/membres\/artisans$/);
    await page.reload();
    await expect(page.getByRole("row", { name: /Warbear Woolies.*Tournicoti/ })).toBeVisible();
    // Infobulle de l'objet fabriqué : « Où l'obtenir » avec le patron et qui le connaît
    await page.getByRole("row", { name: /Warbear Woolies.*Tournicoti/ }).locator(".ihover").first().hover();
    await expect(page.locator(".itip")).toContainText("Où l'obtenir");
    await expect(page.locator(".itip")).toContainText("Pattern: Warbear Woolies");
    await expect(page.locator(".itip")).toContainText("Connu par : Tournicoti Ventfeuille (toi)"); // nom complet lu en jeu
    await page.mouse.move(0, 0);
    // Commandes d'artisanat (lot F) : « Commander » depuis la liste, composants de la recette, puis annulation
    await page.getByRole("row", { name: /Warbear Woolies.*Tournicoti/ }).getByRole("button", { name: "Commander" }).click();
    await expect(page.locator(".co-pick")).toContainText("Peuvent le faire : Tournicoti");
    await page.fill("#co-note", "Pas pressé");
    await page.getByRole("button", { name: "Envoyer la commande" }).click();
    const order = page.locator(".co-table tr").filter({ hasText: "Warbear Woolies" });
    await expect(order).toContainText("Ouverte");
    await expect(order).toContainText("Pas pressé");
    await expect(page.locator(".co-head")).toContainText("1 en cours");
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/commandes.png", fullPage: true });
    await order.getByRole("button", { name: "Annuler" }).click();
    await expect(page.locator(".co-head")).toContainText("0 en cours");
    // L'ancienne adresse de l'onglet mène à Guilde › Artisans ; « Données pour l'addon » a quitté l'Administration
    // (doublon de « Copier pour le jeu », vérifié à l'étape suivante : le patron 15090 et qui le connaît)
    await page.goto(page.url().replace(/\/membres\/artisans$/, "/artisans"));
    await expect(page).toHaveURL(/\/membres\/artisans$/);
    await expect(page.getByRole("tab", { name: "Artisans" })).toHaveAttribute("aria-selected", "true");
  });

  await test.step("page Addon : téléchargement, copier pour le jeu, collage n'importe où de plusieurs persos", async () => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    // La page Addon a quitté la barre : menu du compte (et flèche de « Copier pour le jeu »)
    await page.locator(".acct-btn").click();
    await page.locator(".acct-menu").getByRole("link", { name: "Addon" }).click();
    await expect(page.getByRole("heading", { name: "Installer l'addon" })).toBeVisible();
    const zip = await page.request.get("/downloads/ForeverRoster.zip");
    expect(zip.status()).toBe(200);
    expect((await zip.body()).subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004");
    // « Copier pour le jeu » : bouton Synchro de la barre du haut (refonte du 09/11) ; officier : Vers le jeu, Roster
    // Companion d'abord, la copie en secours
    await page.locator(".topnav").getByRole("button", { name: /Synchro/ }).click();
    const panel = page.getByRole("dialog", { name: "Synchro" });
    await panel.getByRole("button", { name: "Vers le jeu" }).click();
    await expect(panel).toContainText("Roster Companion n'est pas installé");
    await panel.getByRole("button", { name: "Copier pour le jeu" }).click();
    await expect(panel.getByRole("button", { name: /Copié/ })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^FRG;1;[0-9a-f-]{36};\d+;Les Testeurs\nP;15090;Warbear Woolies;;Tournicoti\nM;\nZ;a3de5db8;[A-Za-z0-9+/]{342}==\nEND;1$/);
    await panel.getByRole("button", { name: "Fermer la synchro" }).click();
    await expect(panel).toHaveCount(0);
    // Ton état en tête (refonte du 09/11) : la version de ta dernière synchro et la mise à jour ; deux étapes ;
    // officier : Roster Companion en carte « recommandé pour toi » ; commandes et sécurité repliées
    await expect(page.getByRole("region", { name: "Ton addon" })).toContainText(/Ton addon, d'après ta synchro du \d+ [a-zéû]+\./);
    await expect(page.getByRole("region", { name: "Ton addon" })).toContainText(/Mise à jour [\d.]+ disponible/);
    await expect(page.locator(".ad-step")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Copier le chemin" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Roster Companion · recommandé pour toi" })).toBeVisible();
    await expect(page.locator("details.ad-more")).toHaveCount(2);
    await expect(page.locator(".ad").getByRole("button", { name: "Copier pour le jeu" })).toHaveCount(0);
    // Roster Companion : le dernier installateur signé, au nom fixe de chaque Release (scripts/companion-release.mjs)
    await expect(page.getByRole("link", { name: "Télécharger pour Windows" }))
      .toHaveAttribute("href", "https://github.com/Sleyvazh/forever-roster/releases/latest/download/Roster-Companion-setup.exe");
    await expect(page.getByRole("link", { name: "Télécharger pour Linux (AppImage)" }))
      .toHaveAttribute("href", "https://github.com/Sleyvazh/forever-roster/releases/latest/download/Roster-Companion-x86_64.AppImage");
    // Le bloc de téléchargement de Roster Companion ne reprend pas le style du bouton principal de l'addon (.ad-dl)
    await expect(page.locator("a.ad-dl").first()).not.toHaveCSS("display", "grid");
    await expect(page.getByRole("link", { name: "Télécharger pour Windows" }).locator("xpath=../..")).toHaveCSS("padding-left", "0px");
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/forever-addon.png", fullPage: true });
    // Téléphone : pas de défilement horizontal
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/forever-addon-390.png", fullPage: true });
    await page.setViewportSize({ width: 1360, height: 900 });
    // Export de deux persos collé n'importe où (Ctrl+V hors d'un champ) : Tournicoti (fiche existante), Greta (nouvelle fiche)
    const sample = readFileSync(path.resolve("addon/tests/sample.frc"), "utf8").trim();
    const both = `${sample}\n${sealText("FRC;2;Greta;Forever EU;DRUID;Tauren;20;Horde;1790000500;0.5.0\nG;1:16866\nW;15090;1\nEND;2")}`;
    await page.locator(".topnav").getByRole("link", { name: "Mes persos" }).click();
    await page.evaluate(text => {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      (document.activeElement as HTMLElement | null)?.blur();
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
    }, both);
    // Aperçu dans le panneau Synchro : Tournicoti retrouvé (sa fiche), Greta nouvelle (« Créer sa fiche » choisi d'office)
    const dialog = page.getByRole("dialog", { name: "Synchro" });
    await expect(dialog).toContainText("Aperçu · 2 persos reconnus");
    await expect(dialog.getByRole("button", { name: "Changer la fiche de Tournicoti" })).toBeVisible();
    const greta = dialog.getByRole("group", { name: "Greta : créer ou ignorer" });
    await expect(greta.getByRole("button", { name: "Créer sa fiche" })).toHaveAttribute("aria-pressed", "true");
    await dialog.getByText("Choisir quoi importer").click();
    await expect(dialog.getByRole("checkbox", { name: "Équipement porté" })).toBeChecked();
    await dialog.getByRole("button", { name: "Mettre à jour 1 perso et créer Greta" }).click();
    await expect(dialog.getByRole("status", { name: "Résultat de la synchro" })).toContainText("2 persos à jour");
    await expect(dialog).toContainText("Greta · fiche créée · 1 recherché ajouté");
    await expect(dialog).toContainText("Tournicoti · fiche mise à jour");
    await expect(page.locator(".mp-list").getByRole("button", { name: /Greta/ }).first()).toBeVisible();
    // Dernière synchro de chaque perso : dans le panneau, sous la zone de collage
    await dialog.getByRole("button", { name: "Coller un autre texte" }).click();
    await expect(dialog.locator(".sy-mine li").filter({ hasText: "Tournicoti" })).toContainText("À jour · à l'instant");
    await expect(dialog.getByRole("link", { name: "Installer ou mettre à jour l'addon ›" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  await test.step("Roster Companion : appairage d'un appareil", async () => {
    // L'appli demande un code (sans compte), le joueur le valide sur le site, l'appli reçoit son jeton
    const start = await (await page.request.post("/api/devices/pair", { data: { name: "PC-E2E", platform: "Windows 11", appVersion: "0.1.0" } })).json();
    await page.goto(`/appairer?code=${start.userCode}`);
    await expect(page.getByRole("heading", { name: "Relier un appareil" })).toBeVisible();
    await expect(page.locator(".cp-code")).toHaveText(start.userCode);
    await expect(page.locator(".cp-dev")).toContainText("Roster Companion sur PC-E2E");
    await page.getByRole("button", { name: "Autoriser cet appareil" }).click();
    await expect(page.getByRole("status")).toContainText("PC-E2E est relié à ton compte");
    await new Promise(r => setTimeout(r, 4200)); // intervalle d'attente de l'appli
    const done = await (await page.request.post("/api/devices/pair/poll", { data: { pairId: start.pairId } })).json();
    expect(done.status).toBe("approved");
    const frg = await page.request.get("/api/sync/frg", { headers: { authorization: `Bearer ${done.token}` } });
    expect(frg.status()).toBe(200);
    expect((await frg.json()).text).toContain("Les Testeurs");
    // Compte & sécurité : l'appareil, le journal, et « Délier »
    // Menu à gauche (refonte du 09/11) : Appareils et sessions, Journal
    await page.goto("/account?section=journal");
    await expect(page.getByText("Appareil relié : PC-E2E")).toBeVisible();
    // Le journal n'affiche jamais de code brut
    await expect(page.locator("table.data")).not.toContainText("_");
    await page.locator(".adm-nav").getByRole("button", { name: /Appareils et sessions/ }).click();
    await expect(page).toHaveURL(/section=appareils/);
    const section = page.locator("#appareils");
    await expect(section).toContainText("PC-E2E");
    await section.getByRole("button", { name: "Délier" }).click();
    await expect(page.getByText("PC-E2E délié.")).toBeVisible();
    expect((await page.request.get("/api/sync/frg", { headers: { authorization: `Bearer ${done.token}` } })).status()).toBe(401);
    // « / » : l'Accueil de la dernière guilde ouverte
    await page.goto("/");
    await expect(page.locator(".page-head .eyebrow")).toHaveText("Les Testeurs");
  });

  await test.step("fiche joueur", async () => {
    // Guilde › Membres : guilde du jeu pas encore liée, Par perso d'abord (les fiches du site) ; Par joueur : les membres du site
    await page.locator(".topnav").getByRole("link", { name: "Guilde" }).click();
    // Une ligne discrète, pas de gros bloc (31/10)
    await expect(page.locator(".gm-note")).toContainText("Liste du jeu pas encore reçue");
    await expect(page.locator(".gm-note")).toContainText("en attendant, les fiches du site");
    await expect(page.getByText("Pas encore de liste de guilde")).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Membres" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("group", { name: "Persos : liste du jeu ou fiches du site" })).toHaveCount(0);
    await page.getByRole("group", { name: "Par perso ou par joueur" }).getByRole("button", { name: "Par joueur" }).click();
    await expect(page).toHaveURL(/\/membres\/joueurs$/);
    await expect(page.locator(".gm-note")).toContainText("en attendant, les membres du site");
    // « Depuis » en date courte (refonte du 09/11) ; toute la ligne ouvre la fiche du joueur
    await expect(page.locator(".mb-table tbody tr").first().locator("td").nth(4)).toHaveText(/^\d{1,2} [a-zéû]+\.?$/);
    await page.locator(".ps-link").first().click();
    await expect(page.locator(".ps")).toContainText("raids venus");
    await page.locator(".ps").getByRole("button", { name: "Fermer" }).click();
  });

  await test.step("persos du groupe : main et alts", async () => {
    // Guilde › Membres, « Par perso » : guilde du jeu pas encore liée, les fiches du site
    await page.getByRole("group", { name: "Par perso ou par joueur" }).getByRole("button", { name: "Par perso" }).click();
    await expect(page).toHaveURL(/\/membres\/persos$/);
    // Rien par défaut : on choisit ses persos, le premier devient main
    const mine = page.getByRole("region", { name: "Mes persos dans cette guilde" });
    await expect(mine).toContainText("Tu ne joues encore aucun perso dans Les Testeurs");
    await mine.getByRole("button", { name: /Tournicoti/ }).click();
    await expect(page.locator(".gm-fold")).toContainText("★ Tournicoti");
    // Greta : rangée dans la guilde depuis sa fiche (un perso = une guilde), en alt
    await page.locator(".gm-fold").getByRole("link", { name: "Gérer dans Mes persos" }).click();
    await expect(page.locator(".mp-list .card").filter({ hasText: "Tournicoti" })).toContainText("★");
    await page.locator(".mp-list .card").filter({ hasText: "Greta" }).click();
    await page.getByRole("button", { name: "Modifier le profil" }).click();
    // Greta vient de l'addon : nom, niveau, classe et race en lecture, avec un cadenas
    await expect(page.locator(".pe-locks")).toContainText("relevés par l'addon");
    await expect(page.locator("#f-guild")).toHaveValue("");
    await page.selectOption("#f-guild", { label: "Les Testeurs" });
    await expect(page.getByRole("group", { name: "Main ou alt dans la guilde" }).getByRole("button", { name: "Alt" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Valider le profil" }).click();
    await expect(page.locator(".fi-guild")).toHaveText("Les Testeurs · alt");
    // Ordre de la liste : flèche haut sur la poignée ⋮⋮ de Greta, gardé sur le compte ; puis glisser à la souris
    const cards = page.locator(".mp-list .card");
    const order = async () => (await (await page.request.get("/api/characters")).json()).characters.map((c: { name: string }) => c.name.split(" ")[0]);
    await page.getByRole("button", { name: "Déplacer Greta (flèches haut/bas)" }).press("ArrowUp");
    await expect(cards.first()).toContainText("Greta");
    await expect.poll(order).toEqual(["Greta", "Tournicoti"]);
    await page.reload();
    await expect(cards.first()).toContainText("Greta");
    const grip = (await page.getByRole("button", { name: "Déplacer Greta (flèches haut/bas)" }).boundingBox())!;
    const below = (await cards.last().boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2, below.y + below.height - 4, { steps: 8 });
    await page.mouse.up();
    await expect(cards.last()).toContainText("Greta");
    await expect.poll(order).toEqual(["Tournicoti", "Greta"]);
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/persos-par-groupe.png", fullPage: true });
    // Ancienne adresse de l'onglet Personnages : Guilde › Membres, par perso
    const gid = (await page.evaluate(() => localStorage.getItem("fr-guild")))!;
    await page.goto(`/groups/${gid}/persos`);
    await expect(page).toHaveURL(/\/membres\/persos$/);
    await expect(page.locator(".grow").filter({ hasText: "Greta" })).toContainText("alt");
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/mains-alts.png", fullPage: true });
    // Mes persos surlignés d'or ; la faction n'est plus sur chaque ligne
    await expect(page.locator(".grow.mine")).toHaveCount(2);
    await expect(page.locator(".grow .fac-img, .grow .fac")).toHaveCount(0);
    await expect(page.locator(".g-meta .g-fac")).toHaveText("Horde");
    // « Affichage · Mains + alts, Liste ▾ » regroupe Persos et Vue (refonte du 09/11) ; Mains seulement : l'alt disparaît
    const disp = page.getByRole("button", { name: /^Affichage · / });
    await expect(disp).toHaveText(/Affichage · Mains \+ alts, Liste/);
    await disp.click();
    await page.getByRole("group", { name: "Persos" }).getByRole("button", { name: "Mains", exact: true }).click();
    await expect(page.locator(".grow").filter({ hasText: "Greta" })).toHaveCount(0);
    await expect(disp).toHaveText(/Affichage · Mains, Liste/);
    await page.getByRole("group", { name: "Persos" }).getByRole("button", { name: "Mains + alts" }).click();
    // Pas de « Par joueur » dans la Vue des fiches : celui de la barre suffit ; un ancien choix « players » se lit « Liste »
    await expect(page.getByRole("group", { name: "Vue" }).getByRole("button")).toHaveText(["Liste", "Tuiles", "Par rôle"]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: "Vue" })).toHaveCount(0);
    await page.evaluate(() => localStorage.setItem("fr-view-group-chars", "players"));
    await page.reload();
    await page.getByRole("button", { name: /^Affichage · / }).click();
    await expect(page.getByRole("group", { name: "Vue" }).getByRole("button", { name: "Liste" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".grow").filter({ hasText: "Greta" })).toContainText("alt");
  });

  await test.step("raid : création, inscription et composition", async () => {
    await page.locator(".topnav").getByRole("link", { name: "Raids" }).click();
    await page.getByRole("button", { name: "+ Raid" }).click();
    await page.fill("#gr-name", "Molten Core");
    await page.getByRole("button", { name: "Créer le raid" }).click();
    await expect(page.getByRole("heading", { name: "Molten Core" })).toBeVisible();
    // Avant le raid : les inscriptions d'abord ; pas d'onglet Butin en « Journal » (refonte du 09/11)
    await expect(page.getByRole("tab", { selected: true })).toHaveText(/^Inscriptions/);
    await expect(page.getByRole("tab", { name: "Butin" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Bilan" })).toHaveCount(0);
    // Butin : passage en soft reserve dans Réglages (officier) ; l'onglet Butin apparaît
    await page.getByRole("tab", { name: "Réglages" }).click();
    await page.getByRole("radio", { name: "Soft reserve" }).click();
    await page.getByRole("tab", { name: "Butin" }).click();
    await expect(page.getByRole("heading", { name: "Soft reserve" })).toBeVisible();
    await expect(page.getByText("Aucune réservation pour l'instant.")).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/softres.png", fullPage: true });
    // Format du raid : 10 joueurs, 2 groupes ; besoins de la compo
    await page.getByRole("tab", { name: "Réglages" }).click();
    await page.getByRole("group", { name: "Format du raid" }).getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("tab", { name: "Compo" }).click();
    await expect(page.locator(".rgroup")).toHaveCount(2);
    await expect(page.locator(".cb-head")).toContainText("Compo");
    await expect(page.locator(".cb-need")).toContainText("Il manque");
    // Ma réponse, en haut de la page : le perso et la spé se changent d'un clic, puis trois statuts
    const answer = page.getByRole("region", { name: "Ta réponse" });
    await answer.getByRole("button", { name: "Changer de perso ou de spé" }).click();
    await page.selectOption("#ans-spec", "Feral Bear");
    await answer.getByRole("group", { name: "Ma réponse pour Molten Core" }).getByRole("button", { name: "Présent" }).click();
    await expect(answer.locator(".ans-state")).toHaveText("Présent avec Tournicoti Ventfeuille");
    await expect(answer.getByRole("button", { name: "Changer de perso ou de spé" })).toContainText("Tournicoti Ventfeuille · Feral Bear");
    await page.getByRole("tab", { name: /Inscriptions/ }).click();
    await expect(page.locator(".su-col").filter({ hasText: "Tank" })).toContainText("Tournicoti");
    await page.getByRole("tab", { name: "Compo" }).click();
    // L'officier place l'inscrit : le rôle affiché suit la spé choisie pour ce raid
    await page.getByRole("button", { name: "Ajouter Tournicoti Ventfeuille au raid" }).click();
    await expect(page.getByRole("button", { name: /Groupe 1, place 1 : Tournicoti/ })).toContainText("Tank");
    // Survol : niveau d'objet moyen et BiS du joueur
    await page.getByRole("button", { name: /Groupe 1, place 1 : Tournicoti/ }).hover();
    await expect(page.locator(".itip")).toContainText("Niveau d'objet moyen66");
    await expect(page.locator(".itip")).toContainText("BiS obtenus0/17");
    await page.mouse.move(0, 0);
    // Inscrit sans compte (fait depuis le bot Discord) : placé comme un perso du site
    await expect(page.getByRole("status").filter({ hasText: "Enregistré." })).toBeVisible();
    const raidId = page.url().split("/raids/")[1]!.split("/")[0]!;
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e" });
    await db.connect();
    await db.query(`INSERT INTO raid_signups (raid_id, discord_user_id, display_name, cls, spec, status) VALUES ($1, '720000000000000001', 'Chamy', 'Shaman', 'Enhancement DPS', 'present')`, [raidId]);
    // Consommable pour l'onglet Préparation (lot G)
    await db.query(`INSERT INTO game_items (id, name, quality, item_level, req_level, class_id, subclass_id, inventory_type) VALUES (13457, 'Greater Fire Protection Potion', 1, 48, 38, 0, 0, 0) ON CONFLICT DO NOTHING`);
    await db.end();
    await page.reload();
    // Glisser-déposer (refonte du 09/11) : du banc vers une place, puis d'une place à l'autre
    await page.locator(".rp-bi .slot").filter({ hasText: "Chamy" }).dragTo(page.getByRole("button", { name: "Groupe 2, place 1 : libre" }));
    await expect(page.getByRole("button", { name: /Groupe 2, place 1 : Chamy/ })).toBeVisible();
    await page.getByRole("button", { name: /Groupe 2, place 1 : Chamy/ }).dragTo(page.getByRole("button", { name: "Groupe 1, place 2 : libre" }));
    // Place compacte (refonte du 09/11) : le ✱ marque un inscrit sans compte
    await expect(page.getByRole("button", { name: /Groupe 1, place 2 : Chamy/ }).locator(".su-guest")).toHaveCount(1);
    await page.getByRole("button", { name: /^Couverture/ }).click();
    await expect(page.locator(".cov .it.on").filter({ hasText: "Windfury Totem" })).toBeVisible();

    // Compo publiée sur Discord, puis export pour le jeu
    // « Publier la compo » en bout de ligne des onglets (refonte du 28/12) ; l'en-tête dit les inscrits qui viennent
    await expect(page.locator(".rp-coming")).toContainText("2 viennent");
    await page.getByRole("button", { name: "Publier la compo" }).click();
    await expect(page.locator(".rp-meta")).toContainText("Compo publiée");
    await page.getByText("Export pour le jeu").click();
    await expect(page.locator("#ex-addon")).toHaveValue(/^FRR;1;[0-9a-f-]{36};0;Molten Core\nM;Tournicoti;DRUID;Tank;Feral Bear;1;1;present;site\nM;Chamy;SHAMAN;DPS;Enhancement DPS;1;2;present;discord\nEND;2$/);
    await expect(page.getByRole("textbox", { name: "Macro d'invitation 1" })).toHaveValue("/inv Tournicoti");
    await expect(page.getByText("À inviter à la main (inscrits sans compte, pseudo Discord) : Chamy.")).toBeVisible();
    // Préparation (lot G) : consommable demandé, qui est prêt, fiche de Ragnaros (Molten Core reconnu d'après le nom)
    await page.getByRole("tab", { name: "Préparation" }).click();
    await page.getByRole("button", { name: "+ Consommable" }).click();
    await page.getByRole("searchbox", { name: "Chercher un consommable" }).fill("fire protection");
    await page.getByRole("button", { name: "[Greater Fire Protection Potion]" }).click();
    // Suivi des consommables coupé d'office (allègement du 08/12/2026) : la liste, et une phrase à la place de « Qui est prêt »
    await expect(page.locator(".pr-off")).toContainText("Suivi des consommables coupé par la guilde");
    await page.getByRole("tab", { name: /^Ragnaros/ }).click();
    await page.getByRole("button", { name: "+ Ligne" }).click();
    await page.getByRole("textbox", { name: "Intitulé" }).fill("Tank principal");
    await page.getByRole("textbox", { name: "Intitulé" }).blur();
    await expect(page.getByRole("tab", { name: /^Ragnaros/ })).toContainText("1 ligne");
    await page.getByRole("combobox", { name: "Ajouter un perso : Tank principal" }).selectOption({ label: "Tournicoti Ventfeuille" });
    await expect(page.locator(".pr-prev")).toContainText("Tournicoti Ventfeuille verra en ciblant Ragnaros, et pendant le combat : « Tank principal »");
    // Temps réel : un second onglet ouvert sur le raid se met à jour sans recharger
    const other = await page.context().newPage();
    await other.goto(`/groups/${page.url().split("/groups/")[1]!.split("/")[0]}/raids/${raidId}/inscriptions`);
    await expect(other.locator(".ans-state")).toHaveText(/^Présent/);
    await page.waitForTimeout(500); // connexion en direct du second onglet établie
    // « En retard » est sous « Autre »
    await answer.getByRole("button", { name: /Autre réponse/ }).click();
    await page.getByRole("menuitemradio", { name: /En retard/ }).click();
    await expect(answer.locator(".ans-state")).toHaveText("En retard avec Tournicoti Ventfeuille");
    await expect(answer.getByRole("button", { name: "Autre réponse : En retard" })).toBeVisible();
    await expect(other.locator(".ans-state")).toHaveText("En retard avec Tournicoti Ventfeuille", { timeout: 5000 });
    await other.close();
    await page.getByRole("link", { name: "← Raids" }).click();
    await expect(page.locator(".gr-raid").filter({ hasText: "Molten Core" })).toContainText("En retard");
  });

  await test.step("groupe : raid récurrent", async () => {
    // Un seul formulaire : la case « Chaque semaine » en fait un raid récurrent
    await page.getByRole("button", { name: "+ Raid" }).click();
    await page.fill("#gr-name", "Zul'Gurub");
    await page.locator(".dt-day").nth(3).click();
    await page.getByRole("group", { name: "Heure du raid" }).getByRole("button", { name: "20:30" }).click();
    await page.locator(".gr-tog").click();
    await page.fill("#gr-lead", "14");
    await expect(page.locator(".gr-sum")).toContainText("chaque semaine");
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/nouveau-raid.png", fullPage: true });
    await page.getByRole("button", { name: "Créer le raid" }).click();
    await expect(page.getByRole("heading", { name: "Zul'Gurub" })).toBeVisible();
    await expect(page.locator(".rp-meta")).toContainText("20:30");
    await page.getByRole("link", { name: "← Raids" }).click();
    await page.getByRole("button", { name: /Récurrents \(1\)/ }).click();
    await expect(page.locator(".gr-recrow")).toContainText(/Zul'Gurub.*chaque .* 20:30/);
    await expect(page.locator(".gr-raid").filter({ hasText: "Zul'Gurub" }).first()).toBeVisible();
  });

  await test.step("Accueil : ce soir, inscription en un clic, ce qui bloque corrigé sur place", async () => {
    // Molten Core ce soir : sur l'Accueil, avec les trois statuts et « Autre »
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e" });
    await db.connect();
    await db.query(`UPDATE raids SET scheduled_at = now() + interval '3 hours' WHERE name = 'Molten Core' AND group_id = (SELECT id FROM groups WHERE name = 'Les Testeurs' ORDER BY created_at DESC LIMIT 1)`);
    await db.end();
    await page.locator(".topnav .nav").getByRole("link", { name: "Accueil" }).click();
    const agenda = page.getByRole("region", { name: "Aujourd'hui et demain" });
    const mc = agenda.locator("li.ag").filter({ hasText: "Molten Core" });
    await expect(mc).toContainText("2 viennent");
    // Statut choisi sur la page du raid, hors des trois boutons : affiché sur « Autre »
    await expect(mc.getByRole("button", { name: "Autre réponse : En retard" })).toBeVisible();
    await mc.getByRole("button", { name: "Peut-être" }).click();
    await expect(mc.getByRole("button", { name: "Peut-être" })).toHaveAttribute("aria-pressed", "true");
    // À faire : Greta n'a pas de spé, choisie sur place d'un clic
    const todo = page.getByRole("list", { name: "Pour toi" });
    await expect(todo).toContainText("Greta · pas de spé : choisis-la pour t'inscrire");
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/accueil.png" });
    await todo.getByRole("group", { name: "Spé de Greta" }).getByRole("button", { name: "Restoration" }).click();
    await expect(page.getByText("Greta · pas de spé")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Mes persos" })).toContainText("Greta");
    await page.reload();
    await expect(page.getByRole("region", { name: "Aujourd'hui et demain" }).locator("li.ag").filter({ hasText: "Molten Core" })
      .getByRole("button", { name: "Peut-être" })).toHaveAttribute("aria-pressed", "true");
    // Nouveautés : point doré tant que pas lues, panneau à l'ouverture
    const news = page.getByRole("button", { name: "Nouveautés (non lues)" });
    await news.click();
    await expect(page.getByRole("region", { name: "Nouveautés" })).toContainText("Le site fait peau neuve");
    await expect(page.getByRole("region", { name: "Nouveautés" })).toContainText("Un onglet Options en jeu");
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/groupes-news.png" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Nouveautés", exact: true })).toBeVisible();
    // Téléphone : les cinq entrées en bas, rien ne déborde ; Guilde › par perso
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".tabbar a")).toHaveText(["Accueil", "Sorties", "Raids", "Guilde", "Persos"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/accueil-mobile.png" });
    await page.locator(".tabbar").getByRole("link", { name: "Guilde" }).click();
    await page.getByRole("group", { name: "Par perso ou par joueur" }).getByRole("button", { name: "Par perso" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Tournicoti" }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1360, height: 900 });
  });

  await test.step("bilan du raid relevé par l'addon : collé, puis page du raid et Raids › Présence", async () => {
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL_E2E ?? "postgres://forever:forever@localhost:5432/forever_e2e" });
    await db.connect();
    const { id: raidId, at } = (await db.query(`SELECT id, extract(epoch from scheduled_at)::int AS at FROM raids WHERE name = 'Molten Core' AND group_id = (SELECT id FROM groups WHERE name = 'Les Testeurs' ORDER BY created_at DESC LIMIT 1)`)).rows[0];
    await db.end();
    const frb = sealText(`FRB;1;${raidId};${at - 600};${at + 3 * 3600};Tournicoti;Molten Core\nA;Tournicoti;${at - 600};${at + 3 * 3600};190\nA;Chamy;${at + 1800};${at + 3 * 3600};150\nL;16866;Tournicoti;${at + 1200};Lucifron\nEND;3`);
    await page.locator(".topnav").getByRole("link", { name: "Mes persos" }).click();
    await page.evaluate(text => {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      (document.activeElement as HTMLElement | null)?.blur();
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
    }, frb);
    const dialog = page.getByRole("dialog", { name: "Synchro" });
    await expect(dialog).toContainText("Bilan de Molten Core");
    await expect(dialog).toContainText("2 présents · 1 objet");
    await dialog.getByRole("button", { name: "Enregistrer le bilan" }).click();
    await expect(dialog).toContainText("Bilan de Molten Core · enregistré · 2 présents, 1 objet · sans fiche : Chamy");
    await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page.locator(".topnav").getByRole("link", { name: "Raids" }).click();
    await page.locator(".gr-raid").filter({ hasText: "Molten Core" }).click();
    await page.getByRole("tab", { name: "Bilan" }).click();
    const bilan = page.getByRole("region", { name: "Bilan du raid" });
    await expect(bilan).toContainText("Helm of Might");
    await expect(bilan).toContainText("Lucifron");
    await expect(bilan.getByRole("row", { name: /Tournicoti.*Présent/ })).toBeVisible();
    if (process.env.SHOTS) await bilan.screenshot({ path: "test-results/shots/bilan.png" });
    await page.getByRole("link", { name: "← Raids" }).click();
    await page.getByRole("tab", { name: "Présence" }).click();
    await expect(page).toHaveURL(/\/raids\/presence$/);
    await expect(page.getByRole("row", { name: /Tournicoti.*1\/1.*Helm of Might/ })).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/presence.png" });
    // Ancienne adresse de l'onglet Présence & butin
    await page.goto(page.url().replace(/\/raids\/presence$/, "/presence"));
    await expect(page).toHaveURL(/\/raids\/presence$/);
    // Téléphone : le tableau défile seul, jamais la page
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.getByRole("tab", { name: /À venir/ }).click();
  });

  await test.step("absences déclarées : chaque semaine, puis retirée (en haut de la page Raids)", async () => {
    await page.locator(".topnav").getByRole("link", { name: "Raids" }).click();
    await page.getByRole("button", { name: /^Mes absences/ }).click();
    const ab = page.getByRole("region", { name: "Mes absences" });
    await expect(ab).toContainText("aucune de prévue");
    await ab.getByRole("button", { name: "+ Déclarer une absence" }).click();
    await ab.getByRole("button", { name: "Chaque semaine" }).click();
    await ab.getByRole("group", { name: "Jours d'absence" }).getByRole("button", { name: "ven." }).click();
    await page.fill("#ab-why", "Travail");
    await ab.getByRole("button", { name: "Enregistrer" }).click();
    await expect(ab).toContainText("chaque vendredi");
    await expect(ab).toContainText("Travail");
    if (process.env.SHOTS) await page.screenshot({ path: "test-results/shots/absences.png" });
    await expect(page.getByRole("button", { name: /^Mes absences/ })).toHaveText("Mes absences · 1");
    await ab.getByRole("button", { name: /Retirer l'absence/ }).click();
    await expect(ab).toContainText("aucune de prévue");
    await page.locator(".topnav").getByRole("link", { name: "Guilde" }).click();
  });

  await test.step("groupe : Administration en sept sections, code de liaison d'un salon Discord", async () => {
    await page.getByRole("link", { name: "Administration" }).click();
    await expect(page.getByRole("heading", { name: "Invitations" })).toBeVisible();
    await expect(page.locator(".adm-nav button")).toHaveCount(7);
    // Guilde : le nom, la guilde du jeu (pas encore liée) et la zone sensible au même endroit
    await page.locator(".adm-nav").getByRole("button", { name: /^Guilde/ }).click();
    await expect(page.getByRole("region", { name: "Guilde du jeu" })).toContainText("Non liée");
    await expect(page.getByRole("button", { name: "Supprimer la guilde" })).toBeVisible();
    await page.locator(".adm-nav").getByRole("button", { name: /^Discord/ }).click();
    await expect(page.getByRole("heading", { name: "Salon Discord" })).toBeVisible();
    // Sans Discord lié à son compte, l'officier est invité à le lier d'abord (le bot vérifie qui tape la commande)
    await page.locator("section[aria-labelledby=dc-title]").getByRole("button", { name: "Générer un code de liaison" }).click();
    await expect(page.locator("section[aria-labelledby=dc-title] .alert.info")).toContainText("lie d'abord ton propre Discord");
    // Salon des commandes d'artisanat (lot F) : même liaison, bloc à part
    await expect(page.getByRole("heading", { name: "Salon des commandes d'artisanat" })).toBeVisible();
    await page.goto("/account?section=discord");
    await expect(page.getByRole("heading", { name: "Discord et messages" })).toBeVisible();
    await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "Discord et messages" }) })).toContainText("Non lié");
  });

  await test.step("Compte & sécurité : les inscriptions faites en jeu peuvent passer par un officier (activé d'office, se coupe, se remet)", async () => {
    await page.goto("/account?section=appareils");
    const block = page.locator("section").filter({ has: page.getByRole("heading", { name: "Inscriptions faites en jeu" }) });
    await expect(block).toContainText("Sans Roster Companion, ton addon confie tes inscriptions à un officier de ta guilde qui a l'appli : il les transmet au site.");
    const toggle = block.getByRole("checkbox", { name: /Mes inscriptions faites en jeu peuvent passer par un officier/ });
    await expect(toggle).toBeChecked();
    // La case suit le compte (elle bascule une fois le réglage enregistré) : clic, puis attente de l'état
    await toggle.click();
    await expect(block.getByRole("status")).toContainText("Réglage enregistré.");
    await expect(toggle).not.toBeChecked();
    // Rechargée : le réglage est bien gardé sur le compte
    await page.reload();
    await expect(toggle).not.toBeChecked();
    await expect(block).toContainText("Coupé : elles ne partent qu'avec ton export (copier-coller).");
    await toggle.click();
    await expect(block.getByRole("status")).toContainText("Réglage enregistré.");
    await expect(toggle).toBeChecked();
    await page.reload();
    await expect(toggle).toBeChecked();
  });

  await test.step("menu du compte : thème et déconnexion", async () => {
    await page.locator(".acct-btn").click();
    await page.locator(".acct-menu").getByRole("button", { name: "Sombre" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.locator(".acct-menu").getByRole("button", { name: "Se déconnecter" }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
});

test("les en-têtes de sécurité de production sont bien appliqués", async ({ page }) => {
  const res = await page.goto("/login");
  const h = res!.headers();
  expect(h["content-security-policy"]).toContain("default-src 'self'");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect(page.getByRole("heading", { name: /connexion/i })).toBeVisible();
});
