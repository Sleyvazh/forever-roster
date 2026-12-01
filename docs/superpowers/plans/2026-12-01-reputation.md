# Réputation envers la guilde — plan

> For agentic workers: REQUIRED SUB-SKILL: superpowers:executing-plans (inline). Steps use `- [ ]`.

**Goal:** réputation par joueur et par guilde Forever (Neutre → Exalté), calculée sur les quêtes, commandes, raids et
sorties déjà en base, avec titres, corrections d'officier, paliers annoncés dans l'historique et sur l'Accueil.

**Architecture:** barème et paliers purs dans `@forever/game-data` (`reputation.ts`) ; collecte des gains et paliers
atteints dans l'API (`lib/reputation.ts`) avec deux tables et deux colonnes ; routes `routes/reputation.ts` ;
historique de guilde enrichi ; web : fiche du joueur, Membres, Accueil, Administration.

**Spec:** `docs/superpowers/specs/2026-12-01-reputation-design.md`

## Global Constraints

- Gains : quête faite 250 (preneur, `paid`/`received`), commande faite 250 (artisan), quête payée 100 (donneur, par
  preneur payé), raid 150 (présent ou en retard au bilan, une fois par raid), sortie 50 (passée, avec une place, au plus
  2 par jour de Paris), correction ± (−5 000 à +5 000, motif 3 à 200 caractères).
- Paliers : neutral 0, friendly 1 500, honored 4 500, revered 10 500, exalted 21 000. Le palier affiché est le plus haut
  jamais atteint (`reputation_milestones`), même si une correction fait baisser le total.
- Titres par défaut : friendly « Ami de la guilde », honored « Pilier de la guilde », revered « l'Inébranlable », exalted
  « Légende de {guilde} » ; renommés par les officiers (1 à 40 caractères) ; choix du joueur : null (le plus haut),
  `none`, ou un palier atteint.
- Forever seulement (guilde `game = forever`) ; Roster : routes 404, rien d'affiché.
- Nouveauté n°88, migration 0055.

## Review Focus

1. Un joueur avec deux persos présents au même raid : 150, pas 300.
2. Quête annulée après paiement, commande rouverte : le gain suit l'état actuel (calcul à la lecture).
3. Première mise en ligne : paliers posés en silence (pas sur l'Accueil), datés du passage du seuil.
4. Correction négative sous le seuil du palier : le palier reste, la barre recule.
5. Un membre parti de la guilde : plus affiché ; ses paliers restent dans l'historique.

### Task 1: barème (`packages/game-data/src/reputation.ts`)
Produces: `REP_GAINS`, `REP_TIERS` (`{ key, min }[]`), `type RepTier`, `tierOf(total)`, `progressOf(total, reached?)`
(`{ tier, floor, next: number | null, inTier, span }`), `DEFAULT_REP_TITLES`, `repTitle(tier, custom, guildName)`,
`capOutings(gains, perDay = 2)`, `crossings(gains, reached)` (date où chaque palier non atteint est franchi).
- [ ] Tests first (`reputation.test.ts`), then code, commit.

### Task 2: données et calcul (API)
Files: schema (`reputationMilestones`, `reputationAdjustments`, `groups.repTitles`, `groupMembers.repTitle`),
migration 0055, `lib/reputation.ts` (`collectGains`, `reputationOf`, `syncMilestones`), tâche dans `server.ts`.
- [ ] Tests first (`test/reputation.test.ts`) : chaque source, deux persos au même raid, plafond des sorties, sortie
  pas encore passée, quête annulée, correction ; `syncMilestones` silencieux la première fois puis annoncé.
- [ ] Code, commit.

### Task 3: routes
`GET /groups/:id/reputation` (tous : userId, total, tier, title), `GET /groups/:id/reputation/:userId` (détail),
`PUT /groups/:id/reputation/title` (le sien), `POST /groups/:id/reputation/:userId/adjust` (officiers, journal),
`PUT /groups/:id/reputation/titles` (officiers, journal), `GET /groups/:id/reputation/recent` (paliers des 7 jours) ;
historique : `kind=rep` et paliers mêlés à « all ».
- [ ] Tests first, code, i18n serveur, commit.

### Task 4: le site
Fiche du joueur (section Réputation, choix du titre, correction), Membres › Par joueur (titre), Accueil (carte),
Administration › Réputation (titres), Historique (lignes de palier), `en.json` ; e2e.
- [ ] Code, e2e, commit.

### Task 5: Nouveauté n°88, Confidentialité, vérification complète, livraison.
