import { expect, test } from "@playwright/test";

/**
 * Connexion avec Battle.net (simulé par e2e/blizzard-mock.mjs) : elle reste après l'allègement du 08/12, même sans
 * l'import des persos de Roster. Un compte Forever peut ne pas avoir de mot de passe.
 */
test("connexion avec Battle.net : le bouton est proposé, le compte est créé, l'Accueil s'ouvre", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Se connecter avec Battle.net" }).click();
  // Sans guilde : la page Bienvenue ; le compte porte le nom du BattleTag
  await expect(page).toHaveURL(/\/bienvenue$/);
  await expect(page.getByRole("button", { name: /Testeur/ })).toBeVisible();
});
