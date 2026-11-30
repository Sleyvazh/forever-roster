# Résumé du raid et podium (Warcraft Logs) — plan

> For agentic workers: REQUIRED SUB-SKILL: superpowers:executing-plans (inline, choisi par Flo). Steps use `- [ ]`.

**Goal:** `/logs lien:<rapport>` (et un champ sur la page du raid) lit le rapport sur Warcraft Logs, garde un résumé
(podium DPS, prix, boss, morts) et le publie en carte Discord et en page publique `/resume/<id>`.

**Architecture:** calcul pur dans `@forever/game-data` (`wcl.ts`) sur une forme normalisée ; client GraphQL et
normalisation dans l'API (`lib/wcl.ts`) ; table `raid_logs` ; routes site, publique et interne ; `/logs` dans le bot
(rendu pur dans `logs-core.ts`) ; page publique et encadré du Bilan dans le web.

**Tech:** TypeScript, Fastify, Drizzle/PostgreSQL, zod, discord.js, React/Vite, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-podium-logs-design.md`

## Global Constraints

- Variables : `WCL_CLIENT_ID`, `WCL_CLIENT_SECRET`, `WCL_API_URL` (défaut `https://forever.warcraftlogs.com/api/v2/client`),
  jeton sur `https://www.warcraftlogs.com/oauth/token` (client credentials).
- Lien accepté : `https://*.warcraftlogs.com/reports/<code>` (fragment et requête ignorés) ou le code seul, `^[A-Za-z0-9]{16}$`.
- Podium : 3 meilleurs DPS moyens sur les combats de boss, joueurs au rôle DPS seulement ; ex æquo : dégâts totaux.
- Prix (un gagnant, montré si > 0) : `guardian` soins effectifs, `bulwark` dégâts subis parmi les tanks, `silence`
  interruptions, `antidote` dissipations sur alliés, `purge` dissipations sur ennemis ; `standing` liste des présents
  au premier et au dernier combat de boss sans mort (cachée si vide).
- Morts : un nombre total, jamais de nom.
- Rattachement : raid de la guilde à 4 h près du début du rapport, le plus proche ; sinon aucun.
- Droits : officiers (et propriétaire) de la guilde, ou créateur du raid rattaché ; retirer : officiers.
- « Actualiser » : une fois par minute et par résumé au plus.
- Textes du site en français dans le code, anglais dans `en.json` ; bot dans `apps/bot/src/i18n` ; serveur dans son catalogue.
- Nouveauté n°87 ; migration 0053 dans la branche, renumérotée à la livraison si `guilde-alerte.patch` (0053) est sur main.

## Review Focus

1. Rapport privé, introuvable, code mal formé, ou sans combat de boss : erreur claire, rien gardé, réponse éphémère.
2. Joueur présent à une partie des boss seulement : DPS sur son temps de présence, pas sur toute la soirée.
3. Le même rapport recollé (rapport complété après coup) : mise à jour du même résumé, même lien public.
4. Discord sans salon lié, ou plusieurs guildes du site sur le même serveur Discord : la bonne guilde, ou une erreur claire.
5. Résumé retiré : la page publique répond « introuvable », la carte n'est plus reproductible.

---

### Task 1: le calcul (`packages/game-data/src/wcl.ts`)

**Files:** create `packages/game-data/src/wcl.ts`, `packages/game-data/src/wcl.test.ts`; export from `index.ts`.

**Produces:**
- `parseReportCode(input: string): string | null`
- `type WclNormalized = { title; startTime; endTime; zone: string | null; fights: { id; name; kill: boolean; startTime; endTime; players: number[] }[]; actors: { id; name; cls: string }[]; roles: Record<number, "tank" | "healer" | "dps">; damageDone: Record<number, number>; healing: Record<number, number>; damageTaken: Record<number, number>; interrupts: Record<number, number>; dispelsFriendly: Record<number, number>; dispelsEnemy: Record<number, number>; deaths: { id: number; fight: number }[] }`
- `type RaidLogSummary = { title; zone; startTime; endTime; durationMs; bosses: { name; kill: boolean; tries: number }[]; kills; wipes; deaths: number; podium: { name; cls; dps: number; damage: number }[]; prizes: { key: PrizeKey; names: { name; cls }[]; value: number }[]; players: { name; cls; role; damage; dps; healing; taken; interrupts; dispels; deaths; fights: number }[] }`
- `summarizeReport(n: WclNormalized): RaidLogSummary` (throws `Error("no-boss")` with no boss fight)

- [ ] Tests first (`wcl.test.ts`): parse (URL fr/www/forever, fragment, code seul, refus d'un autre domaine et d'un code
  de 15 caractères) ; DPS d'un joueur présent à 1 boss sur 2 = dégâts / durée de ce boss ; podium sans soigneur ni tank ;
  ex æquo départagé ; chaque prix et son absence à 0 ; Toujours debout (mort, arrivé en retard, présent partout) ; boss
  tué après 2 essais : `tries: 3` ; morts totales ; `no-boss`.
- [ ] Run `npx vitest run src/wcl.test.ts` in packages/game-data → FAIL (module absent), then implement, then PASS.
- [ ] Commit « Podium : calcul du résumé d'un rapport Warcraft Logs ».

### Task 2: Warcraft Logs côté serveur, table `raid_logs`

**Files:** `apps/api/src/config.ts` (wcl), create `apps/api/src/lib/wcl.ts`, `apps/api/src/wcl-check-cli.ts`, script
`wcl:check` ; schema `raidLogs` ; migration `0053_raid_logs.sql` + journal ; test `apps/api/test/wcl.test.ts`.

**Produces:** `createWcl(cfg, fetchImpl = fetch): { configured: boolean; fetchReport(code): Promise<WclNormalized> }`
(erreurs `WclError` avec `kind: "not-configured" | "not-found" | "private" | "no-boss" | "unavailable"`) ;
`normalizeReport(raw): WclNormalized` (exporté pour les tests).

- [ ] Tests first: jeton demandé une fois puis réutilisé ; réponse GraphQL d'exemple (fixture) → normalisée (rôles de
  `playerDetails`, dissipations séparées par `isBuff`, pages d'événements suivies par `nextPageTimestamp`) ; erreurs
  « permission » → private, rapport nul → not-found, HTTP 5xx → unavailable ; sans clé : not-configured.
- [ ] Implement; `wcl:check <code>` imprime la réponse brute et le résumé (pour Flo, sur le serveur).
- [ ] Table : `id uuid`, `group_id` (cascade), `raid_id` (set null), `code`, `slug` unique, `title`, `zone`, `started_at`,
  `ended_at`, `summary jsonb`, `posted_by` user (set null), `created_at`, `updated_at`, `refreshed_at`, `removed_at` ;
  unique (`group_id`, `code`).
- [ ] Commit.

### Task 3: résumés côté site et bot (API)

**Files:** create `apps/api/src/lib/raid-logs.ts`, `apps/api/src/routes/raid-logs.ts`, `apps/api/src/internal-logs.ts` ;
register in `app.ts` / `internal.ts` ; i18n serveur ; test `apps/api/test/raid-logs.test.ts`.

**Produces:**
- `postRaidLog(db, wcl, { group, raidId?, input, userId }): Promise<RaidLogView>` (rattachement, droits, upsert)
- `RaidLogView = { id; slug; url; reportUrl; raidId; raidName; summary: RaidLogSummary; present: string[]; loot: { name; item; quality }[]; canManage: boolean }`
- Routes : `POST /api/groups/:groupId/raid-logs` `{ link, raidId? }` ; `GET /api/raids/:raidId/raid-log` ;
  `POST /api/raid-logs/:id/refresh` ; `DELETE /api/raid-logs/:id` ; `GET /api/public/raid-logs/:slug` ;
  interne `POST /internal/discord/logs` `{ guildId, channelId, discordUserId, link }`.
- Guilde depuis Discord : salon lié → sa guilde ; sinon la seule guilde liée à ce serveur ; plusieurs : erreur
  « Tape /logs dans un salon lié à ta guilde ».

- [ ] Tests first (WCL simulé) : officier poste → résumé + rattachement au raid à 3 h, pas à 5 h ; créateur du raid
  peut, simple membre non ; recoller → même slug, mis à jour ; refresh < 1 min refusé ; retirer → public 404 + journal ;
  page publique sans connexion ; erreurs WCL traduites ; interne : compte non lié, salon non lié, deux guildes.
- [ ] Implement, run, commit.

### Task 4: `/logs` sur Discord

**Files:** `apps/bot/src/commands.ts`, create `apps/bot/src/logs.ts`, `apps/bot/src/logs-core.ts`, i18n du bot,
`apps/bot/src/api.ts` (`postLogs`), `main.ts` ; test `apps/bot/test/logs-core.test.ts`.

- [ ] Tests first : `renderLogsCard(view, lang)` → embed (titre, podium 🥇🥈🥉 avec DPS, une ligne par prix, ligne
  boss/essais/durée/morts) et deux boutons lien ; anglais ; résumé sans prix.
- [ ] `/logs lien:` : réponse publique avec la carte ; erreur : éphémère. Commit.

### Task 5: le site

**Files:** `apps/web/src/api.ts`, create `apps/web/src/pages/RaidLogPage.tsx` (route publique `/resume/:slug`),
encadré dans le Bilan du raid, `en.json`, e2e `e2e/raid-logs.spec.ts`.

- [ ] Page publique : en-tête, podium, prix, boss, morts, présents et butin, lien Warcraft Logs ; FR/EN.
- [ ] Bilan : résumé (lien, Actualiser, Retirer) ou champ « Lien du rapport ».
- [ ] e2e : un résumé posé en base (fixture) s'affiche sans connexion ; retiré → introuvable. Commit.

### Task 6: Nouveauté, Confidentialité, docs, vérification complète

- [ ] News n°87 (+ en.json), LegalPages FR/EN, `docs/operations.md` (créer la clé, `.env`, `wcl:check`).
- [ ] game-data, API, bot, typecheck, Lua (inchangé), i18n-check, e2e. Commit.

### Task 7: livraison

- [ ] Migration renumérotée si besoin ; push `claude/podium-logs` ; registre ; message à Flo (clé WCL, `wcl:check`).
