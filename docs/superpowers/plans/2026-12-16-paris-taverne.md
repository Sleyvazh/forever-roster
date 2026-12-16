# Paris de la Taverne — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une vue « Paris » dans la Taverne : paris oui / non en jetons, prix LMSR qui bouge, achat, revente, bookmaker.

**Architecture:** Calcul des prix pur dans `packages/game-data/src/bets.ts`. Deux tables (`tavern_bets`, `tavern_bet_trades`) et
`group_members.bookmaker` ; `balances()` de `lib/tavern.ts` intègre les mouvements. Routes Fastify dans
`routes/tavern-bets.ts`, logique dans `lib/tavern-bets.ts`. Côté site, `components/TavernBets.tsx` sous un choix
Death roll | Paris dans `Tavern.tsx`.

**Tech Stack:** TypeScript, Fastify, Drizzle (Postgres), React + TanStack Query, vitest.

**Spec:** `docs/superpowers/specs/2026-12-16-paris-taverne-design.md`

## Global Constraints

- Une part gagnante vaut 1 jeton ; b = 100 ; parts et jetons entiers ; achat `ceil`, revente `floor`.
- Cote de départ 5–95 % (50 par défaut) ; question 3–140 caractères ; fin dans les 30 jours ; 20 paris ouverts au plus par guilde ; 5 propositions en attente au plus par joueur.
- Bookmaker = `owner` / `officer`, ou `group_members.bookmaker`.
- Le créateur du pari et les exclus ne parient pas ; pas plus que son solde.
- Nouvelle saison : paris non tranchés de la saison finie → `cancelled`.
- Tout texte du site en `t()` avec sa traduction dans `apps/web/src/i18n/en.json` (`npm test -w apps/web` le vérifie) ; français correct.
- Bandeau : « Version de départ : le fonctionnement des paris n'est pas encore définitif. »
- Ni bot, ni addon, ni or, ni Nouveauté.

## Review Focus

- Deux achats simultanés du même joueur sur deux paris : le second ne doit pas passer sous 0 → verrou `pg_advisory_xact_lock` par (guilde, joueur) ; test en parallèle (Task 2).
- Achat après la fin, même si le statut est encore `open` → refusé 409 (Task 2).
- Revendre plus de parts qu'on n'en a, ou des parts de l'autre côté → 409 (Task 2).
- Budget trop petit pour une part → 409 avec message, pas d'achat de 0 part (Task 1 + Task 2).
- Membre parti de la guilde : ses mouvements restent dans le pot mais il n'a plus de solde ; le pari doit toujours s'afficher (Task 2).

---

### Task 1: Calcul des prix (game-data)

**Files:**
- Create: `packages/game-data/src/bets.ts`, `packages/game-data/src/bets.test.ts`
- Modify: `packages/game-data/src/index.ts` (`export * from "./bets"`)

**Interfaces — Produces:**
- `BET_B = 100`, `BET_LIMITS = { questionMin: 3, questionMax: 140, startMin: 5, startMax: 95, maxDays: 30, maxOpen: 20, maxProposals: 5 }`
- `type BetSide = "yes" | "no"`; `interface BetBook { yes: number; no: number; startPct: number }` (parts nettes vendues)
- `betPrice(book: BetBook): number` — prix de OUI (0–1)
- `betCost(book: BetBook, side: BetSide, shares: number): number` — exact (non arrondi), shares > 0 achat, < 0 revente
- `betBuy(book: BetBook, side: BetSide, budget: number): { shares: number; cost: number } | null` — plus grand entier avec `ceil(cost) ≤ budget`, `null` si 0
- `betSell(book: BetBook, side: BetSide, shares: number): number` — jetons reçus, `floor`

- [ ] **Step 1: Tests**
  - `betPrice({yes:0,no:0,startPct:50})` = 0.5 ; `startPct: 80` → 0.8 (à 1e-9).
  - Exemple de Korhion avec b = 100/ln 4 n'est pas testable (b fixe) : tester avec `BET_B` que `betBuy(book0,"yes",66)` puis prix > 0.5, et que Σ coûts OUI+NON pour 100 parts chacun − 100 ≥ 0 quand le marché revient à 50 %.
  - `betBuy(book0,"yes",0)` → null ; `betBuy` renvoie `cost === Math.ceil(betCost(...))` et `cost ≤ budget` et une part de plus dépasserait le budget.
  - `betSell` après `betBuy` du même nombre de parts rend ≤ le coût payé (arrondis maison).
  - Perte max de la maison à 50 % ≤ `BET_B * Math.LN2` + 1.
- [ ] **Step 2:** `npm test -w packages/game-data -- bets` → FAIL.
- [ ] **Step 3:** Implémenter. Décalage OUI = `BET_B * ln(p/(1-p))`. `C(y,n)` en forme stable (`max + ln(Σ exp(x−max))`). `betBuy` : recherche par dichotomie sur l'entier.
- [ ] **Step 4:** Tests → PASS ; `npm run typecheck -w packages/game-data` si présent.
- [ ] **Step 5:** Commit « Paris : calcul des prix (LMSR) ».

### Task 2: Base, soldes et logique (API, sans routes)

**Files:**
- Modify: `apps/api/src/db/schema.ts` (tables `tavernBets`, `tavernBetTrades`, colonne `groupMembers.bookmaker`)
- Create: `apps/api/drizzle/0059_paris.sql` + snapshot/journal via `npm run db:generate -w apps/api` (renommer en `0059_paris`, en-tête de commentaire comme 0058)
- Modify: `apps/api/src/lib/tavern.ts` (`balances()` ; `newSeason()` annule les paris non tranchés)
- Create: `apps/api/src/lib/tavern-bets.ts`, `apps/api/test/paris.test.ts`

**Interfaces — Consumes:** Task 1. **Produces** (`lib/tavern-bets.ts`) :
- `isBookmaker(db, groupId, userId): Promise<boolean>`
- `createBet(db, groupId, userId, input: { question: string; closesAt: Date; startPct?: number; raidId?: string | null; excluded?: string[] }, now): Promise<{ id: string; status: "open" | "proposed" }>`
- `approveBet(db, groupId, userId, betId, patch: Partial<{ closesAt: Date; startPct: number; excluded: string[] }>, now)`, `deleteProposal(db, groupId, userId, betId)`
- `tradeBet(db, groupId, userId, betId, t: { action: "buy"; side: BetSide; amount: number } | { action: "sell"; side: BetSide; shares: number }, now): Promise<{ shares: number; cost: number }>`
- `closeBet`, `resolveBet(…, outcome: BetSide)`, `cancelBet` — `(db, groupId, userId, betId, now)`
- `betsPage(db, groupId, userId, now): Promise<BetsPage>`, `betDetail(db, groupId, userId, betId, now): Promise<BetDetail>`
- Erreurs : `HttpError` existant (404 pari absent / autre guilde, 403 pas bookmaker, 409 règle, 400 saisie).
- `BetsPage = { enabled; canManage; balance; bets: BetRow[] }`, `BetRow = { id; question; status: "proposed"|"open"|"closed"|"resolved"|"cancelled"; outcome; price; pot; bettors; closesAt; raid: {id; name; at}|null; createdBy: Who; proposedBy: Who|null; mine: { yes: number; no: number; paid: number; value: number }; canTrade: boolean; why?: "creator"|"excluded"|"closed" }`
- `BetDetail = BetRow & { excluded: Who[]; history: { at: string; price: number }[]; recent: { who: Who; side; shares; cost; at }[] }` (`Who = { userId; name; cls }`, représentant comme `representatives()` de tavern.ts — l'exporter).

- [ ] **Step 1: Tests** (`paris.test.ts`, même fabrique `guild()` que `taverne.test.ts`, Taverne allumée, `now` imposé) :
  - `balances après achat et revente` : solde = 1 000 − coût + revente.
  - `tranché OUI` : parieur OUI +parts ; NON perd sa mise. `annulé` : soldes comme avant.
  - `bookmaker` : membre simple → `proposed` ; officier → `open` ; membre avec `bookmaker=true` → `open`.
  - `refus` : créateur parie → 409 ; exclu → 409 ; achat après `closesAt` → 409 ; `amount` > solde → 409 ; revente > parts → 409 ; budget 0 → 409.
  - `parallèle` : deux `tradeBet` simultanés (Promise.all) de 700 jetons chacun avec 1 000 de solde → un seul passe.
  - `nouvelle saison` : pari ouvert → `cancelled`, soldes de la nouvelle saison à 1 000.
  - `membre parti` : il quitte la guilde, `betsPage` répond toujours et le pot inclut sa mise.
- [ ] **Step 2:** `npm test -w apps/api -- paris` → FAIL.
- [ ] **Step 3:** Schéma + migration ; `balances()` : charger les mouvements des paris de la saison non annulés, `balance -= Σcost`, et pour les tranchés `+= parts nettes du côté gagnant`. Le statut « closed » est calculé (`open && closesAt ≤ now`). `tradeBet` en transaction : `pg_advisory_xact_lock(hashtext(groupId||userId))`, `SELECT … FOR UPDATE` du pari, solde via `balances(tx, …)`. Audit : `bet_open`, `bet_resolve`, `bet_cancel` (via `audit()` dans les routes, Task 3).
- [ ] **Step 4:** `npm test -w apps/api -- paris taverne` → PASS (la Taverne existante aussi).
- [ ] **Step 5:** Commit « Paris : base, soldes et règles ».

### Task 3: Routes et rôle Bookmaker

**Files:**
- Create: `apps/api/src/routes/tavern-bets.ts` ; Modify: `apps/api/src/app.ts` (préfixe `/api/groups`)
- Modify: `apps/api/src/routes/groups.ts` (`PUT /:id/members/:userId/bookmaker` calqué sur banker ; `bookmaker` dans la liste des membres ; `group.canBet: boolean` = Taverne allumée et je suis bookmaker, dans le détail)
- Modify: `apps/api/src/lib/events.ts` (`{ t: "tavern"; g: string }`)
- Test: `apps/api/test/paris.test.ts` (bloc « routes »)

**Interfaces — Produces (HTTP):** `GET /:id/tavern/bets` → `BetsPage` ; `GET /:id/tavern/bets/:betId` → `BetDetail` ; `POST /:id/tavern/bets` ; `POST …/:betId/approve|trade|close|resolve|cancel` ; `DELETE …/:betId`. Toute écriture → `bus.group({ t: "tavern", g })` et renvoie `BetDetail`. Taverne coupée → 409. Audit `bookmaker_set` / `bookmaker_unset`.

- [ ] **Step 1: Tests** via `Client` : un membre ne peut pas trancher (403) ; non-membre 404 ; parcours créer → acheter → fermer → trancher → `GET /:id/tavern` montre le solde mis à jour ; `PUT …/bookmaker` par un officier puis création → `open`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter (zod : `closesAt` ISO, `amount` entier 1–1 000 000, `shares` entier ≥ 1). **Step 4:** PASS + `npm run typecheck -w apps/api`.
- [ ] **Step 5:** Commit « Paris : routes et rôle Bookmaker ».

### Task 4: Interface

**Files:**
- Create: `apps/web/src/components/TavernBets.tsx`
- Modify: `apps/web/src/components/Tavern.tsx` (choix Death roll | Paris ; prop `mode: "duels" | "paris"`), `apps/web/src/pages/GuildPages.tsx` (sub `taverne-paris` → Taverne en mode paris), `apps/web/src/App.tsx` (route `/groups/:groupId/membres/taverne/paris` → `<GroupRoute tab="membres" sub="taverne-paris" />`), `apps/web/src/live.ts` (`tavern` → `inv(["tavern", g]); inv(["bets", g])`), `apps/web/src/api.ts` (types, `canBet`, `Member.bookmaker`), `apps/web/src/components/GroupMembers.tsx` (« Nommer bookmaker » / « Retirer bookmaker », tag « Bookmaker », quand `bookmakers` est passé — seulement si la Taverne est allumée), `apps/web/src/components/AdminSections.tsx` (libellés du journal `bet_open`, `bet_resolve`, `bet_cancel`, `bookmaker_set`, `bookmaker_unset`), `apps/web/src/styles.css` (classes `pm-` reprises de `maquette-paris.html`), `apps/web/src/i18n/en.json`, `apps/web/src/pages/LegalPages.tsx` + `LegalPagesEn.tsx` (paris : ce qui est gardé, effacé avec la guilde).

- Vue Paris = maquette A : filtres Ouverts · À trancher · Terminés · Propositions (avec compteurs) ; pari choisi par `?pari=<id>` ; cotes, courbe SVG depuis `history`, pot, achat OUI/NON avec estimation calculée côté client par `betBuy`, « Tes parts » + « Revendre… » (fenêtre : côté, nombre, montant reçu via `betSell`), derniers mouvements, tes jetons ; « ⚙️ Gérer » (Fermer maintenant, Trancher OUI, Trancher NON, Annuler et rembourser, confirmations) ; fenêtre « + Pari » / « Proposer un pari » (question, raid lié parmi les raids à venir, fin `datetime-local`, cote, exclus parmi les membres) ; propositions : Valider / Refuser (bookmaker), Retirer (auteur).
- [ ] **Step 1:** Implémenter. **Step 2:** `npm run typecheck -w apps/web` et `npm test -w apps/web` (i18n) → OK.
- [ ] **Step 3:** Capture à 1280 px et 390 px (thème sombre et clair) contre une API locale avec une guilde de démonstration ; comparer à la maquette.
- [ ] **Step 4:** Commit « Paris : vue Paris dans la Taverne ».

### Task 5: Vérification et livraison

- [ ] Tous les tests : `npm test -w packages/game-data`, `npm test -w apps/api`, `npm test -w apps/web` ; typecheck des trois.
- [ ] Relecture de toute la branche par un relecteur neuf.
- [ ] Push `claude/paris` ; mettre à jour `claude/parcours-des-patchs.html` (projet) ; dire à Flo les commandes de déploiement (serveur, bash) et la migration 0059.
