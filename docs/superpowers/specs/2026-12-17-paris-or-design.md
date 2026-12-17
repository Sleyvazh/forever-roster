# Paris en or de la Taverne — conception (17/12/2026)

Maquettes validées par Flo le 17/12 : `maquette-paris-or-membre.png` (Taverne › Paris, vue d'un membre),
`maquette-paris-or-caisse.png` (page Caisse du caissier), `maquette-paris-or-discord.png` (salon des paris).

## Pourquoi

Korhion voulait des paris de guilde en vraie monnaie du jeu, « argent virtuel tiré des PO données à la banque ». Le
premier lot (16/12) a fait les paris en jetons de la Taverne ; le second (17/12) les a mis sur Discord. Flo : « On peut
taffer sur les golds, mais attention ». Ses trois points d'attention : **les règles de Blizzard**, **les faux dépôts /
la triche**, **la caisse qui perd de l'or**.

## Décidé par Flo (17/12)

| Sujet | Choix |
|---|---|
| Qui tient l'or | **Un joueur caissier** tient la caisse et reçoit les dépôts, assisté par le site, avec sa page de gestion qui fait les calculs (pas la banque de guilde) |
| Calcul | **Pot commun** : les gagnants se partagent toutes les mises, la caisse ne perd jamais rien |
| Caissier | **Un seul par guilde, nommé par un officier** |
| Conception et maquettes | Validées telles quelles (« Oui, fais la maquette », puis « Oui, écris la conception et le plan ») |

## Règles de Blizzard (recherche du 17/12)

- Le support de Blizzard : casinos, death rolls et autres jeux d'argent « ne sont pas pris en charge » ; aucune perte
  n'est remboursée. Pas d'interdiction écrite.
- WoW Forever : GDKP interdit en Amérique du Nord et en Europe ; Blizzard surveille les flux d'or suspects (faux positifs
  possibles au début). Vente d'or contre de l'argent réel : sanctions lourdes.
- Conséquences retenues : **aucun lien avec de l'argent réel** (rien ne s'achète hors du jeu), **plafonds réglables** par
  le caissier (mise par pari, solde par joueur), et un rappel écrit (« Blizzard ne prend pas en charge les jeux d'argent :
  une perte n'est jamais remboursée par le support ») sur la page Caisse et dans la fenêtre « Déposer ».
- Risque assumé par Flo : tout l'or passe par un seul perso, ce qui ressemble le plus à un « tenancier de casino » et se
  voit le plus dans les flux d'or. Les plafonds le limitent.

## Objectifs

1. Un caissier par guilde, nommé par un officier, qui note les dépôts et paie les retraits en jeu ; le site tient les
   comptes.
2. Un solde en or par joueur, à part des jetons, qui ne repart pas à zéro avec les saisons.
3. Des paris en or au pot commun, sur le site et dans le salon des paris de Discord, à côté des paris en jetons.
4. Personne d'autre que le caissier ne peut créer de l'or sur le site (faux dépôts impossibles par un joueur).

## Non-objectifs

- L'addon : il ne fait rien dans ce lot. Plus tard, il pourrait noter tout seul les échanges avec le caissier.
- Déplacer de l'or : ni l'addon ni le site ne touchent à l'or ; tout passe par des échanges ou des courriers en jeu.
- La banque de guilde : elle n'entre pas dans les paris.
- Revendre une mise en or (pas de cash out au pot commun).
- Plusieurs caissiers, plafonds plus fins, retraits depuis Discord, message privé au caissier.

## Anti-objectifs (échec même si ça marche)

- **Un joueur qui crédite de l'or** sans le caissier, ou qui récupère deux fois la même somme.
- **Une caisse dont les comptes ne tombent pas juste** : « Tu dois avoir sur toi » doit toujours égaler la somme des
  soldes des joueurs (disponible + engagé + retraits demandés pas encore payés) plus les arrondis gardés.
- **Mélanger or et jetons** : un pari en or ne change jamais un solde de jetons, et l'inverse.
- **De l'argent réel** : aucun prix en euros, aucun achat hors du jeu.
- **Un solde négatif**, même avec deux clics en même temps.

## Approches

- **Retenue — le caissier tient la caisse, le site fait les comptes.** Un journal de mouvements d'or (dépôt, retrait
  demandé, retrait payé, retrait annulé, dépôt annulé) ; les mises en or sont des lignes du journal des paris ; tout solde
  se recalcule, rien n'est stocké en dur (comme les jetons).
- Écartées par Flo : A (la banque de guilde tient la caisse), B (carnet de dettes entre joueurs), C (l'or achète des
  jetons, sans retour en or).

## Ce que voient les joueurs

### Taverne › Paris (site)

- Le texte d'en-tête dit les deux monnaies : « Mise tes jetons, ou ton or déposé chez le caissier. En jetons, le prix bouge
  et tu peux revendre. En or, c'est un pot commun : les gagnants se partagent toutes les mises. »
- Liste : une étiquette **Or** ou **Jetons** sur chaque pari ; un pari en or montre « Pot 340 po · 9 parieurs ».
- Pari en or : étiquette « Pari en or · pot commun » ; les deux côtés montrent la cote (« Si OUI gagne ×1,62 », « 210 po
  misés sur OUI · 62 % du pot ») ; barre du pot ; « Pot : 340 po · 9 parieurs · Les gagnants se partagent tout le pot, au
  prorata de leur mise ».
- Mise : OUI | NON, montant en **po entières**, « Miser » ;
  estimation « Si OUI gagne : environ 38 po 82 pa pour ta mise de 25 po (cote ×1,55 après elle). La cote bouge avec les
  mises suivantes : le gain exact est fixé quand le pari est tranché. » ; ligne « Tu as 70 po disponibles · au plus 100 po
  par pari (il te reste 50 po sur celui-ci) · pas de revente en or ».
- « Ta mise : 50 po sur OUI · si OUI gagne maintenant : ≈ 80 po 95 pa » (plusieurs mises d'un joueur s'additionnent,
  des deux côtés si besoin).
- « Dernières mises » à la place de « Derniers mouvements ».
- Carte **Ton or** (à la place de « Tes jetons » sur un pari en or) : disponible, engagé dans N paris, caissier ;
  « Déposer… » (explique : donne tes PO au caissier en jeu, il les note ; rappel Blizzard) et « Retirer… » (montant ≤
  disponible ; la demande bloque la somme jusqu'au paiement ; une demande en cours peut être annulée par le joueur).
- Pas de caissier nommé : les paris en or ne peuvent pas s'ouvrir (« Un officier doit d'abord nommer le caissier ») et la
  carte Ton or le dit.
- Création d'un pari (bookmaker) ou proposition (membre) : choix **Jetons | Or** ; en or, la cote de départ n'existe pas
  (pot commun). La monnaie d'une proposition se garde quand un bookmaker l'ouvre. Il faut un caissier pour ouvrir ou
  proposer un pari en or, et pour y miser.

### Page Caisse (caissier, et officiers en lecture)

Adresse `/groups/:id/membres/taverne/paris/caisse` ; bouton « 🪙 Caisse » dans l'en-tête de Paris pour le caissier (avec
le nombre de retraits à payer) et les officiers.

- Quatre chiffres : **Tu dois avoir sur toi** (dépôts − retraits payés ; égale la somme des soldes + arrondis
  gardés, montrés en petit sous le chiffre), **Disponible chez les joueurs**, **Engagé dans les paris**, **À payer** (retraits demandés).
- **Retraits à payer** : joueur, montant, quand ; « Payé » (une fois l'or envoyé).
- **Noter un dépôt** : joueur (membres de la guilde, comptes sans connexion compris), po (et pa), « Noter le dépôt » ;
  refusé au-delà du solde maximal du joueur.
- **Journal de la caisse** : dépôts, retraits, paris tranchés ou annulés ; « Annuler » sur un dépôt (seulement si le
  disponible du joueur le permet).
- **Soldes des joueurs** : disponible, engagé, déposé en tout.
- **Plafonds** : mise maximale par joueur et par pari (100 po par défaut), solde maximal par joueur (500 po par défaut) ;
  de 1 à 10 000 po.
- Le rappel Blizzard.
- Le caissier peut noter un dépôt à son propre nom (son or entre dans la caisse comme celui des autres).
- Un officier voit la page sans rien pouvoir y faire (lecture, sans les boutons), et nomme ou remplace le caissier (menu « … » d'un membre,
  « Nommer caissier », comme « Nommer bookmaker »). Changer de caissier : la page dit au nouveau combien l'ancien doit lui
  remettre (« Tu dois avoir sur toi ») ; c'est noté au journal de la guilde. Un compte sans connexion ne peut pas être
  caissier.

### Discord (salon des paris)

- Mêmes comptes que sur le site (Discord lié, comptes sans connexion compris : leur dépôt est noté par le caissier).
- Même message que les paris en jetons, carte dessinée pour le pot commun (cotes ×1,62 / ×2,62, mises de chaque côté,
  barre du pot, « Pot 340 po · 9 parieurs », « Les gagnants se partagent tout le pot ») ; bandeau « 🪙 Taverne · pari en
  or de <guilde> » ; boutons « OUI · ×1,62 », « NON · ×2,62 », « 🪙 Ma mise », « Sur le site » ; pied « Bookmaker X ·
  caissier Y · pot commun, pas de revente ».
- Ticket : « Miser sur OUI · tu as 70 po disponibles » ; montants 10, 25, 50, 100 po limités au disponible et à ce qui
  reste du plafond (le plus haut s'écrit « 50 (max) » quand le plafond coupe), « Autre… » ; récapitulatif (mise, cote
  après ta mise, si OUI gagne environ, gain exact fixé quand le pari est tranché) ; « Valider la mise » / « Changer ».
- « Mise prise ! 25 po sur OUI. Il te reste 45 po disponibles. Ta mise sur ce pari : 75 po. »
- Pas d'or : « Tu n'as pas d'or disponible. Donne tes PO à <caissier> en jeu (échange ou courrier) : il les note sur le
  site, puis reviens ici. »
- « 🪙 Ma mise » : ta mise, cote actuelle, si gagne maintenant ; « Pas de revente pour un pari en or · ton or : N po
  disponibles · retraits sur le site ».
- Tranché : « N gagnants se partagent 340 po · 9 parieurs », « 🏆 Meilleur gain : Francis +37 po 14 pa ».
- Double clic sur « Valider la mise » : un seul ordre (même garde que les jetons).

## Calcul (pot commun)

Tout dans `packages/game-data/src/pool.ts`, fonctions pures, en **pièces de cuivre** (entiers) :
- `poolOdds(stakes)` : cote de chaque côté = pot total / mises de ce côté (côté vide : pas de cote, « — »).
- `poolPayouts(stakes, outcome)` : chaque gagnant reçoit `floor(mise × pot / mises gagnantes)` ; le reste (quelques pièces
  de cuivre) reste dans la caisse comme **arrondi gardé**. Personne sur le côté gagnant : tout le monde récupère sa mise.
- `poolEstimate(stakes, side, amount)` : gain si ce côté gagne, cote après la mise.
- Affichage `po pa pc` comme la banque de guilde (`formatMoney` déjà dans le site).

## Règles

- Mise : po entières, ≥ 1 po ; ≤ disponible ; somme des mises du joueur sur ce pari ≤ plafond ; mêmes interdits que les
  jetons (bookmaker qui a ouvert le pari, joueurs exclus, pari fermé, Taverne coupée). Le caissier peut miser.
- Un pari en or se gère comme un pari en jetons (fermer, trancher, annuler ; qui a misé ne le gère pas).
- Une **nouvelle saison** annule les paris pas tranchés, en or aussi : les mises reviennent dans le disponible. Le solde en
  or, lui, ne dépend pas des saisons.
- **Taverne coupée** : plus de mises ni de paris en or, mais la caisse continue (dépôts, retraits, paiements), pour que
  chacun récupère son or.
- **Pas de caissier** : pas de pari en or ; la caisse d'un ancien caissier reste lisible par les officiers.
- Retrait : montant en po entières, ≥ 1 po, ≤ disponible ; une demande à la fois par joueur ; le joueur peut l'annuler tant qu'elle n'est pas
  payée ; le caissier la marque payée. Un nouveau caissier paie les demandes laissées par l'ancien.
- Annuler un dépôt (caissier) : seulement si le disponible du joueur couvre la somme.
- Un joueur qui quitte la guilde : son solde reste dans les comptes de la caisse (« ancien membre ») et le caissier peut
  encore noter son retrait payé.
- Suppression de la guilde : la caisse disparaît avec elle ; la fenêtre de suppression le rappelle quand des soldes en or
  existent.
- Tout mouvement est noté au journal de la caisse ; nommer ou retirer le caissier et changer les plafonds vont aussi au
  journal de la guilde.
- Deux actions en même temps sur le même joueur (mise et retrait, double clic) passent l'une après l'autre (verrou par
  joueur, comme les jetons) : jamais de solde négatif.

## Données (migration 0063)

- `groups` : `gold_cashier_user_id` (null), `gold_max_stake` (cuivre, défaut 1 000 000 = 100 po), `gold_max_balance`
  (défaut 5 000 000 = 500 po).
- `tavern_bets` : `currency` (`tokens` | `gold`, défaut `tokens`).
- `tavern_bet_trades` : une mise en or est une ligne avec `shares` = `cost` = la mise en cuivre (jamais de revente) ;
  `balances()` (jetons) ne lit que les paris en jetons.
- `tavern_gold_moves` : id, groupe, joueur, `kind` (`deposit` | `withdrawal`), montant (cuivre), `status` (`done` |
  `requested` | `paid` | `cancelled`), par (caissier ou joueur), quand, payé quand / par, annulé quand / par.
- Le disponible d'un joueur = dépôts faits − retraits (demandés ou payés) − mises des paris en or ouverts ou tranchés +
  gains des paris tranchés + mises des paris en or sans gagnant (remboursées).

## Vie privée

Page Confidentialité (FR et EN) : solde en or, dépôts, retraits et mises en or gardés tant que la guilde existe, visibles
du joueur, du caissier et des officiers.

## Ce qui est laissé au constructeur

Noms internes, découpage des fichiers, textes anglais, disposition exacte sur téléphone (la page Caisse passe en une
colonne).

## Mes décisions (à vérifier par Flo en lisant)

- Mises en po entières ; le pot et les gains s'affichent en po pa pc.
- Plafonds par défaut 100 po par pari et 500 po de solde, réglables de 1 à 10 000 po.
- Les officiers voient la page Caisse en lecture.
- Une nouvelle saison annule aussi les paris en or (mises remboursées) ; le solde en or ne bouge pas.
- La caisse continue quand la Taverne est coupée.
- Ni addon, ni Nouveauté ; textes en anglais ; migration 0063.
