# Salons par raid et nouvelle annonce du raid (Discord) : plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** premier patch (choix de Flo du 11/12 : « code déjà l'amélioration du bot discord en 1er patch ») : le bot crée
un salon Discord pour chaque raid (réglage de la guilde), le renomme, le supprime 24 h après ; le salon à part des raids
récurrents est retiré ; l'annonce du raid prend la piste B « façon Raid-Helper » (colonnes par classe, 5 boutons). Le
butin des raids suit dans un second patch (`2026-12-10-butin-raids.md`).

**Architecture :** le site garde une ligne par salon créé (`raid_channels`) ; le bot relève le travail (à créer, à
renommer, à supprimer) comme il relève les annonces, agit sur Discord et rapporte ; le salon effectif d'un raid devient
« son salon, sinon #raids ». L'annonce reste un encadré Discord classique (colonnes côte à côte), rendue par
`apps/bot/src/render.ts`.

**Tech Stack :** TypeScript (Fastify + Drizzle, React, discord.js), Vitest, Playwright.

**Spec :** `docs/superpowers/specs/2026-12-11-salons-par-raid-design.md` (maquette `maquette-salons-par-raid.png`, source
`/tmp/claude-0/s/405414735112/scratchpad/maq2/salons.html`) et `docs/superpowers/specs/2026-12-11-annonce-raid-design.md`
(maquette `maquette-annonce-raid-B.png`, source `/tmp/claude-0/s/405414735112/scratchpad/maq3/annonce-b.html`).
Tâches reprises du plan `2026-12-10-butin-raids.md` (Tasks 8 à 12), renumérotées.

## Global Constraints

- Salons : réglage **coupé par défaut** ; salon nommé `<raid>-<jour>-<jj-mm>` (langue de la guilde, minuscules, sans
  accents, 90 caractères au plus ; sans date : `<raid>`) ; supprimé **24 h après l'heure du raid** ou avec le raid ;
  nouvel essai **toutes les heures** après un refus ; le bot ne supprime **que** les salons dont il a rapporté la création.
- Numéros : **Nouveauté n°90** et **migration 0056** pour ce patch (le butin des raids prend la n°91) ; à noter dans
  `claude/patchs-en-attente.md`.
- Textes : français correct, anglais traduit (`node scripts/i18n-check.mjs`), y compris ceux du bot.
- Machines : commandes de Flo sur le **PC (PowerShell, `C:\Dev\forever-roster`)** ou le **serveur (bash, `~/forever-roster`)**, toujours dites.
- Sécurité : la clé du bot ne quitte pas le bot ; le site n'expose que les noms des salons, jamais leurs identifiants.

## Review Focus

1. **Salon créé sur Discord, rapport au site perdu** (API redémarrée) : au tour suivant le bot rapporte le même salon,
   il n'en crée jamais un second, et aucun salon ne reste inconnu du site. Test : Task 3.
2. **Raid supprimé (ou réglage coupé) pendant la création** : le site garde quand même la ligne, sans raid, et le bot
   supprime le salon au tour suivant. Test : Task 2.
3. **Commande tapée dans le salon d'un raid** (`/raid`, `/sondage`, `/dispos`) : la guilde est trouvée ; un sondage est
   posé dans #raids, pas dans ce salon qui va disparaître. Test : Task 2.
4. **#raids délié ou changé** alors que des raids ont leur salon : leurs salons et leurs lignes sont supprimés, les
   annonces suivent #raids (ou s'arrêtent), rien n'est créé sans #raids. Test : Task 2.
5. **Annonce déjà publiée dans #raids quand le salon arrive** (réglage activé après coup, ou nouvel essai après un
   refus) : elle est effacée de #raids, jamais en double. Test : Task 2.

---

### Task 1 : retrait du salon à part des raids récurrents

**Files :**
- Create : `apps/api/drizzle/0056_salons_par_raid.sql` (+ `meta/0056_snapshot.json`, `_journal.json`) par
  `npm run db:generate -- --name salons_par_raid` (dans `apps/api`), tête écrite à la main (ci-dessous) ;
  `apps/web/src/components/raidTemplates.ts` (`useRaidTemplates` et `RaidTemplate`, sans `discord`, déplacés).
- Delete : `apps/web/src/components/TemplateChannel.tsx`.
- Modify : `apps/api/src/db/schema.ts` (colonnes `discord_*` et index `raid_templates_discord_channel_uq` de
  `raid_templates` retirés), `apps/api/src/lib/channels.ts`, `apps/api/src/lib/signups.ts`, `apps/api/src/routes/reach.ts`,
  `apps/api/src/routes/templates.ts`, `apps/api/src/internal.ts`, `apps/bot/src/api.ts`, `apps/bot/src/channels.ts`,
  `apps/bot/src/main.ts`, `apps/bot/src/i18n/en.json`, `apps/web/src/components/GroupRaids.tsx`,
  `apps/web/src/components/AdminSections.tsx`, `apps/web/src/i18n/en.json`, `docs/operations.md` (point 12).
- Test : `apps/api/test/salons.test.ts`, `apps/bot/test/channels.test.ts`.

**Interfaces :**
- Produces :
  - `EFFECTIVE_CHANNEL` = salon des raids du groupe (Task 2 y ajoute le salon du raid) ; `TEMPLATE_OF_RAID`,
    `retirePastTemplateAnnouncements`, `channelNames` supprimés ; `LINKED_KINDS = ["group", "orders", "outings", "polls"]` ;
  - routes supprimées : `POST/DELETE /api/groups/:id/raid-templates/:templateId/discord(/code)`,
    `GET /internal/discord/channel-names`, `POST /internal/discord/templates/:id/channel` ; plus de branche « raid
    récurrent » dans `/internal/discord/bind`, `groupForChannel`, `linked-channels`, `channel-name` ;
    `refuseTemplateChannel` supprimé (ses 4 appels) ; un raid récurrent n'a plus de champ `discord` ;
  - bot : `createLinkedNames(api, fetchChannel, log)` (ex-`createChannelNamer`, seulement les noms des salons liés),
    `templateLinkedReply`, `channelNames`, `channelReport` supprimés ; boucle toutes les 5 minutes gardée ;
  - types d'audit `template_discord_linked` / `template_discord_unlinked` et leurs libellés web **gardés** (journal passé).
- Tête de la migration (avant les `ALTER` générés) :
  ```sql
  -- Salon à part des raids récurrents retiré (11/12/2026) : leurs annonces sont effacées (file discord_deletions) puis
  -- republiées par la relève ; les salons eux-mêmes restent sur Discord (Flo les supprime à la main).
  INSERT INTO "discord_deletions" ("channel_id", "message_id") SELECT r."discord_channel_id", r."discord_message_id" FROM "raids" r JOIN "raid_templates" t ON t."id" = r."template_id" WHERE r."discord_message_id" IS NOT NULL AND r."discord_channel_id" = t."discord_channel_id";--> statement-breakpoint
  UPDATE "raids" r SET "discord_channel_id" = NULL, "discord_message_id" = NULL, "discord_synced_at" = NULL FROM "raid_templates" t WHERE t."id" = r."template_id" AND r."discord_channel_id" = t."discord_channel_id";--> statement-breakpoint
  ```

- [ ] **Step 1 : tests (échouent)**, `salons.test.ts` : la partie « salon à part pour un raid récurrent » et son
  `scene` sont retirés (Task 2 réécrit la partie salons) ; nouvelle partie « salon à part retiré » :
  - un raid récurrent n'a plus de `discord` (`GET …/raid-templates`) ;
  - `POST /api/groups/:id/raid-templates/:tid/discord/code` → 404 ; `GET /internal/discord/channel-names` → 404 ;
  - un raid généré par un raid récurrent est dans l'outbox avec `channelId` = salon du groupe ;
  - `GET /internal/discord/linked-channels` : aucun `kind` hors `group`, `orders`, `outings`, `polls`.
  Partie « nom des salons liés » gardée, sans raid récurrent. `channels.test.ts` (bot) : tests de renommage et de
  `templateLinkedReply` retirés, tests des noms liés gardés sur `createLinkedNames`.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** implémenter (API, schéma, migration générée + tête ; bot ; web : `raidTemplates.ts`, `GroupRaids` sans
  la ligne « Salon Discord », `AdminSections` sans `TemplateChannels` ni la phrase « Un raid récurrent peut aussi avoir
  son propre salon… ») ; textes inutilisés retirés (`i18n_prune.py`) ; `docs/operations.md` point 12 : « retiré le
  11/12/2026 (migration 0056) : voir le point 19 » et les lignes 566 et 651 qui en parlaient.
- [ ] **Step 4 : migration vérifiée à la main** : base `forever_mig` migrée jusqu'à 0055 depuis un worktree de
  `origin/main`, un raid récurrent lié (`discord_channel_id` = `C1`) et un de ses raids publié dans `C1`, puis migration
  de la branche : une ligne `C1/<message>` dans `discord_deletions`, le raid sans salon ni message.
- [ ] **Step 5 :** API, bot, game-data verts ; typecheck ; e2e qui citaient le salon à part ajustés (`rg "récurrent" e2e`).
- [ ] **Step 6 :** commit « Discord : salon à part des raids récurrents retiré ».

### Task 2 : un salon par raid, côté site (API)

**Files :**
- Create : `packages/game-data/src/raid-channels.ts` (+ `raid-channels.test.ts`), `apps/api/src/lib/raid-channels.ts`,
  `apps/api/src/routes/raid-channels.ts`.
- Modify : `apps/api/src/db/schema.ts`, migration 0056 **régénérée** (supprimer `0056_*.sql`, `meta/0056_snapshot.json`
  et l'entrée 56 du `_journal.json`, `npm run db:generate -- --name salons_par_raid`, remettre la tête de la Task 1),
  `apps/api/src/lib/channels.ts`, `apps/api/src/lib/signups.ts`, `apps/api/src/routes/reach.ts`, `apps/api/src/internal.ts`,
  `apps/api/src/internal-polls.ts`, `apps/api/src/routes/groups.ts`, `apps/api/src/app.ts`, `apps/api/src/lib/audit.ts`,
  `packages/game-data/src/index.ts`.
- Test : `apps/api/test/salons.test.ts`.

**Interfaces :**
- Consumes : `channelNameFor`, `GAME_TIMEZONE` (game-data), `retireAnnouncements`, `KEEP_AFTER_MS`.
- Produces :
  - game-data : `RAID_CHANNEL_ERRORS = ["permission", "full", "missing", "other"] as const`, `type RaidChannelError`,
    `RAID_CHANNEL_KEEP_MS = 24 * 3600e3`, `raidChannelName(raidName: string, date: Date | null, timeZone = GAME_TIMEZONE, lang: "fr" | "en" = "fr"): string`
    (apostrophes retirées, accents retirés, `œ`/`æ` → `oe`/`ae`, le reste hors `[a-z0-9]` → `-`, tirets fusionnés et
    rognés, nom vide → `raid` ; puis `-` + `channelNameFor(date, …)` ; partie du nom raccourcie pour 90 caractères au plus) ;
  - schéma : table `raid_channels` (`id` bigserial, `raid_id` uuid → raids `on delete set null`, `guild_id`, `channel_id`,
    `name` non nuls, `notice_channel_id`, `notice_message_id`, `created_at` ; uniques : `raid_id` non nul, `channel_id`) ;
    `groups.one_channel_per_raid` (booléen, défaut `false`), `groups.raid_channel_error` (texte, `RAID_CHANNEL_ERRORS` ou
    nul, contrainte), `groups.raid_channel_retry_at` ;
  - `lib/channels.ts` : `CHANNEL_OF_RAID = eq(raidChannels.raidId, raids.id)` (jointure gauche) ;
    `EFFECTIVE_CHANNEL = coalesce(raid_channels.channel_id, groups.discord_channel_id)` ; tous ses usages joignent
    `raid_channels` par `CHANNEL_OF_RAID` (outbox, rappels, relances, demandes, `loadRaid`, `retireAnnouncements`, reach) ;
  - `lib/raid-channels.ts` :
    - `releaseRaidChannels(db: Db, opts: { groupId?: string; now?: Date }): Promise<number>` : avec `groupId`, tous les
      salons des raids du groupe ; sans, ceux des raids passés depuis plus de 24 h, et ceux des groupes au réglage coupé
      ou sans #raids. `raid_id` → null (la ligne devient « à supprimer ») ; les champs Discord des raids dont l'annonce
      était dans ces salons sont vidés (le message part avec le salon ; un raid à venir est republié dans #raids) ;
    - `awaitingChannel(now: Date): SQL` : réglage activé, #raids lié, pas d'erreur en cours (`raid_channel_retry_at` nul
      ou passé), pas de ligne `raid_channels` pour ce raid. L'outbox **exclut** ces raids (pas de passage par #raids) ;
    - `raidChannelWork(db: Db, now: Date): Promise<RaidChannelWork>` : `releaseRaidChannels(db, { now })` d'abord ;
      `create` (au plus 10) : raids qui attendent leur salon, sans date ou après « maintenant − 12 h » ; `rename` : salons
      dont `name` ≠ `raidChannelName(raid.name, raid.scheduledAt, GAME_TIMEZONE, group.lang)` ; `remove` (au plus 20) :
      lignes sans raid ;
    - `type RaidChannelWork = { create: { raidId: string; groupId: string; guildId: string; modelChannelId: string; name: string; raidName: string; scheduledAt: string | null; lang: "fr" | "en" }[];
      rename: { id: number; channelId: string; name: string; raidName: string; scheduledAt: string | null; lang: "fr" | "en"; notice: { channelId: string; messageId: string } | null }[];
      remove: { id: number; channelId: string; notice: { channelId: string; messageId: string } | null }[] }` ;
    - `recordRaidChannel(db: Db, b: { raidId: string; guildId: string; channelId: string; name: string; noticeChannelId: string | null; noticeMessageId: string | null }, now: Date): Promise<{ kept: boolean }>` :
      gardée sur le raid s'il existe toujours, réglage activé, #raids lié et sans autre salon (l'erreur en cours n'empêche
      pas : un salon créé avant un refus reste) ; alors erreur de la guilde effacée, `retireAnnouncements`,
      `bus.group({ t: "raids" })` ; sinon ligne sans raid, supprimée au tour suivant ;
    - `raidChannelSettings(db: Db, groupId: string): Promise<{ each: boolean; error: RaidChannelError | null; retryAt: string | null; open: string[] }>`
      (`open` : noms des salons des raids du groupe, par date ; jamais d'identifiant) ;
    - `groupOfRaidChannel(db: Db, guildId: string, channelId: string): Promise<GroupRow | null>` ;
  - routes internes : `GET /internal/discord/raid-channels` → `RaidChannelWork` ; `POST /internal/discord/raid-channels`
    (corps de `recordRaidChannel`) → `{ kept }` ; `POST /internal/discord/raid-channels/:id/renamed` `{ name }` ;
    `DELETE /internal/discord/raid-channels/:id` ; `POST /internal/discord/groups/:groupId/raid-channel-error`
    `{ error: RaidChannelError }` → erreur notée, `raid_channel_retry_at` = maintenant + 1 h, `bus.group({ t: "group" })` ;
  - routes du site (`routes/raid-channels.ts`, préfixe `/api/groups`) : `GET /:id/raid-channels` (membre) →
    `{ settings }` ; `PUT /:id/raid-channels` (officier) `{ each: boolean }` : coupé → `releaseRaidChannels(db, { groupId })` ;
    erreur effacée dans les deux sens ; audit `group_raid_channels` `{ each }` ; `bus.group` `group` et `raids` ;
  - `groupForChannel` trouve aussi le groupe par le salon d'un raid ; `internal-polls.ts` : un sondage tapé dans le
    salon d'un raid a pour salon de repli `g.discordChannelId` ;
  - #raids délié (`routes/groups.ts`) ou changé (`/internal/discord/bind`, branche du groupe) :
    `releaseRaidChannels(db, { groupId })` avant `retireAnnouncements`.

- [ ] **Step 1 : tests game-data (échouent)** :
  ```ts
  const thu = new Date("2026-12-10T20:00:00Z"), sat = new Date("2026-12-12T19:30:00Z");
  expect(raidChannelName("Hyjal", thu, "Europe/Paris", "fr")).toBe("hyjal-jeudi-10-12");
  expect(raidChannelName("Onyxia's Lair", sat, "Europe/Paris", "en")).toBe("onyxias-lair-saturday-12-12");
  expect(raidChannelName("Cœur du Magma — 2e soir", null)).toBe("coeur-du-magma-2e-soir");
  expect(raidChannelName("!!!", null)).toBe("raid");
  expect(raidChannelName("x".repeat(200), thu).length).toBeLessThanOrEqual(90);
  expect(raidChannelName("x".repeat(200), thu).endsWith("-jeudi-10-12")).toBe(true);
  ```
- [ ] **Step 2 : tests API (échouent)**, `salons.test.ts`, partie « un salon par raid » (une scène : groupe lié à #raids,
  officier et membre Discord liés, un raid ponctuel à J+2 ; `work()` = `GET /internal/discord/raid-channels`,
  `created(raidId, channelId)` = `POST /internal/discord/raid-channels` avec une ligne `notice`) :
  1. coupé par défaut : `work().create` vide ; le raid est dans l'outbox, salon = #raids ;
  2. activé (`PUT …/raid-channels { each: true }`) : le raid n'est plus dans l'outbox ; `work().create` le contient avec
     `modelChannelId` = #raids et `name` = `raidChannelName(…)` ; après `created` : `{ kept: true }`, l'outbox le donne
     avec `channelId` = son salon, `GET …/raid-channels` → `open: [name]`, aucun identifiant dans la réponse ;
  3. (Review Focus 5) annonce déjà publiée dans #raids avant l'activation : après `created`, la file des suppressions
     contient `#raids/<message>` ; l'outbox republie dans le salon du raid, une seule fois ;
  4. nom ou date changés (`PATCH` du raid) : `work().rename` = `[{ id, name: nouveau nom, notice }]` ; après `renamed`,
     vide ;
  5. raid passé depuis 25 h (date mise en base) : `work().remove` le contient (avec sa `notice`) ; supprimé du site :
     pareil ; raid sans date : jamais dans `remove` ; après `DELETE …/raid-channels/:id`, la ligne n'existe plus ;
  6. refus (`raid-channel-error { error: "permission" }`) : `settings.error` = `"permission"` ; `work().create` vide ;
     le raid est dans l'outbox (#raids) ; `raid_channel_retry_at` passé (mis en base) : à nouveau dans `create` ;
     `created` efface l'erreur ;
  7. couper le réglage : `work().remove` contient tous les salons du groupe ; les raids à venir reviennent dans l'outbox,
     salon = #raids ;
  8. (Review Focus 2) `created` pour un raid supprimé entre-temps → `{ kept: false }`, et le salon est dans `remove` ;
  9. (Review Focus 3) `/raid` tapé dans le salon d'un raid crée le raid dans la guilde ; un sondage créé depuis ce salon
     (route interne des sondages) a pour salon #raids ;
  10. (Review Focus 4) délier #raids, ou lier un autre salon des raids : tous les salons des raids du groupe dans
      `remove` ; `work().create` vide tant que #raids n'est pas lié ;
  11. un membre ne peut pas changer le réglage (403) ; le journal de la guilde note `group_raid_channels`.
- [ ] **Step 3 :** échec constaté.
- [ ] **Step 4 :** implémenter : game-data, schéma, migration régénérée (+ tête), `lib/raid-channels.ts`, routes,
  `EFFECTIVE_CHANNEL` et ses jointures, outbox (`awaitingChannel` exclu), `groupForChannel`, sondages, délier / changer
  #raids, audit (`group_raid_channels`).
- [ ] **Step 5 :** game-data et API verts ; typecheck vert ; migration appliquée sur `forever_test` neuve.
- [ ] **Step 6 :** commit « Discord : un salon par raid (site) ».

### Task 3 : un salon par raid, côté bot

**Files :**
- Create : `apps/bot/src/raid-channels.ts`, `apps/bot/test/raid-channels.test.ts`.
- Modify : `apps/bot/src/api.ts`, `apps/bot/src/main.ts`, `apps/bot/src/i18n/en.json`.

**Interfaces :**
- Consumes : les routes internes de la Task 2 (mêmes formes) ; `RaidChannelError` (game-data).
- Produces :
  - `api.ts` : types `RaidChannelWork` (même forme que la Task 2) ; `raidChannels(): Promise<RaidChannelWork>`,
    `raidChannelCreated(b): Promise<{ kept: boolean }>`, `raidChannelRenamed(id: number, name: string)`,
    `raidChannelRemoved(id: number)`, `raidChannelFailed(groupId: string, error: RaidChannelError)` ;
  - `raid-channels.ts` :
    - `interface RaidChannelDiscord { create(c: { guildId: string; modelChannelId: string; name: string }): Promise<string>; send(channelId: string, text: string): Promise<string>; edit(channelId: string, messageId: string, text: string): Promise<void>; rename(channelId: string, name: string): Promise<void>; removeChannel(channelId: string): Promise<void>; removeMessage(channelId: string, messageId: string): Promise<void> }`
      (les deux `remove…` ne lèvent rien pour un salon ou un message déjà supprimé) ;
    - `class MissingModel extends Error` : levée par `create` quand le salon modèle (#raids) est introuvable ou n'est pas
      un salon textuel de serveur ;
    - `raidChannelError(e: unknown): RaidChannelError` : 50013 ou 50001 → `permission` ; 30013, ou 50035 dont l'erreur
      brute contient `MAX_CHANNELS` → `full` ; 10003 ou `MissingModel` → `missing` ; le reste → `other` ;
    - `noticeText(v: { channelId: string; raidName: string; scheduledAt: string | null; lang: Lang }): string` :
      « 📅 Nouveau raid : <#id> · {raid}, <t:unix:F> » (sans date : sans la virgule ni l'heure), anglais « 📅 New raid:
      <#id> · {raid}, <t:unix:F> » ; la date en horodatage Discord, comme les annonces (chacun la lit dans sa langue et
      son fuseau) ;
    - `createRaidChannels(api, discord: RaidChannelDiscord, log: Logger, now = () => Date.now()): { tick(): Promise<void> }` :
      un tour à la fois ; **créer** : salon, puis ligne dans le salon modèle (refus de la ligne : salon rapporté sans
      ligne), puis rapport ; salon créé mais rapport en échec : gardé en mémoire et **rapporté au tour suivant sans en
      créer un autre** ; refus de création : `raidChannelFailed` une fois par guilde et par tour, les autres raids de
      cette guilde attendent ; **renommer** : salon puis ligne (texte refait), puis rapport ; en erreur, pas de nouvel
      essai avant 1 h ; **supprimer** : ligne, puis salon, puis rapport ; en erreur, pas avant 1 h ;
  - `main.ts` : `create` = salon textuel dans la catégorie du salon modèle (`parent` = celle de #raids, ou aucune),
    droits = ceux de #raids recopiés (`permissionOverwrites`) plus, pour le bot lui-même, Voir le salon, Envoyer des
    messages, Intégrer des liens, Voir les anciens messages et Gérer les salons (fusionnés avec une permission déjà
    présente pour lui), motif « Roster : salon du raid » ; relève `setInterval(cfg.pollMs)` comme les annonces.

- [ ] **Step 1 : tests (échouent)**, `raid-channels.test.ts`, avec une fausse API et un faux Discord (comme `channels.test.ts`) :
  1. crée le salon, pose la ligne dans #raids, rapporte `{ raidId, channelId, name, noticeChannelId: modèle, noticeMessageId }` ;
  2. ligne refusée : salon rapporté avec `noticeChannelId: null, noticeMessageId: null` ;
  3. (Review Focus 1) `raidChannelCreated` lève au 1er tour : au 2e tour (même raid dans `create`), `create` du faux
     Discord appelé **une seule fois** en tout, rapport du même salon ;
  4. refus 50013 → `raidChannelFailed(groupId, "permission")` une fois, le 2e raid de la même guilde n'est pas tenté ;
     30013 → `full` ; 50035 « CHANNEL_PARENT_MAX_CHANNELS » → `full` ; `MissingModel` → `missing` ; autre → `other` ;
  5. renomme, refait la ligne (`edit` avec `noticeText`), rapporte ; renommage refusé : pas de nouvel essai avant 1 h
     (horloge simulée), puis nouvel essai ;
  6. supprime la ligne puis le salon, rapporte ; salon déjà supprimé : rapporté quand même ;
  7. `noticeText` : `{ channelId: "1", raidName: "Hyjal Summit", scheduledAt: "2026-12-10T20:00:00.000Z", lang: "fr" }`
     → `"📅 Nouveau raid : <#1> · Hyjal Summit, <t:1796932800:F>"` ; même chose en `en` → `"📅 New raid: <#1> · Hyjal Summit, <t:1796932800:F>"` ;
     sans date → `"📅 Nouveau raid : <#1> · Hyjal Summit"`.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** implémenter `raid-channels.ts`, `api.ts`, branchement dans `main.ts` ; anglais du bot (`en.json`).
- [ ] **Step 4 :** bot vert, typecheck vert, `node scripts/i18n-check.mjs` vert.
- [ ] **Step 5 :** commit « Discord : un salon par raid (bot) ».

### Task 4 : réglage « Où vont les raids », Nouveauté n°90, documentation

**Files :**
- Create : `e2e/salons.spec.ts`.
- Modify : `apps/web/src/components/AdminSections.tsx` (`RaidChannelsSetting` dans `DiscordChannel`, entre les boutons
  et `NudgeSettings` ; libellé d'audit `group_raid_channels` du journal de la guilde),
  `apps/web/src/news.ts`, `apps/web/src/i18n/en.json`, `docs/operations.md`.

**Interfaces :**
- Consumes : `GET/PUT /api/groups/:id/raid-channels` (Task 2).
- Produces : `RaidChannelsSetting({ groupId, channelName, guard })`, affiché seulement quand #raids est lié, d'après la
  maquette validée : titre « Où vont les raids », deux choix « Un salon pour chaque raid » (« Le bot crée le salon du
  raid à côté de #raids (même catégorie, mêmes droits), y pose l'annonce et le signale d'une ligne dans #raids. Il le
  supprime 24 h après le raid, ou dès que le raid est supprimé. ») et « Tous dans #raids » (« Comme avant : une annonce
  par raid dans ce salon. ») ; « Salons ouverts : #… · #… » ; encadré d'erreur selon le code (`permission` : « Le bot
  n'a pas le droit de créer le salon du raid : donne-lui « Gérer les salons » sur la catégorie de #raids. Les raids sont
  publiés dans #raids en attendant ; il réessaie toutes les heures. » ; `full` : catégorie pleine (50 salons) ;
  `missing` : #raids introuvable ; `other` : nouvel essai dans une heure) ; aide « Le bot a besoin de « Gérer les
  salons » sur la catégorie de #raids. Plus de salon à part par raid récurrent : chaque raid a le sien. » ; le nom
  réel de #raids remplace « #raids ».

- [ ] **Step 1 : e2e (échoue)**, `salons.spec.ts` (groupe créé en base avec #raids lié, comme `sondages.spec.ts`, un raid
  à venir avec sa ligne `raid_channels`, erreur `permission` posée en base) : Administration › Discord montre « Où vont
  les raids », « Tous dans #raids » coché ; cocher « Un salon pour chaque raid », recharger : coché ; « Salons ouverts »
  montre le nom ; l'encadré d'erreur est visible ; capture `SHOTS_DIR`.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** composant, styles (classes de la maquette : `ann`, `ann-prev`), textes FR/EN, libellé d'audit.
- [ ] **Step 4 :** Nouveauté n°90 (site, date du jour) « Un salon Discord pour chaque raid » : le réglage, le nom des
  salons, la ligne dans #raids, la suppression 24 h après, le droit « Gérer les salons » sur la catégorie ; le salon à
  part des raids récurrents est retiré (et avec lui l'erreur « Code invalide ou expiré » de sa liaison) ; anglais.
- [ ] **Step 5 :** `docs/operations.md` point 19 « Un salon par raid » (réglage, droits à donner sur la catégorie, noms,
  ligne, suppression, refus et nouvel essai, routes internes, migration 0056, anciens salons à supprimer à la main) ;
  ligne de l'invitation : « Gérer les salons » toujours hors du lien, à donner sur la catégorie de #raids.
- [ ] **Step 6 :** e2e `salons` vert ; `node scripts/i18n-check.mjs` vert.
- [ ] **Step 7 :** commit « Discord : réglage « Où vont les raids », Nouveauté n°90 ».

### Task 5 : nouvelle annonce du raid sur Discord (piste B)

**Spec :** `docs/superpowers/specs/2026-12-11-annonce-raid-design.md` (validée par Flo le 11/12), maquette
`maquette-annonce-raid-B.png` (source : `/tmp/claude-0/s/405414735112/scratchpad/maq3/annonce-b.html`).

**Files :**
- Modify : `apps/bot/src/render.ts`, `apps/bot/src/ids.ts`, `apps/bot/src/main.ts`, `apps/bot/src/api.ts`,
  `apps/bot/src/i18n/en.json`, `apps/api/src/internal.ts` (vue du raid), `apps/web/src/news.ts` et
  `apps/web/src/i18n/en.json` (Nouveauté n°90).
- Test : `apps/bot/test/bot.test.ts` (partie « annonce »), `apps/bot/test/anglais.test.ts`, `apps/bot/test/reach.test.ts`,
  `apps/api/test/phase3.test.ts` (vue du raid).

**Interfaces :**
- Consumes : `EmojiLookup` (`emoji(cls)` : icône de classe ; `emoji(cls, spec)` : icône de spé), `lootModeLabel`,
  `classesOf`, `SIGNUP_LABEL`.
- Produces :
  - vue du raid (API et `RaidView.raid` du bot) : `leader: string | null` (nom affiché du créateur du raid) et
    `lootMode: LootMode` ; les inscrits restent dans l'ordre d'arrivée (`listSignups`) ;
  - `renderEmbed(v, emoji)` : `title` = nom du raid (`url` du raid) ; `description` = « {guilde} · {mode de butin} »,
    puis « 👑 **{leader}**  📅 **<t:X:D>**  🕘 **<t:X:t>**  ⏳ <t:X:R> » (sans date : seulement 👑), puis
    « 👥 **{viennent} / {taille}**  {🛡️} **n**  {✚} **n**  {⚔️} **n** » (icônes de rôle du bot si elles existent) ;
    champs : une colonne `inline` par classe ayant des inscrits qui viennent, dans l'ordre de `classesOf`, nom
    « {icône de classe} {Pluriel} ({n}) », lignes « `{rang}` {icône de spé} **{nom}** » (+ « ⏰ » en retard ; sans icône :
    « · {spé} » après le nom ; `rang` = position dans `v.signups`, à partir de 1), coupées par `fitLines` ; inscrits sans
    classe : colonne « Sans classe » ; compo validée : les colonnes sont celles d'aujourd'hui (groupes, puis
    « Inscrits non placés ») sous le même en-tête ; `footer.text` = « 🤔 Peut-être (n) noms · 🔁 Reroll (n) noms ·
    🪑 Banc (n) noms · ❌ Absents (n) » (parties vides omises ; rien : pas de pied) ; plus de `timestamp` ;
  - `renderButtons(v)` : une rangée : « ✅ Je viens » (`st`/`present`, vert), « 🤔 Peut-être » (`st`/`tentative`),
    « Absent » (`st`/`absent`, rouge), « Autre… » (`more`), « Voir le raid » (lien) ;
  - `ids.ts` : action `{ a: "more"; raidId: string }` (`fr|more|<id>`) ; `renderMore(v): MessagePayload` : réponse
    visible du seul cliqueur, boutons « ⏰ En retard », « 🔁 Reroll », « 🪑 Banc » (`st`) et « Me désinscrire » (`off`) ;
  - libellés pluriels des classes FR/EN dans `render.ts` (`Guerriers`/`Warriors`, `Paladins`, `Chasseurs`/`Hunters`,
    `Voleurs`/`Rogues`, `Prêtres`/`Priests`, `Chamans`/`Shamans`, `Mages`, `Démonistes`/`Warlocks`, `Druides`/`Druids`).

- [ ] **Step 1 : tests (échouent)**, `bot.test.ts` partie « annonce » réécrite (vue de test avec `leader: "Tournicoti"`,
  `lootMode: "softres"`, `size: 20`, date `2026-12-10T20:00:00.000Z`) :
  ```ts
  const e = renderAnnouncement(view()).embeds[0]!;
  expect(e.description).toContain("· Soft reserve");
  expect(e.description).toContain("👑 **Tournicoti**  📅 **<t:1796932800:D>**  🕘 **<t:1796932800:t>**  ⏳ <t:1796932800:R>");
  expect(e.description).toMatch(/👥 \*\*\d+ \/ 20\*\*/);
  expect(e.fields!.every(f => f.inline)).toBe(true);           // une colonne par classe
  expect(e.fields![0]!.name).toBe("Guerriers (3)");             // sans émojis : le pluriel et le nombre
  expect(e.fields![0]!.value.split("\n")[0]).toBe("`1` **Brakka** · Protection");
  expect(e.footer!.text).toBe("🤔 Peut-être (2) Kaelith, Vorn · 🪑 Banc (1) Sarn · ❌ Absents (3)");
  expect(e.timestamp).toBeUndefined();
  const row = renderAnnouncement(view()).components;
  expect(row).toHaveLength(1);
  expect(row[0]!.components.map(c => ("label" in c ? c.label : ""))).toEqual(["✅ Je viens", "🤔 Peut-être", "Absent", "Autre…", "Voir le raid"]);
  expect(decodeId(encodeId({ a: "more", raidId: RAID }))).toEqual({ a: "more", raidId: RAID });
  expect(renderMore(view()).components[0]!.components.map(c => ("label" in c ? c.label : ""))).toEqual(["⏰ En retard", "🔁 Reroll", "🪑 Banc", "Me désinscrire"]);
  ```
  plus : avec émojis, l'en-tête de colonne commence par l'icône de classe et la ligne par l'icône de spé ; un retardataire
  finit par « ⏰ » ; 40 DPS d'une classe : la colonne finit par « … et N autres » ; compo publiée : colonnes « Groupe n »
  sous le même en-tête (`reach.test.ts` adapté) ; `anglais.test.ts` : « Warriors (3) », « ✅ I'm in », « Maybe »,
  « Other… », « View raid », pied « 🤔 Maybe (2) … » (libellés anglais existants des statuts) ; rappel de la veille : même
  rangée de boutons. API (`phase3.test.ts`) : la vue du raid donne `leader` (nom du créateur) et `lootMode`.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** implémenter (API : `leader`, `lootMode` dans `layout`/`view` ; bot : `render.ts`, `ids.ts`, gestion de
  `more` dans `main.ts` : `reply` éphémère avec `renderMore`) ; textes anglais du bot ; anciens textes inutilisés retirés.
- [ ] **Step 4 :** bot et API verts, typecheck vert, `node scripts/i18n-check.mjs` vert.
- [ ] **Step 5 :** Nouveauté n°90 : une phrase sur la nouvelle annonce (colonnes par classe, numéros d'arrivée, 5 boutons
  dont « Autre… ») ; anglais ; i18n-check vert.
- [ ] **Step 6 :** commit « Discord : nouvelle annonce du raid ».

### Task 6 : vérification et livraison

- [ ] **Step 1 :** `npm run typecheck`, `npm test`, tests Lua, `npm run build`, build du Companion, e2e complets
  (`forever_e2e` recréée) ; chiffres notés.
- [ ] **Step 2 :** revue finale de la branche ; patch `discord-salons.patch` (`git format-patch --binary --stdout origin/main`),
  vérifié par `git am` sur `origin/main` (arbre identique) ; ou push de `claude/discord-salons` si le dépôt est dans les
  sources de la session.
- [ ] **Step 3 :** livraison (conversation et Claude outputs : patch et captures), registre `claude/patchs-en-attente.md`,
  commandes pour Flo : PC (PowerShell, `C:\Dev\forever-roster`) `git am` puis `git push` ; serveur (bash,
  `~/forever-roster`) `bash scripts/deploy.sh` ; sur Discord : donner « Gérer les salons » au bot sur la catégorie de
  #raids, activer « Un salon pour chaque raid », supprimer à la main les anciens salons des raids récurrents.
