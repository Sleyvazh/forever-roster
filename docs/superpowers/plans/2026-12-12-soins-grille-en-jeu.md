# Onglet « Soins » en jeu en grille — plan de travail

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal :** remplacer la liste à boutons de l'onglet « Soins » par la grille du site (maquette v5, piste A).
**Architecture :** `HealsUI.lua` gagne un modèle de l'onglet (`HU.TabModel()`, données pures) et un dessin
(`HU.BuildTab(page)`, `HU.RefreshTab(page)`) ; `UI.lua` construit la page avec eux au lieu de la liste.
**Spec :** `docs/superpowers/specs/2026-12-12-soins-grille-en-jeu-design.md`.

## Global Constraints
- Addon 1.8.1, Nouveauté n°95 (n°94 pris entre-temps par Companion Linux), pas de migration ; textes en français et en anglais (`Locale_en.lua`, `locale_check`).
- Aucun changement à Heals.lua (retouches, messages) ni au cadre.

## Review Focus
1. Raid de 40 (8 groupes) dans une fenêtre étroite : la grille reste lisible (colonnes réduites), rien ne déborde du cadre.
2. Classe inconnue (joueur pas dans le raid, raid d'essai) : toutes les dissipations cliquables, pas d'erreur.
3. Joueur sans droit : aucun clic ne change le plan.

### Task 1 : modèle et dessin de la grille
**Files :** Modify `addon/ForeverRoster/HealsUI.lua`, `addon/ForeverRoster/UI.lua`, `addon/ForeverRoster/Locale_en.lua`,
`addon/tests/wow_sim.lua`.
**Produces :** `HU.TabModel()` → `{ entries = { { label, n | boss } }, index, title, canEdit, shownToAll, columns = { { key, kind, label, sub, dispel } },
rows = { { name, cls (fichier du jeu), classLabel, absent, dispelOnly, cells = { [key] = { state = "on"|"off"|"na"|"warn", changed } } } },
absents = { name }, absentTanks = { name }, pending, noAddon = { name } }` ; `HU.SelectPlan(i)`, `HU.Click(name, key)`,
`HU.SetShownToAll(on)` ; `HU.BuildTab(page)`, `HU.RefreshTab(page)`.
- [x] Tests (rouges) dans wow_sim : colonnes et leurs titres (Tanks / tank 1, groupes 1 à 4 pour 20 joueurs, 8 pour 40,
  dissipations) ; cellules « na » pour une classe connue qui ne peut pas, toutes cliquables si classe inconnue ; « warn »
  pour la case d'un absent ; clic → changé (contour) et `pending` ; liste des plans (base, Ragnaros, boss de fiche) ;
  « Montrer ce plan à tout le raid » ; joueur sans droit : clic sans effet ; dessin sans erreur avec les titres affichés.
- [x] Modèle, dessin, branchement dans UI.lua, traductions ; tests verts (5 tests Lua + luac).
- [x] Commit, version 1.8.1, CHANGELOG, Nouveauté n°95, vérification complète, patch.
