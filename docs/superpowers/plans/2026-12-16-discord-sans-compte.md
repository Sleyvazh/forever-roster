# Inscrits Discord sans compte — plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un officier lie une fois un inscrit Discord sans compte (✱) à ses persos de la liste du jeu. Le site lui crée un
compte sans connexion, et il est ensuite suivi comme un membre : inscriptions avec son perso, compo, invitations, Présence et
compte du butin. Le joueur reprend tout le jour où il lie ce Discord à son vrai compte.

**Architecture :** une ligne `users` marquée `placeholder`, membre de la guilde, porteuse du Discord et des fiches. Trois
modules d'API :
- `lib/placeholders.ts` : lier, convertir les ✱, retirer ;
- `lib/placeholder-merge.ts` : la reprise ;
- `routes/discord-guests.ts`.

Les écrans existants apprennent seulement l'étiquette « sans compte ». Le bot les traite en membres, sauf pour les actions
réservées.

**Tech Stack:** Fastify + Drizzle (Postgres), React, discord.js, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-discord-sans-compte-design.md` (aussi `claude/discord-sans-compte-design.md` dans
le projet). Maquette : `maquette-discord-sans-compte.png`.

## Global Constraints

- Numéros réservés au registre : **migration 0059** (devenue **0060** au rebasage du 16/12 : les Paris de la Taverne ont
  pris la 0059 sur main), **Nouveauté n°98**. Pas de version d'addon, rien ne change dans `addon/`.
- Tout texte en français correct, avec sa traduction anglaise :
  - `apps/web/src/i18n/en.json`, `apps/api/src/i18n/en.json`, `apps/bot/src/i18n/en.json` ;
  - ajout par `python3 /tmp/claude-0/s/405414735112/scratchpad/tools/i18n_add.py <en.json> <paires.json>` ;
  - vérifié par `node scripts/i18n-check.mjs`.
- Noms des tests : inventés (Gorrak, Gorrbank, Miralune…), jamais de vrais joueurs.
- Commits :
  - `git -c core.hooksPath=/dev/null -c user.name=Sleyvazh -c user.email=122741471+Sleyvazh@users.noreply.github.com commit` ;
  - lignes de fin `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et
    `Claude-Session: https://claude.ai/code/session_01A13akkkxskdMvHN7dJHyAH`.
- Tests de l'API : `service postgresql start`, puis dans `apps/api` :
  `DATABASE_URL_TEST=postgres://forever:forever@localhost:5432/forever_test npx vitest run <fichier>`.
- Un compte sans connexion n'a **jamais** de session, d'e-mail, de mot de passe ni de Battle.net. Il ne peut pas être
  propriétaire, officier ni banquier. Ses seuls MP : le rappel de la veille quand il est inscrit.
- Droits : seuls les officiers et le propriétaire de la guilde lient, rattachent et suppriment (`requireRole … "officer"`).
- Messages d'erreur exacts (fixés par la conception ou par ce plan) :
  - `PLACEHOLDER_REFUSED` = « Réservé aux membres qui ont un compte sur le site : crée ton compte puis lie ton Discord
    (Compte & sécurité). »
  - rôle : « Un joueur sans compte ne peut pas être officier. » ; banquier : « Un joueur sans compte ne peut pas être
    banquier. »
  - Discord d'un vrai compte non membre : « Ce Discord a un compte sur le site : invite-le dans la guilde. »

## Review Focus

1. **Un inscrit ✱ placé dans la compo** (`raids.slots` avec `signupId`) : après le lien, il doit rester à sa place, sous son
   perso. Après une suppression, il doit retrouver sa place en ✱. Sans ça, la compo perd silencieusement des joueurs
   (`internal.ts` ne montre une place `signupId` que si l'inscription n'a pas de `user_id`). Test : tâche 2 (aller) et
   tâche 4 (retour).
2. **Un inscrit ✱ dont la classe ne correspond à aucune fiche cochée** (inscrit Mage, lié à un Guerrier) : l'inscription
   doit rester, avec sa classe et sa spé et `character_id` nul, et sortir de la compo plutôt que d'y changer de classe.
   Test : tâche 2.
3. **Deux clics « Lier » en même temps sur le même Discord, ou un perso qui reçoit une fiche entre l'ouverture du dialogue
   et le clic** : un seul compte, et aucun doublon de fiche. Test : tâche 3, deux appels en parallèle et une fiche créée
   entre-temps.
4. **Le vrai compte avait déjà la fiche du même GUID (addon synchronisé) au moment de la reprise** : une seule fiche à la
   fin, qui garde l'historique (inscriptions, corrections du butin) et la compo. Test : tâche 5.
5. **Supprimer le compte sans connexion dans une guilde alors qu'il est aussi dans une autre** : l'autre guilde ne perd
   rien. Test : tâche 4.

---

### Task 1 : Le compte sans connexion (données, garde-fous, inventaire)

**Files:**
- Modify: `apps/api/src/db/schema.ts` (table `users`)
- Create: `apps/api/drizzle/0059_compte_sans_connexion.sql` (+ `meta/0059_snapshot.json`, `meta/_journal.json`, générés)
- Create: `apps/api/src/lib/placeholder-merge.ts` (seulement `MERGE_PLAN` et son type à cette tâche)
- Modify: `apps/api/src/routes/groups.ts` (rôle, banquier, liste des membres)
- Modify: `apps/api/src/lib/audit.ts` (types)
- Test: `apps/api/test/sans-compte.test.ts` (nouveau)

**Interfaces:**
- Produces :
  - colonnes `users.placeholder boolean not null default false`, `users.placeholderBy uuid` (référence users,
    `on delete set null`) et `users.placeholderByName text` ;
  - contrainte `users_login_method` : `password_hash IS NOT NULL OR battlenet_id IS NOT NULL OR (placeholder AND
    discord_id IS NOT NULL)` ;
  - `export type MergeRule = "move" | "special" | "leave"` et `export const MERGE_PLAN: Record<string, MergeRule>`,
    clés `"table.colonne"`, dans `lib/placeholder-merge.ts` ;
  - types d'audit `"placeholder_linked" | "placeholder_removed" | "placeholder_claimed" | "guest_signups_adopted"` ;
  - `GET /api/groups/:id` : chaque membre gagne `placeholder: boolean`.
- Classement de `MERGE_PLAN` (décidé ici, la tâche 5 l'applique) :
  - `special` : `characters.user_id`, `group_members.user_id`, `group_characters.user_id`, `raid_signups.user_id`,
    `outing_signups.user_id`, `poll_votes.user_id`, `guild_players.user_id` ;
  - `move` : `absences.user_id`, `tavern_duels.winner_user_id`, `tavern_duels.loser_user_id`, `soft_reserves.user_id`,
    `raid_asks.user_id`, `bank_requests.user_id`, `craft_orders.requester_id`, `audit_events.user_id` ;
  - `leave` : toutes les autres références, **chacune écrite dans `MERGE_PLAN`** (sessions, jetons, appareils, images,
    colonnes d'auteur `*_by` / `created_by` / `posted_by`…, `users.placeholder_by` compris). Le test d'inventaire compare
    la liste complète.

- [ ] **Step 1 : Écrire les tests qui échouent** (`describe("compte sans connexion : données")`)
  - `"un compte sans connexion exige son Discord"` : un `INSERT` direct dans `users` avec `placeholder = true`, sans
    `discord_id` ni identifiants, est rejeté par la contrainte. Le même avec `discord_id = '700000000000000001'` passe.
  - `"MERGE_PLAN classe chaque référence à users"` : lit les clés étrangères de la base de test vers `users` (requête
    `pg_constraint` avec `confrelid = 'users'::regclass`) et attend
    `expect(Object.keys(MERGE_PLAN).sort()).toEqual(trouvées.sort())`.
  - `"pas de rôle ni de banquier pour un compte sans connexion"` : insère en base un compte sans connexion membre de la
    guilde. Puis :
    - `PATCH /api/groups/:id/members/:uid {role:"officer"}` par le propriétaire → 400 « Un joueur sans compte ne peut pas
      être officier. » (même message pour `owner`) ;
    - `PUT …/banker {banker:true}` → 400 « Un joueur sans compte ne peut pas être banquier. » ;
    - `GET /api/groups/:id` → `members.find(m => m.userId === uid).placeholder === true`.
- [ ] **Step 2 : Lancer, vérifier l'échec** : `npx vitest run test/sans-compte.test.ts`, attendu FAIL (colonne
  `placeholder` inconnue).
- [ ] **Step 3 : Implémenter**
  - Colonnes et contrainte dans `schema.ts`. Puis `npm run db:generate -w apps/api -- --name compte_sans_connexion` et
    renommer en `0059_compte_sans_connexion.sql` si besoin. Ajouter en tête du SQL un commentaire d'une ligne (ce que c'est,
    16/12/2026), comme les migrations voisines.
  - `MERGE_PLAN` comme ci-dessus.
  - Refus dans `PATCH /:id/members/:userId` et `PUT /:id/members/:userId/banker` quand la cible est `placeholder`.
  - `placeholder` dans la liste des membres de `GET /:id`.
  - Types d'audit.
- [ ] **Step 4 : Relancer** : PASS. Puis `npm run typecheck`, attendu sans erreur.
- [ ] **Step 5 : Commit** « Compte sans connexion : colonnes, garde-fous de rôle, inventaire des références à users »

### Task 2 : Rattacher les inscriptions libres d'un Discord à un compte

**Files:**
- Create: `apps/api/src/lib/placeholders.ts`
- Test: `apps/api/test/sans-compte.test.ts`

**Interfaces:**
- Produces (dans `lib/placeholders.ts`) :
  - `export interface Converted { raids: number; outings: number; votes: number }` ;
  - `export async function adoptGuestSignups(db: Db, groupId: string, user: { id: string; displayName: string }, discordUserId: string, now?: Date): Promise<Converted>`.
    `db` peut être une transaction, comme `assignCharacter`.
  - `export const PLACEHOLDER_REFUSED = N("Réservé aux membres qui ont un compte sur le site : crée ton compte puis lie ton Discord (Compte & sécurité).")`.
- Règles :
  - **raids** de la guilde, passés compris : les `raid_signups` avec `discord_user_id = X` et `user_id` nul prennent
    `user_id`, `display_name = user.displayName` et `discord_user_id = null`. `character_id` est la fiche du compte rangée
    dans la guilde de même `cls` que l'inscription (le main d'abord), sinon null. `cls`, `spec` et `status_at` sont
    gardés.
  - Si le compte est déjà inscrit à ce raid, l'inscription la plus récente (`status_at`) est gardée et l'autre supprimée.
  - **compo** (`raids.slots`) : une place `{signupId}` d'une inscription convertie devient `{group, pos, characterId}`.
    Sans fiche, la place est retirée.
  - **sorties** à venir de la guilde : même conversion sur `outing_signups`, avec `character_name` recopié.
  - **votes** des sondages de la guilde : `voter_key` passe de `d:X` à `u:<id>`, avec `user_id` rempli. Le plus récent
    (`updated_at`) l'emporte s'il y a déjà un `u:`.
  - `touchRaid` sur chaque raid modifié, et une notification `bus.group` après la transaction.

- [ ] **Step 1 : Écrire les tests qui échouent** (`describe("rattacher les ✱ d'un Discord")`). Scène : une guilde, un
  compte membre avec deux fiches rangées (Gorrak, Guerrier, main ; Gorrbank, Mage) et un Discord `700000000000000002`.
  - `"les ✱ passés et à venir prennent le compte et le perso de la même classe"` :
    - le Discord a trois inscriptions libres faites par l'API interne (`POST /internal/discord/raids/:id/signup` avec
      `cls`/`spec`) : raid passé Guerrier Protection, raid à venir Mage Givre, raid à venir Prêtre Sacré ;
    - après `adoptGuestSignups` : `{ raids: 3, outings: 0, votes: 0 }` ;
    - les deux premières ont `characterId` = Gorrak, puis Gorrbank ;
    - celle du Prêtre a `characterId: null`, `cls: "Priest"`, `spec: "Holy"` ;
    - aucune n'a plus de `discordUserId`.
  - `"un ✱ placé dans la compo garde sa place sous son perso ; sans perso il sort de la compo"` : `raids.slots` contient
    `{group:2,pos:1,signupId}` pour le Guerrier et pour le Prêtre. Après : `{group:2,pos:1,characterId:<Gorrak>}`, et plus
    de place pour le Prêtre.
  - `"déjà inscrit au même raid : la plus récente l'emporte"` : le compte est inscrit Absent (`status_at` ancien) et le ✱
    Présent (récent). Après : une seule inscription, Présent.
  - `"sortie à venir et vote de sondage suivent"` :
    - une inscription libre à une sortie à venir prend `userId` ;
    - un vote `d:…` devient `u:<id>`.
- [ ] **Step 2 : Lancer, vérifier l'échec** (fonction inexistante).
- [ ] **Step 3 : Implémenter `adoptGuestSignups`** en une transaction (`db.transaction` si `db` n'en est pas déjà une),
  avec les règles ci-dessus.
- [ ] **Step 4 : Relancer**, PASS.
- [ ] **Step 5 : Commit** « Inscrits Discord : rattacher les inscriptions libres d'un Discord à un compte »

### Task 3 : Lier un inscrit ✱ à ses persos (①, ③) et rattacher à un membre

**Files:**
- Modify: `apps/api/src/lib/placeholders.ts`
- Create: `apps/api/src/routes/discord-guests.ts` ; Modify: `apps/api/src/app.ts` (`register(discordGuestRoutes, { prefix: "/api/groups" })`)
- Modify: `packages/game-data/src/guild.ts` (`GuildPlayer.account`), `apps/api/src/lib/guild.ts` (le remplir)
- Modify: `apps/api/src/lib/signups.ts` (`SignupView`)
- Test: `apps/api/test/sans-compte.test.ts`

**Interfaces:**
- Consumes : `adoptGuestSignups` (tâche 2) ; `createFicheFor`, `MAX_FICHES` et le `resolved(...)` de
  `lib/guild-links.ts` (`r.personOf.get(guid)` donne `u:`/`p:`/`m:`).
- Produces :
  - `export interface DiscordGuest { discordUserId: string; name: string; lastAt: string; raids: number; account: { userId: string; displayName: string; member: boolean; placeholder: boolean } | null }` ;
  - `export async function discordGuests(db: Db, groupId: string): Promise<DiscordGuest[]>` : les Discord qui ont une
    inscription de raid, une inscription de sortie ou un vote libre dans la guilde. Le nom et `lastAt` sont les plus
    récents, triés du plus récent au plus ancien ;
  - `export async function linkDiscordGuest(db: Db, groupId: string, discordUserId: string, input: { guids: string[] }, actor: { id: string; displayName: string }, now?: Date): Promise<{ user: { id: string; displayName: string }; characters: { id: string; name: string }[]; converted: Converted; reused: boolean }>`.
    `guids[0]` est le perso choisi (le main), les autres sont les alts. Il faut de 1 à 10 GUID distincts ;
  - routes :
    - `GET /api/groups/:id/discord-guests` → `{ guests: DiscordGuest[] }` ;
    - `POST /api/groups/:id/discord-guests/:discordUserId/link {guids}` → 201 avec le résultat ;
    - `POST /api/groups/:id/discord-guests/:discordUserId/adopt` → `{ converted }` ;
  - `GuildPlayer.account` gagne `placeholder: { discordName: string; by: string | null; at: string } | null` ;
  - `SignupView` gagne `placeholder: string | null`, le pseudo Discord quand le compte de l'inscription est sans
    connexion.
- Règles de `linkDiscordGuest` (une transaction, verrou `pg_advisory_xact_lock` sur le Discord) :
  - Si un vrai compte porte ce Discord : 409 « Ce Discord a un compte sur le site : invite-le dans la guilde. » s'il
    n'est pas membre, sinon 409 « Ce Discord est celui de {name} : rattache ses inscriptions à son compte. ».
  - Le compte sans connexion de ce Discord est réutilisé s'il existe (`reused: true`). Sinon il est créé :
    - `displayName = gameName(nom du perso choisi)` ;
    - `discordUsername` = le nom le plus récent de `discordGuests` ;
    - `placeholderBy` / `placeholderByName` = l'officier.
  - Il est ajouté à `group_members` (`member`).
  - Chaque GUID est refusé si :
    - le perso n'est pas actif dans la liste ;
    - il a une fiche (`evidence`, ou `characters.guid`) ;
    - `r.personOf.get(guid)` commence par `u:`.

    Messages : ceux de `createFicheFor` pour la fiche, sinon « {name} est à {account}, qui a un compte : il crée sa fiche
    lui-même. ».
  - Les fiches sont créées comme dans `createFicheFor` (nom = nom de la liste, race vide, « Créée par » l'officier),
    `guids[0]` d'abord, pour qu'il soit le main.
  - Si le perso choisi appartient à un joueur sans compte (`p:<id>`), ce `guild_players` prend `user_id`.
  - Puis `adoptGuestSignups`.
  - Audit `placeholder_linked` (`groupId`, meta : `discordName`, `characters`, `converted`).

- [ ] **Step 1 : Écrire les tests qui échouent** (`describe("lier un inscrit Discord")`). Scène :
  - relevé FRL avec Gorrak (Guerrier 60), Gorrbank (Mage 12, alt de Gorrak : `PUT /guild/members/link` vers « Nouveau
    joueur ») et Brakka (fiche d'un membre) ;
  - un ✱ Discord `700000000000000003` « Gorrak_77 » inscrit Guerrier à un raid à venir, placé dans la compo.

  Tests :
  - `"un officier lie le ✱ : compte sans connexion, deux fiches, inscription et compo converties"` :
    - `POST …/link {guids:[Gorrak, Gorrbank]}` par un officier → 201, `reused: false`, `converted.raids === 1` ;
    - `GET /api/groups/:id` : un membre `placeholder: true`, `displayName "Gorrak"` ;
    - `GET /guild` : le joueur de Gorrak a `account.placeholder.discordName === "Gorrak_77"`, et son main est Gorrak ;
    - l'inscription du raid a `characterName: "Gorrak"` et `placeholder: "Gorrak_77"`.
  - `"un simple membre ne lie pas"` → 403.
  - `"refusés : perso avec fiche, perso d'un joueur qui a un compte, Discord d'un vrai compte"` :
    - `guids:[Brakka]` → 409 ;
    - un perso rattaché à un membre du site sans fiche → 409 « … qui a un compte : il crée sa fiche lui-même. » ;
    - un Discord lié par OAuth à un membre → 409 « Ce Discord est celui de … » ;
    - le même, non membre → 409 « Ce Discord a un compte sur le site : invite-le dans la guilde. »
  - `"deux liens en même temps : un seul compte"` : deux `POST …/link` en `Promise.all` → un 201 et un 409, une seule
    ligne `users` avec ce `discord_id`.
  - `"le même Discord lié dans une 2e guilde réutilise le compte"` → `reused: true`, membre des deux guildes.
  - `"rattacher les ✱ d'un membre"` : `POST …/adopt` sur le Discord d'un membre → `converted.raids === 1`. Sur un Discord
    sans compte → 404 « Ce Discord n'a pas de compte membre de la guilde. »
  - `"liste des inscrits Discord"` : `GET /discord-guests` (officier) donne `Gorrak_77` avec `raids: 1` et
    `account: null` ; un membre simple reçoit 403.
- [ ] **Step 2 : Lancer, vérifier l'échec** (404 sur les routes).
- [ ] **Step 3 : Implémenter** `discordGuests`, `linkDiscordGuest`, les trois routes (zod : `discordUserId` = flocon
  `^\d{17,20}$`, `guids` 1–10), et les champs `account.placeholder` et `SignupView.placeholder`. Après un lien :
  `changed(groupId)`, `bus.group({ t: "chars", g })`, `charsChanged(db, userId)`, comme la route « Créer sa fiche… ».
- [ ] **Step 4 : Relancer**, PASS ; `npm run typecheck`.
- [ ] **Step 5 : Commit** « Inscrits Discord : lier un ✱ à ses persos (compte sans connexion) ou à son compte »

### Task 4 : Supprimer un compte sans connexion

**Files:**
- Modify: `apps/api/src/lib/placeholders.ts`, `apps/api/src/routes/discord-guests.ts`, `apps/api/src/routes/groups.ts`
  (`DELETE /:id/members/:userId`)
- Test: `apps/api/test/sans-compte.test.ts`

**Interfaces:**
- Produces :
  - `export async function removePlaceholder(db: Db, groupId: string, userId: string, actor: { id: string; displayName: string }): Promise<{ restored: number; fiches: number; deleted: boolean }>` ;
  - route `DELETE /api/groups/:id/placeholders/:userId` (officier) → résultat. `DELETE /:id/members/:userId` sur un compte
    sans connexion appelle la même fonction.
- Règles (une transaction, dans cette guilde seulement) :
  - les inscriptions de ses raids (passés compris) redeviennent libres : `user_id` nul, `discord_user_id` du compte,
    `display_name = discordUsername ?? displayName`, `character_id` nul, `cls` gardé (sinon celui de la fiche), `spec`
    gardée ;
  - les places `{characterId}` de ses fiches deviennent `{signupId}` de l'inscription remise, ou sont retirées sans
    inscription ;
  - sorties à venir : même chose. Votes : `u:` redevient `d:` ;
  - ses fiches rangées dans la guilde sont supprimées ;
  - `group_members` retiré ;
  - `guild_players.user_id` remis à nul ;
  - la ligne `users` n'est supprimée que s'il n'est plus membre d'aucune guilde (`deleted`) ;
  - 404 si ce compte n'est pas un compte sans connexion de la guilde ;
  - audit `placeholder_removed`.

- [ ] **Step 1 : Écrire les tests qui échouent** (`describe("supprimer un compte sans connexion")`), en repartant de la
  scène de la tâche 3 :
  - `"ses inscriptions redeviennent ✱, à leur place dans la compo"` :
    - après `DELETE …/placeholders/:uid` : l'inscription a `userId: null`, `displayName "Gorrak_77"`,
      `cls "Warrior"` ;
    - la place de la compo est `{signupId}` ;
    - il n'est plus dans les membres ; Gorrak n'a plus de fiche (`GET /guild` → `fiche: null`).
  - `"lié dans deux guildes : l'autre ne perd rien"` : supprimé de la guilde A → `deleted: false`, et dans la guilde B
    il est toujours membre avec sa fiche et ses inscriptions.
  - `"Retirer de la guilde passe par la même suppression"` : `DELETE /api/groups/:id/members/:uid` → les inscriptions
    sont ✱, pas supprimées.
- [ ] **Step 2 : Lancer, vérifier l'échec.**
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Relancer**, PASS.
- [ ] **Step 5 : Commit** « Inscrits Discord : supprimer un compte sans connexion, les inscriptions redeviennent ✱ »

### Task 5 : La reprise automatique (lier son Discord)

**Files:**
- Modify: `apps/api/src/lib/placeholder-merge.ts`, `apps/api/src/routes/discord.ts` (retour OAuth)
- Test: `apps/api/test/sans-compte-reprise.test.ts` (nouveau ; reprendre `mockDiscord` et `linkDiscord` de `test/discord.test.ts`)

**Interfaces:**
- Consumes : `MERGE_PLAN` (tâche 1), `adoptGuestSignups` (tâche 2).
- Produces : `export async function mergePlaceholder(db: Db, placeholderId: string, intoUserId: string): Promise<{ fiches: string[]; signups: number; groups: string[] }>`.
  Elle s'appelle dans la transaction de la route. Elle lève `HttpError(409, "discord_merge_full")` si les fiches
  dépasseraient `MAX_FICHES`.
- Règles :
  - pour chaque clé `special` de `MERGE_PLAN` :
    - `group_members` : ajouté en `member` s'il n'y est pas, puis la ligne du compte sans connexion est supprimée ;
    - fiches : `user_id` passe au compte ; `group_characters` suit. Il garde son main s'il en a un dans la guilde, sinon
      le main repris devient le sien ;
    - **même GUID qu'une de ses fiches** : `raid_signups.character_id`, `outing_signups.character_id`,
      `loot_corrections.character_id`, `soft_reserves.character_id` (doublon de clé supprimé), `raid_asks.character_id`,
      `tavern_duels.*_character_id` et les places `raids.slots` passent sur sa fiche, puis la fiche reprise est
      supprimée ;
    - `raid_signups`, `outing_signups`, `poll_votes` : passent sur son compte. S'ils étaient tous deux présents, on garde
      le plus récent (`status_at`, `created_at`, `updated_at`) ;
    - `guild_players` : fondu dans le sien (ses `guild_links` y passent) s'il en a un dans la guilde, sinon `user_id`
      est remplacé ;
  - chaque clé `move` : `UPDATE … SET col = intoUserId WHERE col = placeholderId` ;
  - puis la ligne du compte sans connexion est supprimée. `leave` ne fait rien.
- Retour OAuth :
  - le propriétaire actuel du Discord est un compte sans connexion → `mergePlaceholder`, puis Discord lié, **dans la
    même transaction** ;
  - un vrai compte → `error=discord_taken`, comme aujourd'hui ;
  - ensuite, `adoptGuestSignups` dans chaque guilde dont il est membre ;
  - audit `placeholder_claimed` (`meta` : fiches, inscriptions, guildes) en plus de `discord_linked` ;
  - redirection :
    - après une reprise : `/account?discord=linked&fiches=<noms joints par ", ">&inscriptions=<n>&guildes=<noms>` ;
    - après un simple rattachement de ✱ : `&inscriptions=<n>` ;
    - si c'est plein : `error=discord_merge_full`.

- [ ] **Step 1 : Écrire les tests qui échouent** :
  - `"lier son Discord reprend le compte sans connexion : fiches, inscriptions, guilde"` :
    - un officier a lié le Discord `700000000000000004` à Gorrak et Gorrbank ;
    - un nouveau compte lie ce Discord par OAuth → redirection
      `…/account?discord=linked&fiches=Gorrak%2C+Gorrbank&inscriptions=1&guildes=…` ;
    - le compte est membre, `GET /api/characters` → les deux fiches ;
    - l'inscription porte son `userId` ;
    - plus aucune ligne `users` avec `placeholder = true` pour ce Discord.
  - `"il avait déjà la fiche du même GUID"` : son addon a importé Gorrak avec le même GUID avant la reprise (`paste` d'un
    FRC avec ce GUID). Après la reprise :
    - une seule fiche Gorrak ;
    - l'inscription et la place de la compo pointent sur elle ;
    - une correction du butin faite avant sur la fiche reprise y est.
  - `"tous deux inscrits au même raid : la plus récente reste"`.
  - `"un vrai compte qui porte ce Discord : discord_taken, rien ne bouge"`.
  - `"lier son Discord rattache ses ✱ dans ses guildes, sans compte sans connexion"` →
    `discord=linked&inscriptions=2`.
  - `"plus de 50 fiches : discord_merge_full, ni reprise ni lien"`.
- [ ] **Step 2 : Lancer, vérifier l'échec.**
- [ ] **Step 3 : Implémenter `mergePlaceholder`** et le retour OAuth.
- [ ] **Step 4 : Relancer**, PASS ; puis `npx vitest run test/discord.test.ts` : rien n'a changé pour les liaisons
  ordinaires.
- [ ] **Step 5 : Commit** « Inscrits Discord : reprise automatique du compte sans connexion en liant son Discord »

### Task 6 : Bot et API interne

**Files:**
- Modify: `apps/api/src/internal.ts`, `apps/api/src/internal-polls.ts`, `apps/api/src/internal-outings.ts`,
  `apps/api/src/internal-logs.ts`, `apps/api/src/lib/reach.ts`, `apps/api/src/routes/reach.ts`
- Modify: `apps/bot/src/api.ts`, `apps/bot/src/flow.ts`, `apps/bot/src/main.ts`, `apps/bot/src/reach.ts`
- Test: `apps/api/test/sans-compte.test.ts`, `apps/bot/test/bot.test.ts`, `apps/bot/test/reach.test.ts`

**Interfaces:**
- Produces :
  - `linkedMember` renvoie `user: { id; displayName; placeholder: boolean } | null` (les trois copies du type dans
    `internal-*.ts` suivent) ;
  - `POST /internal/discord/raids/:raidId/signup` renvoie la vue avec `placeholder: boolean` ;
  - `nudges[].unreachable[].why` gagne `"no-account"` ;
  - `pendingMembers` rend `placeholder` ;
  - bot : `confirmation(raidId, status, label, url: string | null, ui)`. Avec `url === null`, pas de bouton « Voir sur le
    site ».
- Règles :
  - inscriptions, sorties (s'inscrire, se retirer) et votes : le compte sans connexion est un membre ;
  - refusé avec `PLACEHOLDER_REFUSED` : créer un raid (`POST /internal/discord/raids`), prendre une commande
    (`/orders/:id/take`), créer une sortie (`POST /internal/discord/outings`), `memberOf` des sondages (créer, clore,
    2e tour, créer le raid) et `/logs` ;
  - relances : ces comptes ne sont pas dans `recipients`. Ils sont dans `unreachable` avec `why: "no-account"`, et le bot
    les liste aux officiers sous « sans compte (pas de relance) » ;
  - « Demander à » (`POST /:id/raids/:raidId/asks`) sur un perso d'un compte sans connexion : 400 « Un joueur sans compte
    ne reçoit pas de demande : contacte-le sur Discord. »

- [ ] **Step 1 : Écrire les tests qui échouent** :
  - API `"sur Discord, le compte sans connexion s'inscrit avec son perso mais ne crée rien"` :
    - `GET …/choices` → `mode "member"` avec Gorrak ;
    - `POST …/signup` → `placeholder: true` ;
    - `POST /internal/discord/raids` → 403 `PLACEHOLDER_REFUSED` ;
    - même chose pour la création d'une sortie et d'un sondage.
  - API `"relance : pas de MP au compte sans connexion"` : `POST /internal/discord/nudges/claim` après « Relancer
    maintenant » → aucun `recipients` à son Discord, `unreachable` contient `{ name: "Gorrak", why: "no-account" }`.
  - API `"Demander à refusé"` → 400 avec le message ci-dessus.
  - bot `"confirmation sans lien vers le site"` :
    `confirmation(RAID, "present", "Gorrak (Protection)", null).components[0].components` a 1 bouton, « Changer de perso /
    spé ».
  - bot (`reach.test.ts`) : un `unreachable` `no-account` apparaît dans le message aux officiers.
- [ ] **Step 2 : Lancer, vérifier l'échec.**
- [ ] **Step 3 : Implémenter.** Dans `main.ts` : `apply` passe `view.placeholder ? null : view.raid.url`.
- [ ] **Step 4 : Relancer** les tests de l'API et `cd apps/bot && npx vitest run`, PASS.
- [ ] **Step 5 : Commit** « Inscrits Discord : le bot traite le compte sans connexion en inscrit, sans relance ni création »

### Task 7 : Site — ① depuis le raid, ③ depuis Membres, étiquettes, reprise

**Files:**
- Create: `apps/web/src/components/LinkDiscordDialog.tsx`
- Modify:
  - `apps/web/src/api.ts` (types) ;
  - `apps/web/src/components/RaidSignups.tsx` (« 🔗 Lier… », étiquette) ;
  - `apps/web/src/components/GuildMembers.tsx` (`FicheDialog`, Par joueur) ;
  - `apps/web/src/components/GroupMembers.tsx` (pas de rôle ni de banquier, « Supprimer… ») ;
  - `apps/web/src/pages/AccountPage.tsx` (message de reprise, `discord_merge_full`, historique) ;
  - `apps/web/src/components/AdminSections.tsx` (journal : les 4 nouveaux types) ;
  - `apps/web/src/i18n/en.json`.
- Test: `e2e/sans-compte.spec.ts` (nouveau, modèle `e2e/taverne.spec.ts` : sessions en base, détecteur d'erreurs de
  console)

**Interfaces:**
- Consumes : routes des tâches 3 et 4. `GuildMembersResponse` (`chars[].fiche`, `chars[].player`, `players[].account.placeholder`).
- Comportement (maquette ① ② ③) :
  - **RaidSignups :** sur une inscription sans `userId` et avec `discordUserId`, les officiers (`canEdit`) ont le bouton
    « 🔗 Lier… ». Une inscription avec `placeholder` affiche le nom du perso, l'étiquette « sans compte », et en petit
    « <spé> · <pseudo> (Discord) ».
  - **LinkDiscordDialog (`{ groupId, discordUserId, onClose }`)** charge `/discord-guests` et `/guild`, puis selon
    `guest.account` :
    - `null`, ou compte sans connexion pas encore membre : titre « Lier <pseudo> à son perso », sous-titre « Discord :
      <pseudo> · inscrit à N raids depuis le <date> » ;
      - une recherche dans les persos actifs. Les persos de la même classe que l'inscription viennent en premier ;
      - un perso avec `fiche`, ou dont `player` commence par `u:`, est grisé (« fiche de X (a un compte) » ou « joueur :
        X (a un compte) ») ;
      - sous « Ses autres persos (alts rattachés dans Membres) », les alts du même joueur sans fiche sont cochés ;
      - le texte d'aide de la maquette ① ;
      - bouton « Lier à <perso> » → `POST …/link`.
    - vrai compte membre : « Ce Discord est celui de <nom> » et le bouton « Rattacher ses inscriptions libres à son
      compte » → `POST …/adopt`.
    - vrai compte non membre : le texte « Ce Discord a un compte sur le site : invite-le dans la guilde. », sans action.
  - **FicheDialog (③)** : la liste « À qui est ce perso ? » garde « Membres du site », avec « (sans compte) » après les
    comptes sans connexion. Elle gagne le groupe « Inscrits sur Discord, sans compte » (`guests` avec `account` nul ou
    sans connexion non membre) : « <pseudo> (Discord) · inscrit le <date> ».
    - Choisir un inscrit appelle `POST …/link {guids:[guid, ...alts cochés]}`, avec le même bloc d'alts.
    - Texte d'aide de la maquette ③. Bouton « Créer la fiche pour <pseudo> ».
  - **Par joueur :**
    - étiquette « sans compte » ;
    - ligne « Discord : <pseudo> · lié par <officier> le <jj/mm> » ;
    - menu des officiers « Supprimer ce compte sans connexion… ». Il confirme en disant que les inscriptions redeviennent
      ✱ et que les corrections du compte du butin de ses persos sont perdues.
    - « Créer la fiche d'un autre perso… » (conception §6) : la liste de recherche des persos du dialogue ① (exportée
      `CharPicker` de `LinkDiscordDialog.tsx`, mêmes règles de grisé). Le perso choisi appelle la route existante
      `POST /api/groups/:id/guild/members/:guid/fiche { userId: <compte sans connexion>, name: <nom de la liste>, race: "" }`.
      « Créer sa fiche… » sur un perso propose aussi ce compte, sous « Membres du site ».
  - **GroupMembers :** pour un `placeholder`, ni « Nommer officier » ni banquier. « Retirer » propose la même
    confirmation.
  - **AccountPage :**
    - `discord=linked` avec `fiches` → « Ton compte Discord est maintenant lié. Ce Discord avait un compte sans connexion
      créé par un officier : tout est passé sur ton compte, les fiches {fiches}, {n} inscriptions et ton butin compté,
      dans {guildes}. » ;
    - avec `inscriptions` seul → le message d'aujourd'hui, suivi de « {n} inscriptions faites sans compte sont passées
      sur ton compte. » ;
    - `discord_merge_full` → « Ce Discord porte un compte sans connexion dont les fiches dépasseraient la limite de 50
      persos : supprime des fiches puis recommence. »

- [ ] **Step 1 : Écrire le test e2e qui échoue** `"un officier lie un inscrit Discord depuis le raid, puis le supprime"` :
  - en base : guilde, officier, liste du jeu (Gorrak Guerrier 60, Gorrbank Mage 12, alt de Gorrak), raid à venir, et une
    inscription libre « Gorrak_77 » Guerrier Protection ;
  - page du raid › Inscriptions : clic « 🔗 Lier… », recherche « gorr », Gorrak choisi, Gorrbank coché, « Lier à
    Gorrak » ;
  - la ligne montre « Gorrak » et « sans compte » ;
  - Membres › Par joueur : « Discord : Gorrak_77 » ;
  - « Supprimer ce compte sans connexion… », confirmer ;
  - retour au raid : « Gorrak_77 » et ✱ ;
  - aucune erreur de console.
- [ ] **Step 2 : Lancer, vérifier l'échec** :
  - `pkill -f "[e]2e/start.mjs"` ;
  - `PGPASSWORD=forever psql -h localhost -U forever -d postgres -qc "DROP DATABASE IF EXISTS forever_e2e" -c "CREATE DATABASE forever_e2e"` ;
  - `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome npx playwright test e2e/sans-compte.spec.ts` ;
  - attendu : FAIL (bouton absent).
- [ ] **Step 3 : Implémenter**, puis les traductions anglaises (`i18n_add.py`).
- [ ] **Step 4 : Relancer l'e2e**, PASS ; puis `node scripts/i18n-check.mjs` et `npm run typecheck`, sans erreur.
- [ ] **Step 5 : Commit** « Inscrits Discord : lier depuis le raid et depuis Membres, étiquette « sans compte », reprise »

### Task 8 : Nouveauté, confidentialité, vérification complète

**Files:**
- Modify: `apps/web/src/news.ts` (n°98, à côté de la n°97), `apps/web/src/pages/LegalPages.tsx`,
  `apps/web/src/pages/LegalPagesEn.tsx`, `apps/web/src/i18n/en.json`

- [ ] **Step 1 : Nouveauté n°98**, `kind: "site"`, `date: "2026-12-16"` :
  - titre : « Les inscrits Discord sans compte liés à leurs persos » ;
  - texte (3 à 4 phrases) : ce que voient les officiers (« 🔗 Lier… » sur un ✱, ou « Créer sa fiche… »), ce que ça change
    (son perso partout, la compo, les invitations, la Présence, le butin compté), et la reprise en liant son Discord.
  - Traduction anglaise.
- [ ] **Step 2 : Confidentialité (FR et EN)**, section « Battle.net et Discord » ou « Guilde » : la phrase du §9 de la
  conception.
- [ ] **Step 3 : Vérification complète** : `bash /tmp/claude-0/s/405414735112/scratchpad/full.sh` (délai 600 000 ms).
  Attendu : `full: rc=0` (typecheck, game-data, API, bot, Lua, i18n, build, Companion, e2e).
- [ ] **Step 4 : Commit** « Inscrits Discord : Nouveauté n°98 et confidentialité »
