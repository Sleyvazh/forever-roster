# Paris sur Discord — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** un salon Discord des paris : message à carte illustrée tenu à jour par le bot, ticket d'achat, « Mes parts ».

**Architecture:** comme les sondages : file côté API (`discord_changed_at` / `discord_synced_at`), relève et clics côté bot
(`apps/bot/src/bets.ts`, rendu pur dans `bets-core.ts`), règles et jetons dans `lib/tavern-bets.ts` ; carte PNG dessinée
par l'API (`lib/bet-card.ts`, SVG + sharp, texte en tracés via opentype.js et les polices du site).

**Tech Stack:** TypeScript, Fastify, Drizzle, discord.js 14.27 (Components V2), sharp, opentype.js, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-17-paris-discord-design.md`

## Global Constraints

- Migration **0062** (la 0061 est réservée au correctif Taverne 1.10.2) ; ni Nouveauté, ni addon.
- Montants du ticket : **50, 100, 250, 500** (≤ solde ; sous 50 : « Tout (N) ») ; « Autre… » de 1 au solde.
- Au plus un envoi Discord toutes les **5 s** par pari ; file de **20** au plus.
- Sans salon des paris lié : rien n'est posté. Propositions jamais postées.
- Le bot ne calcule ni prix ni solde : il affiche ce que l'API renvoie.
- Textes : français correct, anglais pour chaque texte (bot : catalogue du bot ; site : `en.json`) ; `npm test -w apps/web` vérifie les trois catalogues.

## Review Focus

- Achat validé alors que le prix a bougé depuis le ticket : la réponse donne les parts vraiment reçues (Task 3).
- Discord sans compte, compte pas membre, compte sans connexion : messages distincts ; le sans connexion peut parier (Task 3).
- Fin des achats passée sans autre changement : le message passe à « Achats fermés » (file, Task 2).
- Salon changé ou délié : messages des paris en cours effacés puis reposés ; terminés laissés (Task 2).
- Rafale d'achats : une seule édition par pari toutes les 5 s, la dernière état compris (Task 4).

---

### Task 1: Carte PNG
**Files:** Create `apps/api/src/lib/bet-card.ts`, `apps/api/test/bet-card.test.ts` ; Modify `apps/api/package.json` (`opentype.js`, `@fontsource/marcellus-sc`, `@fontsource/geist`).
**Produces:** `renderBetCard(v: BetCardInput, lang: "fr" | "en"): Promise<Buffer>` ; `BetCardInput = { status: BetStatus; outcome: BetSide | null; price: number; pot: number; bettors: number; history: number[] }`.
- [ ] Test : PNG 1120 × 420 ; un pixel de la barre à gauche vert, à droite rouge (62 %) ; « tranché OUI » et « annulé » rendent sans erreur ; deux langues.
- [ ] RED, implémenter (texte → tracés `font.getPath(...).toPathData()`), GREEN, commit.

### Task 2: Base, file, salon des paris (API et site)
**Files:** schema, `drizzle/0062_paris_discord.sql`, `lib/tavern-bets.ts` (`touch` à chaque changement), `lib/tavern.ts` (nouvelle saison), `lib/bets-discord.ts` (file, vues, `moveBets`, `retireBetMessages`), `internal-bets.ts` (outbox, published, card.png), `internal.ts` (code `bets`, linked-channels, channel-name), `routes/groups.ts` (`bets-link`, délier, `betsLinked`, `betsChannelName`), test `apps/api/test/paris-discord.test.ts`.
**Produces:** `BetDiscordView = { id, group: { id, name, lang }, channelId, messageId, changedAt, question, status, outcome, price, pot, bettors, closesAt, raid: { name, at } | null, createdBy: string | null, excluded: string[], winners: { count, paid } | null, best: { name, gain } | null, url, cardVersion }`.
- [ ] Tests : file (ouvert posté, proposition non, fin passée réapparaît, synced efface), lien du salon par code (refus salon pris), moveBets (messages en cours mis en file d'effacement), card.png 200.
- [ ] RED, implémenter, GREEN, commit.

### Task 3: Parier depuis Discord (API interne)
**Files:** `internal-bets.ts`, test `paris-discord.test.ts`.
**Produces:** `POST /internal/discord/bets/:id/quote { discordUserId, side, amount? }` → `{ balance, presets: { amount, shares, payout }[], quote?: { amount, shares, payout, priceBefore, priceAfter } }` ; `POST …/buy { discordUserId, side, amount, expectShares? }` → `{ shares, cost, balance, moved: boolean }` ; `POST …/mine { discordUserId }` → `{ balance, status, outcome, yes, no, paid, value, payoutYes, payoutNo, canSell }` ; `POST …/sell { discordUserId, side, shares }` → `{ received, balance }`.
- [ ] Tests : sans compte → 403 message de liaison ; pas membre → 403 ; compte sans connexion achète ; prix bougé → `moved: true` ; revente ; mêmes refus que le site.
- [ ] RED, implémenter, GREEN, commit.

### Task 4: Bot
**Files:** `apps/bot/src/api.ts`, `bets-core.ts`, `bets.ts`, `main.ts`, `i18n/en.json`, test `apps/bot/test/bets-core.test.ts`.
- [ ] Tests : `encodeBetId`/`decodeBetId` aller-retour < 100 caractères ; `renderBet` (Components V2 : drapeau, conteneur, couleurs par statut, boutons, horodatages `<t:…:R>`) ; `ticketPanel` (montants filtrés, « Tout (N) ») ; `minePanel`.
- [ ] RED, implémenter (relève, limite 5 s, boutons, fenêtres, carte en pièce jointe), GREEN, commit.

### Task 5: Site
**Files:** `AdminSections.tsx` (`BetsChannel`), `GuildPages.tsx`, `api.ts`, `en.json`, pages légales, e2e `paris.spec.ts` (code du salon affiché).
- [ ] Implémenter, typecheck, `npm test -w apps/web`, e2e paris, commit.

### Task 6: Vérification et livraison
- [ ] Suites complètes (game-data, API, bot, web, e2e), relecture complète par un agent neuf, correctifs, push `claude/paris-discord`, registre et parcours.
