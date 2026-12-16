# Paris de la Taverne — conception (premier lot, 16/12/2026)

## Pourquoi

Korhion (Discord, 16/12) veut des paris de guilde : un bookmaker crée des paris oui / non (« le tank meurt-il sur
Onyxia ? »), les joueurs achètent des parts OUI ou NON dont le prix bouge, voient l'évolution, peuvent revendre
(cash out), avec une heure limite. Flo : « commence à y faire la place sur le site, sans que le système soit
totalement peaufiné ». C'est un premier essai : la mécanique de prix attend encore l'accord de Korhion.

## Décidé par Flo (16/12)

- **Place** : dans la Taverne, « notre endroit de regroupement des mini-jeux » → la Taverne a deux vues,
  **Death roll | Paris** (maquette B, `maquette-paris.html`).
- **Monnaie** : les jetons de la Taverne d'abord ; l'or (PO déposés à la banque) plus tard, place prévue.
- **Prix** : « prix qui bouge » (teneur de marché automatique, LMSR) pour le premier essai ; doit pouvoir être remplacé
  (pot commun) si Korhion le préfère.
- **Bookmaker** : les officiers, ou un membre désigné.
- **Construction** : approche 1, les paris entrent dans le calcul du solde de la Taverne.
- **Premier lot** : site et API seulement ; ni bot Discord, ni addon, ni or.

## Approches de construction

1. **Retenue — les paris dans le calcul du solde.** Chaque achat ou revente est une ligne (`tavern_bet_trades`) ; le
   solde de la saison = calcul actuel (1 000 + mercredis ± duels) − ce qui a été payé + ce qui a été reçu, plus les
   parts gagnantes des paris tranchés. Rien n'est stocké en dur, comme le reste de la Taverne ; les dépôts d'or seront un
   autre type de ligne. Le calcul des prix vit à part dans `packages/game-data` (fonctions pures, testées seules).
2. Écartée — un porte-monnaie de paris stocké : deux soldes, ou un solde de Taverne qui ne se recalcule plus.

## Mécanique (LMSR, remplaçable)

- Une part gagnante vaut **1 jeton**. Coût du marché `C(y, n) = b · ln(e^(y/b) + e^(n/b))` ; prix de OUI
  `e^(y/b) / (e^(y/b) + e^(n/b))`. `y`, `n` = parts OUI / NON vendues, plus un décalage qui place la cote de départ.
- **b = 100** pour tous les paris (pas de réglage dans ce lot) : la Taverne peut perdre au plus ≈ 69 jetons par pari
  (`b · ln 2` à 50 %), créés comme les versements du mercredi.
- **Parts entières, jetons entiers** : un achat coûte `ceil(C(après) − C(avant))`, une revente rapporte
  `floor(C(avant) − C(après))` ; les arrondis restent à la maison.
- « Acheter pour N jetons » = le plus grand nombre de parts dont le coût arrondi ≤ N (au moins 1 part).
- Cote de départ réglable de 5 à 95 % (50 % par défaut) : décalage `b · ln(p / (1 − p))` sur OUI.
- Tout est dans `packages/game-data/src/bets.ts` : coût, prix, achat pour un budget, valeur d'une revente, cote de départ.

## Règles

- **Statuts** : `proposed` (proposé par un membre) → `open` → fermé (calculé : `closes_at` passé) → `resolved`
  (OUI ou NON) ; `cancelled` à tout moment avant d'être tranché.
- **Créer** : bookmaker → ouvert tout de suite ; autre membre → proposition (5 en attente au plus par joueur) que le
  bookmaker **valide** (il peut changer la fin, la cote, les exclus) ou **refuse** (effacée) ; l'auteur peut la retirer.
- **Champs** : question (3–140 caractères, réponse oui ou non), fin des achats (obligatoire, dans les 30 jours), cote de
  départ, raid lié (facultatif), joueurs exclus (facultatif). 20 paris ouverts au plus par guilde.
- **Parier** : membre de la guilde, Taverne allumée, pari ouvert et avant la fin ; ni le créateur du pari, ni un exclu ;
  pas plus que son solde. **Revendre** : ses propres parts, tant que le pari est ouvert.
- **Fermer maintenant** (bookmaker, au pull) : la fin devient maintenant.
- **Trancher** (bookmaker) : après la fin ; OUI ou NON ; chaque part gagnante rapporte 1 jeton.
- **Annuler** (bookmaker) : avant d'être tranché ; chacun récupère ce qu'il a payé moins ce qu'il a reçu en revendant
  (l'effet du pari sur les soldes devient nul).
- **Nouvelle saison** : les paris pas encore tranchés de la saison qui se termine sont annulés (remboursés).
- **Bookmaker** = officier ou propriétaire, ou membre avec la case « Bookmaker » (comme « Banquier »), posée par un
  officier dans Administration.
- Un seul achat ou revente à la fois par joueur dans une guilde (verrou de transaction), pour que le contrôle du solde
  tienne.

## Base (migration 0059_paris)

- `group_members.bookmaker boolean not null default false`.
- `tavern_bets` : id, group_id, season_id, question, status (`proposed|open|resolved|cancelled`), outcome
  (`yes|no|null`), start_pct, closes_at, raid_id (null si effacé), excluded (uuid[]), created_by, proposed_by,
  resolved_by, resolved_at, created_at.
- `tavern_bet_trades` : id, bet_id, group_id, user_id, side (`yes|no`), shares (+ achat, − revente), cost (jetons payés,
  négatif pour une revente), at.
- `balances()` ajoute pour chaque joueur, dans la saison : −Σ cost des paris non annulés + parts gagnantes nettes des
  paris tranchés.

## API (`/api/groups/:id/tavern/bets`)

- `GET` : la vue Paris (paris par statut, prix, pot, nombre de parieurs, mes parts, droits) ; `GET /:betId` : détail
  (courbe du prix, derniers mouvements).
- `POST` (créer ou proposer), `POST /:betId/approve`, `DELETE /:betId` (refuser ou retirer une proposition),
  `POST /:betId/trade` (`{ action: "buy", side, amount }` ou `{ action: "sell", side, shares }`), `POST /:betId/close`,
  `POST /:betId/resolve` (`{ outcome }`), `POST /:betId/cancel`.
- `PUT /api/groups/:id/members/:userId/bookmaker`.
- Journal de la guilde : pari ouvert, tranché, annulé ; bookmaker nommé / retiré.

## Interface

- Guilde › Taverne : sous le titre, choix **Death roll | Paris** (adresse `/membres/taverne/paris`).
- Vue Paris = maquette A : liste filtrée (Ouverts · À trancher · Terminés · Propositions) à gauche, pari choisi à droite
  (cotes OUI / NON, courbe, pot, achat avec estimation, « Tes parts » et revente, derniers mouvements, tes jetons),
  bouton « ⚙️ Gérer » du bookmaker (Fermer maintenant, Trancher OUI / NON, Annuler et rembourser).
- Fenêtre « + Pari » (bookmaker) / « Proposer un pari » (membres).
- Bandeau « Version de départ : le fonctionnement des paris n'est pas encore définitif. »
- Administration › membres : case « Bookmaker » à côté de « Banquier » (Taverne allumée).
- Textes en français et en anglais.

## Pas dans ce lot

Bot Discord, addon, or et banque, réglage de b, paris à plusieurs choix, Nouveauté (à la version définitive).

## Laissé à l'exécutant

Découpage des fichiers, formes exactes des réponses JSON, détails visuels dans l'esprit de la maquette.
