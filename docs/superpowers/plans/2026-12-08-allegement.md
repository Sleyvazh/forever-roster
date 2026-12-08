# Allègement et suivi des consommables : plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** retirer les quêtes de guilde, la Course au 60 / Palmarès et Roster (WoW Retail) du site, du bot, de l'addon
et de Roster Companion, et faire du suivi des consommables un réglage de la guilde (coupé par défaut) avec l'accord de
chaque joueur ; un seul patch.

**Architecture :** suppressions guidées par le compilateur (le type `Game` réduit à `"forever"` fait apparaître chaque
branche Retail), une seule migration 0055 générée à la fin des changements de schéma, puis les consommables : deux
colonnes, une petite bibliothèque côté API (`lib/consumables.ts`) qui décide de ce qui se garde, une ligne `U` dans le
FRG pour l'addon 1.7.9.

**Tech Stack :** Fastify + Drizzle (PostgreSQL), React, discord.js, Lua 5.1 (addon), Vitest, Playwright.

**Spec :** `docs/superpowers/specs/2026-12-08-allegement-design.md` (copie dans le projet : `claude/allegement-design.md`).

## Global Constraints

- Base : `origin/main` = dab3cb1. Branche locale `allegement`, **jamais poussée** ; livraison en fichier `.patch`
  (`git format-patch --stdout origin/main`), vérifié par `git am` sur un arbre propre de dab3cb1 (arbre identique).
- Commits au nom de `Sleyvazh <122741471+Sleyvazh@users.noreply.github.com>`, terminés par
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et
  `Claude-Session: https://claude.ai/code/session_01A13akkkxskdMvHN7dJHyAH`.
- Numéros : migration **0055**, addon Forever Roster **1.7.9**, Nouveautés **n°88** (allègement) et **n°89**
  (consommables).
- Textes en français correct, traduits en anglais (`apps/web/src/i18n/en.json` indent 1, `apps/api/src/i18n/en.json`,
  `apps/bot/src/i18n/en.json`, `addon/ForeverRoster/Locale_en.lua`) ; `node scripts/i18n-check.mjs` vert.
- Gardés : connexion Battle.net, annonces Discord des montées de niveau, résumé Warcraft Logs, fiches de boss, BiS,
  Artisans, Sorties, Banque, Sondages, colonnes `game` (valeur `forever`).
- Consommables : réglage **coupé par défaut** ; accord **à donner** (null = pas répondu) ; « ne partage pas » pour
  refus et attente mêlés ; jamais de nom en raid pour ceux qui ne partagent pas.

## Review Focus

1. Addon 1.7.8 (pas encore à jour) qui reçoit un FRG sans `J`/`K` et avec `U` : aucune erreur, ni quête ni ligne
   inconnue affichée (test Lua avec l'ancien `Format.lua` de dab3cb1 sur le nouveau `sample.frg`, tâche 10).
2. Joueur dans deux guildes, d'accord dans une seule : seuls les persos rangés dans celle-là gardent leurs quantités
   (test API, tâche 8).
3. Officier qui coupe puis rallume le suivi : quantités effacées à la coupure, accords gardés (c'est le choix du
   joueur) ; au rallumage, ceux qui avaient accepté sont de nouveau comptés (test API, tâche 8).
4. Lien ancien `/groups/:id/membres/course` (Discord, favoris) : renvoie vers Guilde › Membres, sans page vide
   (e2e, tâche 3).
5. Bilan collé par un ancien addon avec les quantités de joueurs sans accord : quantités écartées à l'import, le reste
   du bilan (présence, butin) intact (test API, tâche 8).

---

### Task 1 : Archive et registre

**Files :** aucun fichier du dépôt.

- [ ] **Step 1 :** `git archive --format=zip --prefix=forever-roster-dab3cb1/ -o /mnt/user-data/outputs/forever-roster-avant-allegement-dab3cb1.zip dab3cb1` ; vérifier qu'il contient `addon/Roster/`, `apps/api/src/routes/quests.ts`, `apps/web/src/components/GuildRace.tsx`.
- [ ] **Step 2 :** l'envoyer à Flo (SendUserFile) et, si l'ordinateur de Flo répond, l'écrire dans `C:\Users\audre\Pictures\WoWicons\Claude outputs`.
- [ ] **Step 3 :** registre `claude/patchs-en-attente.md` : homelab abandonné, allègement repris (numéros déjà réservés).

### Task 2 : Quêtes de guilde retirées

**Files :**
- Delete : `apps/api/src/routes/quests.ts`, `apps/api/src/lib/quests.ts`, `apps/api/src/internal-quests.ts`, `apps/api/test/quetes.test.ts`, `apps/bot/src/quests.ts`, `apps/bot/src/quests-core.ts`, `apps/bot/test/quetes.test.ts`, `packages/game-data/src/quests.ts`, `packages/game-data/src/quests.test.ts`, `apps/web/src/components/Quests.tsx`, `e2e/quetes.spec.ts`.
- Modify : `apps/api/src/db/schema.ts` (tables `quests`, `quest_takers`, `quest_notices` ; colonnes `groups.quests_*`, `quest_creators`), `app.ts`, `internal.ts`, `lib/audit.ts`, `lib/channels.ts`, `lib/events.ts`, `lib/purges.ts`, `routes/addon.ts`, `routes/groups.ts`, `routes/bis.ts` ; `apps/bot/src/{api,commands,main}.ts` ; `packages/game-data/src/{index,addon}.ts` (lignes FRG `J`/`K` plus écrites), `share.test.ts` et `addon-bis.test.ts` (attendus sans `J`/`K`) ; `apps/web/src/{api,live}.ts`, `components/{AdminSections,Bis,PlayerSheet,Outings}.tsx`, `pages/GuildPages.tsx` (onglet Quêtes), `styles.css` ; `e2e/guilde.spec.ts`.

**Interfaces :** Produces : `groupAddonExport(…)` sans le champ `quests` de son dernier argument (`{ bisLists, sources }`).

- [ ] **Step 1 :** retirer ; `npm run typecheck` guide le reste (aucune référence à `quest` de guilde ; les provenances BiS de type `quest` restent).
- [ ] **Step 2 :** `addon/tests/sample.frg` régénéré par `share.test.ts` (sans `J`/`K`).
- [ ] **Step 3 :** `npm test` vert (game-data, API, bot, web) ; commit « Allègement : les quêtes de guilde retirées ».

### Task 3 : Course au 60 / Palmarès retirée

**Files :**
- Delete : `apps/web/src/components/GuildRace.tsx` après avoir déplacé `CharName` dans `apps/web/src/components/CharName.tsx` (importé par `GuildMembers.tsx`, `SyncPanel.tsx` et les autres utilisateurs).
- Modify : `apps/web/src/components/GuildMembers.tsx` (vue `course` retirée de `GuildView`), `pages/GuildPages.tsx` (onglets « Course » et « Palmarès »), `pages/HomePage.tsx` (carte de la course et « jour N de la course »), `App.tsx` / `guild.ts` (`useGuildRace`, route) ; `apps/api/src/routes/guild.ts` (`GET /:id/guild/race`, bloc `race` de l'Accueil), `lib/guild.ts` (`computeRace`, `raceChar`, `raceCompare` et ce qui ne sert qu'à eux), schéma : colonne `guild_games.podium` ; `packages/game-data/src/guild.ts` (types `GuildRaceResponse`, `RaceChar`, `RacePodiumPlace`…, fonctions qui ne servent plus) ; `apps/bot/src/race.ts` → `levels.ts` (même code, pied « {guilde} · {quand} » sans « Course au 60 ») ; `apps/api/src/internal-guild.ts` (lien de l'annonce : `/groups/<id>/membres`) ; `components/GuildAdmin.tsx` (titre « Annonces des montées de niveau », textes qui parlent de la course).
- Test : `e2e/guilde.spec.ts`, tests de l'API et du bot qui portaient sur la course.

**Interfaces :** Produces : `CharName` exporté par `apps/web/src/components/CharName.tsx` (mêmes props). Gardés : `announcedLevels`, `raceDateText`, `daysSinceLaunch`, `LAUNCH_AT`, `RACE_START` (annonces).

- [ ] **Step 1 :** test e2e : `/groups/<id>/membres/course` affiche Guilde › Membres ; l'Accueil n'a ni « Course au 60 » ni « de la course ».
- [ ] **Step 2 :** le voir échouer ; retirer ; le route `course` redirige vers `membres` (`<Navigate replace>`).
- [ ] **Step 3 :** test du bot : l'annonce d'un 60 n'a plus « Course au 60 » dans son pied et pointe vers `/membres`.
- [ ] **Step 4 :** `npm test` + e2e guilde verts ; commit « Allègement : la Course au 60 retirée, les annonces de niveau gardées ».

### Task 4 : Roster retiré (game-data et API)

**Files :**
- Delete : `packages/game-data/src/{retail,retail.test,roster-addon,roster-addon.test}.ts` ; `apps/api/src/routes/battlenet-import.ts`, `lib/blizzard.ts` (si seul l'import s'en sert ; la connexion Battle.net reste dans `routes/battlenet.ts`), `db/roster-preview-cli.ts`, `gamedata/retail-icons{,-cli}.ts`, `gamedata/blp.ts` (si seul Retail), tests `retail`, `retail-icons`, `roster-addon`, `battlenet-import`, `sites`.
- Modify : `packages/game-data/src/site.ts` (`Game = "forever"`, `SITE_INFO` sans `retail`, `GameLang`/`GameLangPref` déplacés ici depuis `retail.ts`), `games.ts` (signatures gardées, branches Retail retirées), `share.ts`, `raidlog.ts`, `loot.ts`, `raid.ts`, `core.ts`, `addon-errors.ts`, `test-signer.ts` ; API : `config.ts` (`RETAIL_ORIGIN` retiré), `lib/site.ts` (un seul site ; `otherSite` retiré), `tsup.config.ts`, routes et libs que le compilateur signale ; schéma : table `bnet_imports`, colonnes `users.roster_preview` et `users.game_lang` (réglage propre à Roster), checks `game` ramenés à `'forever'`.

**Interfaces :** Produces : `type Game = "forever"` ; `GameLang`, `GameLangPref` exportés par `site.ts` ; `/api/site` répond `{ game, name, open, origin, contact }` (plus de `other`, plus de `preview`).

- [ ] **Step 1 :** réduire `Game` ; `npm run typecheck -w packages/game-data -w apps/api` guide les retraits.
- [ ] **Step 2 :** test API : `GET /api/auth/battlenet/start` répond toujours (connexion gardée) ; `POST /api/battlenet/import` n'existe plus (404).
- [ ] **Step 3 :** tests game-data et API verts ; commit « Allègement : Roster retiré de l'API et des données du jeu ».

### Task 5 : Roster retiré (site, bot, Companion)

**Files :**
- Delete : `apps/web/src/components/{BnetImport,RetailCharacter,RetailFormat}.tsx`, favicons et icônes Roster de `apps/web/public` (`favicon-roster.svg`, `apple-touch-icon-roster.png`, accueil public Retail), `apps/bot/test/emojis-retail.test.ts`, `e2e/{sites,captures-roster}.spec.ts`.
- Modify : `apps/web/src/site.ts` (plus de `guess` Retail ni d'accès anticipé ; `useApplySite` sans `site-retail`), `gameText.ts`, `i18n/game.ts`, `auth.tsx`, `App.tsx`, `components/{CopyForGame,DiscordLink,GroupRaids,GroupRoster,Icons,Logo,Loot,PlayerSheet,RaidExport,RaidLog,RaidPrep,RaidSummary,Report,SyncPanel,TemplateChannel,TopBar}.tsx`, `pages/{AccountPage,AddonPage,CharactersPage,GroupPage,GuildPages,MyCharsPage,RaidPage}.tsx` (section « Noms du jeu » retirée), `styles.css` (`.site-retail`), `public/landing/landing.css`, `vite.config.ts`, `addon-zip.ts` (plus de zip Roster) ; bot : `emojis.ts`, `flow.ts`, `render.ts`, `main.ts`, `commands.ts` ; Companion : `apps/companion/src/{MainView,Options,Setup,api,demo}.tsx|ts` (onglet et lignes « Retail · bientôt » retirés, `Game = "forever"`), sans toucher à la version publiée (Flo la sortira).

- [ ] **Step 1 :** `npm run typecheck` (web, bot) et `npm run build -w apps/companion` verts.
- [ ] **Step 2 :** tests web, bot verts ; e2e de connexion (Battle.net toujours proposé si configuré) ; commit « Allègement : Roster retiré du site, du bot et de Companion ».

### Task 6 : Roster retiré (addon, CI, infra, docs)

**Files :**
- Delete : `addon/Roster/`, `addon/tests/{roster_format_test,roster_sim,roster_ui_test}.lua`, `addon/tests/sample.{rrg,rrr,rrb}`.
- Modify : `addon/shared/*` (ce qui ne servait qu'à Roster), `addon/tests/locale_check.lua`, `addon/README.md` ; `.github/workflows/ci.yml` (tests Lua et `git diff` Roster), `.github/workflows/curseforge.yml` (ForeverRoster seulement), `infra/Caddyfile` (bloc et accueil Retail), `docker-compose.yml`, `scripts/{deploy,launch-check,i18n-check}.{sh,mjs}`, `e2e/{start,serve}.mjs` (`RETAIL_ORIGIN`, Battle.net simulé gardé pour la connexion), `docs/{addon-format,architecture,operations,lancement-forever}.md`, `README.md`, `SECURITY.md`, `apps/companion/README.md`.

- [ ] **Step 1 :** `for f in addon/ForeverRoster/*.lua addon/shared/*.lua; do luac5.1 -p "$f"; done` et les tests Lua restants verts.
- [ ] **Step 2 :** `grep -rniE "retail|roster\.sleyvazh|RETAIL_ORIGIN" --exclude-dir={node_modules,dist,.git,drizzle}` ne trouve plus que l'historique (Nouveautés, CHANGELOG, specs et plans passés) ; commit « Allègement : l'addon Roster et sa CI retirés ».

### Task 7 : Schéma et migration 0055

**Files :** `apps/api/src/db/schema.ts`, `apps/api/drizzle/0055_allegement.sql` (+ `meta`).

- [ ] **Step 1 :** schéma : `groups.consumablesTracking: boolean("consumables_tracking").notNull().default(false)` ; `groupMembers.consumablesConsent: boolean("consumables_consent")` (null = pas répondu).
- [ ] **Step 2 :** `npx drizzle-kit generate --name allegement` (dans `apps/api`) ; vérifier que le SQL supprime bien les tables et colonnes des tâches 2 à 4 et rien d'autre ; ajouter après `--> statement-breakpoint` : `DELETE FROM groups WHERE game <> 'forever'`, `DELETE FROM characters WHERE game <> 'forever'` (avant les checks), `UPDATE characters SET consumables = '{}'::jsonb, consumables_at = NULL`, `UPDATE raid_logs SET consumable_call = NULL`.
- [ ] **Step 3 :** migrer une base vide et une base de dab3cb1 avec des données Retail et des quêtes (script de test local) ; tests API verts ; commit « Allègement : migration 0055 ».

### Task 8 : Consommables, côté API

**Files :**
- Create : `apps/api/src/lib/consumables.ts`, `apps/api/src/routes/consumables.ts`, `apps/api/test/consommables.test.ts`.
- Modify : `lib/addon-import.ts` (ligne `K` du FRC, appel du FRB), `routes/raidlogs.ts`, `routes/prep.ts`, `routes/addon.ts` (ligne `U`), `routes/week.ts` (à faire `consent`), `app.ts` ; `packages/game-data/src/addon.ts` (`groupAddonExport` : `consumableSharers`) et `share.ts` (`U` dans la forme signée, sans traitement) ; `docs/addon-format.md`.

**Interfaces :** Produces :
- `lib/consumables.ts` : `trackingOf(db, groupId): Promise<boolean>` ; `sharingCharacters(db, groupId): Promise<{ id: string; name: string }[]>` (persos rangés dans la guilde dont le joueur a `consumables_consent = true`, `[]` si le suivi est coupé) ; `mayStoreCounts(db, characterId): Promise<boolean>` ; `clearCounts(db, groupId, userId?)` (quantités des persos rangés dans la guilde, d'un joueur ou de tous, et leurs entrées dans `raid_logs.consumable_call` des raids de la guilde).
- Routes (`/api/groups/:id/consumables`) : `GET` → `{ tracking: boolean; consent: boolean | null; counts?: { accepted: number; refused: number; pending: number } }` (`counts` pour les officiers) ; `PUT` `{ tracking: boolean }` (officiers ; couper appelle `clearCounts(groupId)` ; journal) ; `PUT /consent` `{ consent: boolean }` (membre ; `false` appelle `clearCounts(groupId, userId)`).
- `GET /api/account/consumables` → `{ groups: { id: string; name: string; tracking: boolean; consent: boolean | null }[] }` (guildes Forever du joueur).
- `week` : à faire `{ kind: "consent"; groupId: string; groupName: string }` quand le suivi est activé et l'accord null.
- Préparation : `PrepData.tracking: boolean` ; ligne `source: "noconsent"`, `counts: null` pour un inscrit sans accord.
- FRG : `U;<prénoms>` (gameName, triés, sans doublon) seulement si le suivi est activé, même vide (`U;`) ; après `V`, avant `M` ; hors du compte de `END` ; signée. Les lignes `C` (liste demandée) partent toujours, suivi coupé compris.

- [ ] **Step 1 :** tests (Vitest) : `PUT consumables` refusé à un membre (403) ; coupé par défaut (`tracking: false`) ; import FRC `K` ignoré sans accord, gardé avec ; FRB : entrée d'un joueur sans accord écartée, présence et butin gardés (Review Focus 5) ; deux guildes (Review Focus 2) ; couper efface, rallumer garde les accords (Review Focus 3) ; retrait d'accord efface ; `U` absent si coupé, `U;Greta` avec accord ; à faire `consent` seulement si activé et null.
- [ ] **Step 2 :** les voir échouer ; implémenter ; `sample.frg` régénéré (avec `U`).
- [ ] **Step 3 :** tests verts ; commit « Consommables : réglage de la guilde et accord du joueur (API) ».

### Task 9 : Consommables, côté site

**Files :** `apps/web/src/pages/GuildPages.tsx` (`AdminKey` + `"addon"`, section « Addon »), `apps/web/src/components/ConsumablesSettings.tsx` (créé : réglage et décompte), `pages/HomePage.tsx` (ligne « Consommables » de « Pour toi »), `pages/AccountPage.tsx` (section « Consommables »), `components/RaidPrep.tsx` (`tracking`, « ne partage pas », phrase du suivi coupé), `i18n/en.json`, `e2e/consommables.spec.ts` (créé).

Textes (maquettes du 08/12) : Administration › Addon « Suivi des consommables par l'addon » ; choix « Activé, avec l'accord de chacun » / « Coupé » ; « Accord des membres : {a} acceptent · {r} refusent · {p} n'ont pas encore répondu » ; Accueil « Consommables · la guilde aimerait que ton addon compte tes flacons et potions », sous-titre « ceux demandés pour les raids, dans tes sacs et ta banque ; visible des membres dans l'onglet Préparation », boutons « Accepter » / « Refuser » ; Compte « Consommables », « {guilde} : mon addon peut compter mes consommables », « Coupé : rien n'est compté ni envoyé, et ce qui l'a été est effacé. », « {guilde} : suivi coupé par la guilde » ; Préparation « ne partage pas », et suivi coupé : « Suivi des consommables coupé par la guilde (Administration › Addon) : l'addon ne compte rien et il n'y a pas d'appel en raid. Chacun voit la liste pour savoir quoi apporter. »

- [ ] **Step 1 :** e2e : l'officier active le suivi ; le membre voit la ligne et accepte ; la Préparation montre ses quantités après un FRC ; un autre membre « ne partage pas » ; l'officier coupe : la phrase remplace le tableau.
- [ ] **Step 2 :** implémenter ; e2e et tests web verts ; captures pour Flo ; commit « Consommables : Administration › Addon, Accueil, Compte, Préparation ».

### Task 10 : Addon 1.7.9

**Files :** `addon/ForeverRoster/{Format,Group,Raid,RaidUI,UI,Bis,Core,Test,Locale_en}.lua`, `ForeverRoster.toc` (1.7.9), `CHANGELOG.md`, `addon/tests/{format_test,wow_sim}.lua`.

**Interfaces :** Consumes : ligne `U` (tâche 8). Produces : `g.sharers` (table prénom → true) et `g.tracking = true` quand le bloc a une ligne `U` ; `G.SharesConsumables(): boolean` (le perso connecté est dans un `sharers`) ; `RA.CallSummary()` renvoie aussi `private` (membres du raid absents de `sharers`).

- [ ] **Step 1 :** tests Lua : `ParseFRG` lit `U` ; sans `U`, `CountConsumables` ne compte rien et efface `c.consumables`, `ConsumableLines` vide ; `CQ` sans accord : pas de `CR` ; le chef classe en `private` ceux absents de `U`, `AnnounceMissing` ne les nomme pas ; plus de quêtes (`J`/`K` ignorées) ; Review Focus 1 : l'ancien `Format.lua` (copie de dab3cb1 dans le test) lit le nouveau `sample.frg` sans erreur.
- [ ] **Step 2 :** implémenter (quêtes en jeu retirées de `UI.lua`, `Bis.lua`, infobulles de `Group.lua`) ; textes : « Suivi des consommables coupé par la guilde : l'addon ne compte rien et il n'y a pas d'appel. », « Ne partagent pas : %s », « Consommables : tu ne les partages pas avec %s (à changer sur le site : Accueil ou Compte). », compteur « %s%d ne partagent pas|r » ; traductions anglaises.
- [ ] **Step 3 :** `luac5.1 -p`, tous les tests Lua et `locale_check.lua` verts ; commit « Addon 1.7.9 : consommables avec l'accord de chacun, quêtes retirées ».

### Task 11 : Nouveautés, pages légales, docs

**Files :** `apps/web/src/news.ts` (n°88 « Un site plus léger : quêtes, Course au 60 et Roster retirés » ; n°89 addon 1.7.9 « Consommables : au choix de la guilde, avec ton accord »), `pages/LegalPages.tsx` et `LegalPagesEn.tsx` (Confidentialité : quêtes, Roster et import Battle.net retirés ; consommables : réglage, accord, effacement), `i18n/en.json`, `docs/addon-format.md` (FRG `U`, FRC `K` sous accord, `J`/`K` du FRG retirées), `docs/operations.md` (à faire après déploiement : `RETAIL_ORIGIN`, DNS, portail Battle.net, CurseForge).

- [ ] **Step 1 :** e2e `pages-legales.spec.ts` vert ; i18n vert ; commit « Allègement : Nouveautés n°88 et 89, Confidentialité, docs ».

### Task 12 : Vérification et livraison

- [ ] **Step 1 :** `npm run typecheck`, `npm test`, tests Lua, `npm run build`, e2e complets (`forever_e2e` recréée) ; tout vert, chiffres notés.
- [ ] **Step 2 :** `git format-patch --stdout origin/main > /mnt/user-data/outputs/allegement.patch` ; `git am` sur un arbre propre de dab3cb1 : arbre identique.
- [ ] **Step 3 :** envoyer le patch (SendUserFile, puis le dossier Claude outputs si l'ordinateur répond) ; registre et entrée en attente du parcours ; commandes pour Flo (PC PowerShell : `git am`, tag `forever-v1.7.9` ; serveur bash : `deploy.sh`, `.env` sans `RETAIL_ORIGIN`).
