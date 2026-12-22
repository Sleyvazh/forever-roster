# Bilan rempli à la main — plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** un officier note à la main le butin et la présence d'un raid passé, avec ou sans bilan de l'addon.
**Architecture:** deux tables (`manual_loot`, `manual_presence`). Une seule lecture, `lib/raid-books.ts`, réunit bilan de l'addon, receveurs changés et saisies ; tous les écrans passent par elle.
**Spec:** `docs/superpowers/specs/2026-12-22-butin-main-design.md` ; maquette `maquette-butin-main.png`.

## Global Constraints

Migration **0066**, Nouveauté **n°102**, addon inchangé. Textes FR + EN (`i18n-check`). Noms de test inventés. TDD. Officiers seulement.

## Review Focus

1. Un bilan de l'addon arrive après la saisie : objets gardés, comptés une fois (tâche 2).
2. Joueur de passage du même prénom qu'un perso de la guilde (tâche 2).
3. Deux exemplaires du même objet au même perso, l'addon n'en a vu qu'un : deux comptés (tâche 2).
4. Perso inscrit au banc mais coché présent : présent (tâche 2).
5. Liste collée : nom d'objet avec virgule, tiret ou deux-points ; lien Wowhead ; ordre inversé (tâche 1).

- [ ] **1. game-data** `manual-loot.ts` : `LOOT_HOWS`, `howToLoot(how)`, `parseLootLines(text)`, `closestName`. Tests.
- [ ] **2. API lecture** : tables, migration, `raid-books.ts` (`raidBooks(db, { groupId | raidIds, since?, limit? })`, `bookReceiver`), branchée dans loot-count, raidLogView, /attendance, /sheet, SR+, résumé public, cases BiS ; fusion de fiches. Tests `manual-loot.test.ts`, anciens tests verts.
- [ ] **3. API écriture** `routes/raid-manual.ts` : GET `…/manual`, GET `…/manual/items?q=`, POST/PATCH/DELETE `…/manual-loot`, POST `…/manual-loot/parse`, PUT `…/manual-presence`. Journal. Tests.
- [ ] **4. Site** : `ManualLog.tsx` (trois fenêtres), `RaidLog.tsx` (bilan vide, à la main, mixte), onglet Bilan dès l'heure passée pour les officiers, Nouveauté, textes, e2e `butin-main.spec.ts`.
- [ ] **5. full.sh, relecture finale, livraison** (push de la branche, sinon patch), registre.
