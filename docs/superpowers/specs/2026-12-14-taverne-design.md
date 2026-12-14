# Taverne, lot 1 : death roll et jetons — conception

Brainstorm avec Flo du 14/12/2026. Maquettes validées en cours de route (dossier « Claude outputs » de Flo) :
`maquette-taverne-duel.mp4` (animation, variante B « Aiguille » retenue), `maquette-taverne-jeu.png`,
`maquette-taverne-site.png` (versions mises à jour du 14/12 : aiguille partout, point 3 épuré, pas de plafond).
Idées de départ : projet, `claude/idees-addons.md`.

## Pourquoi

Flo veut un mini-jeu lié à Forever Roster pour animer la guilde dans les temps morts (attente du raid, ville), et
donner au site un côté plus amusant, sans rien toucher au butin. Il a retenu deux jeux qui partagent une même réserve
de jetons : les **death rolls animés** (ce lot) et les **pronostics de la soirée** (lot 2, conçu plus tard, mêmes
jetons, même page du site). Demande explicite : « soit sûr que la synchro entre joueurs des jetons / scores soit
nickel ».

## Objectifs

1. Un death roll animé entre deux joueurs, lancé depuis le jeu, avec trois enjeux : **jetons**, **or** ou **pour rien**.
2. Jouable contre **n'importe qui** : un adversaire sans l'addon tape simplement `/roll`, l'addon suit ses jets.
3. Des **jetons** propres à chaque guilde, tenus par le site, justes en jeu comme sur le site, sans perte ni double
   compte, même pour un joueur sans l'appli Companion.
4. Une page **Taverne** sur le site : solde, classement de la saison, chiffres de la saison, derniers duels.

## Non-objectifs

- Les pronostics (lot 2).
- Faire passer l'or par le site : l'or reste en jeu, dans le carnet de chacun.
- Payer à la place du joueur, ou accepter un échange pour lui.
- Un addon séparé : Flo a choisi un **onglet de Forever Roster** (approche B, ci-dessous).
- Les autres idées de `claude/idees-addons.md`.

## Anti-objectifs (échec même si ça marche)

- **Écrire dans le chat au nom du joueur.** Le jet est le vrai `/roll` du jeu, déclenché par le clic du joueur ;
  « Prévenir » ne fait qu'ouvrir la zone de saisie du chat avec le texte prêt, c'est le joueur qui appuie sur Entrée.
  Forever interdit aux addons d'écrire sur un canal ; tout le reste passe par des messages d'addon cachés.
- **Bouger des jetons sans l'accord du perdant**, en compter un deux fois, ou en perdre un en route.
- **Tainter l'interface de Blizzard** (« ForeverRoster has been blocked », 1.5.3) : pas d'écriture dans les tables
  `UnitPopup*`, `StaticPopupDialogs`, `UISpecialFrames` (accroches seulement) ; la garde anti-taint de `wow_sim.lua` doit rester verte.
- **Gêner en combat** : aucune fenêtre ne s'ouvre en combat ; pas de duel pendant une rencontre de boss.
- **Toucher au butin** (conseil, SR, +1, DKP) ou faire déborder le bloc signé (60 000 octets décompressés).
- **Nommer le bas du classement** sur le site (même esprit « que du positif » que le résumé de raid).

## Décisions de Flo

| Sujet | Choix |
|---|---|
| Jeux | Death roll animé (lot 1) puis pronostics (lot 2), mêmes jetons |
| Enjeu | Au choix à chaque défi : jetons, or, ou pour rien |
| Adversaires | N'importe qui. Jetons et site : seulement entre deux membres de la guilde qui ont l'addon |
| Jetons | À dépenser, **cumulés chaque semaine**, **sans plafond** (« le GOAT est le GOAT ») |
| Où | **Onglet de Forever Roster** (approche B) |
| Animation | **Variante B, Aiguille** |
| Synchro | Numéro unique par duel ; compté seulement quand le perdant confirme ; gardé jusqu'à l'accusé du site ; solde en jeu = site + duels pas encore comptés ; duel annulé sans perte si un jet n'est pas vu |
| Lancement | Clic droit « Défier au death roll » (nouveau menu, sinon ancienne méthode qui se coupe d'elle-même en cas d'erreur), plus toujours : bouton de l'onglet, `/dr`, raccourci |
| Point 3 (sans l'addon) | Plus épuré (une ligne grise, jet non valable barré) + bouton « Prévenir » |
| Relais | **Jouer = accepter** : jouer en jetons, c'est accepter que le résultat parte au site par l'appli ou un officier ; le réglage « relais » du site ne concerne que les inscriptions |

## Approches envisagées

- **A. Addon à part s'appuyant sur Forever Roster** : un addon « Taverne » qui lit le solde et confie les résultats à
  Forever Roster par une petite interface publique. Avantage : addon séparé, jouable sans Forever Roster pour l'or.
  Coût : une interface entre deux addons à tenir.
- **B. Onglet de Forever Roster (retenue par Flo)** : tout est déjà branché (données de la guilde signées, partage
  entre joueurs, relais par officier, appli Companion, files de messages). Coût : Forever Roster grossit encore.
- **C. Addon indépendant avec sa propre synchro** : écartée, revient à refaire toute la chaîne de synchro et l'appli.

## Ce que voit le joueur (en jeu)

### Lancer un défi

- **Clic droit** sur un joueur (cadre de cible, groupe, raid, nom dans le chat) : ligne « Défier au death roll », par
  `Menu.ModifyMenu` (nouveau système de menus de Blizzard ; l'addon ForeverBlacklisted le fait sur Forever). Pièges
  relevés chez lui : des champs de `contextData` peuvent être cachés (valeurs « secrètes »), et `Menu.ModifyMenu`
  peut n'exister qu'après `PLAYER_LOGIN` (réessayer). Si `Menu.ModifyMenu` n'existe pas : **repli par l'ancienne
  méthode** (choix de Flo), comme ForeverBlacklisted, sans jamais écrire dans les tables de Blizzard
  (`UnitPopupButtons`, `UnitPopupMenus`) : accroche `hooksecurefunc` sur l'ouverture du menu, puis ajout de la ligne
  au menu déjà construit. **Garde-fou** (choix de Flo : « on garde le repli A en cas d'erreur ») : si l'ajout lève
  une erreur, ou si le jeu signale une action bloquée au nom de Forever Roster (`ADDON_ACTION_BLOCKED`,
  `ADDON_ACTION_FORBIDDEN`), le repli se coupe pour de bon (mémorisé, une ligne dans le chat de l'addon, rétablissable
  dans Options › Taverne) et il reste le bouton, `/dr` et le raccourci. À vérifier par Flo :
  `/run print(Menu and Menu.ModifyMenu and "oui" or "non")`.
- **Toujours** : bouton « Défier ma cible » de l'onglet Taverne, `/dr [nom]`, et un raccourci (Bindings.xml).
- Fenêtre « Défier <nom> » : départ (1000 par défaut, 2 à 1 000 000), enjeu : jetons (montant), or (en po), pour rien.
  « Jetons » n'est proposé que si la Taverne est activée et que les deux persos sont dans la guilde avec l'addon ; le
  montant ne dépasse pas le plus petit des deux soldes.

### Défi reçu (l'adversaire a l'addon)

Petite fenêtre « <nom> te défie : départ, enjeu, ton solde », Accepter / Refuser, tombe au bout de 60 s. En combat, ou
option « Recevoir les défis » coupée, ou déjà en duel : refusé tout seul, le lanceur en est prévenu.

### Le duel

- Fenêtre de duel (maquette) : portraits (vrai portrait quand le jeu donne une unité, sinon icône de classe), nom,
  solde ; historique des jets (« départ 1000 → 523 → 87 ») ; grand chiffre ; **aiguille** sur la fourchette ; bouton
  « Lancer (1-N) » à son tour, « En attente… » sinon.
- **Lancer** fait le vrai jet du jeu `1-N` (N = dernier résultat). Le résultat vient **uniquement** du message système
  du jeu (`RANDOM_ROLL_RESULT`, motif déjà lu par `RollParser`, Raid.lua) : c'est le serveur qui tire.
- **Animation (variante B)** : l'aiguille balaie la fourchette (aller-retour qui ralentit, ≈ 1,5 s ; ≈ 2 s sous 20)
  et se pose sur le résultat ; la partie au-delà est rayée, puis la fourchette se resserre (1 à N). En dessous de 20 :
  le cadre pulse en rouge et tremble à chaque jet. Au « 1 » : tête de mort (icône de marqueur de raid) et message du
  gagnant. Sons du jeu à chaque étape (option pour les couper).
- **Jet non valable** (mauvaise fourchette, ou jet d'un autre joueur) : barré dans l'historique, ne compte pas.
- **Jet pas vu** : chaque addon annonce son jet à l'autre en message caché ; si un jet annoncé n'est pas vu dans le
  chat au bout de 10 s : « Jet pas vu : rapprochez-vous ou groupez-vous » ; au bout de 60 s, le duel est **annulé
  sans perte**. Un jet n'est jamais pris d'un message d'addon, seulement du chat.
- Fin : « <perdant> a fait 1 ! » ; « Revanche » propose le même défi.
- **Pas de duel pendant une rencontre de boss** (Forever cache le chat aux addons) : défi impossible, et un duel en
  cours est annulé sans perte si une rencontre commence.

### Adversaire sans l'addon (point 3, épuré)

Même fenêtre, une ligne grise « <nom> n'a pas l'addon : ton addon suit ses /roll ». Bouton **« Prévenir <nom> »** :
ouvre la zone de saisie du chat en chuchotement vers lui, avec « Death roll ! À toi : /roll <N> (enjeu <enjeu>) »
déjà écrit (au début : « Death roll ! /roll <départ> (enjeu …) ») ; le joueur appuie sur Entrée. Enjeu : or ou pour
rien seulement. L'addon reconnaît qu'il n'a pas l'addon quand le défi reste sans réponse d'addon (2 s).

### L'or

- L'addon ne déplace jamais l'or. **Perdu** : « Tu dois X po à <nom> », boutons **Payer** (ouvre l'échange avec lui,
  somme remplie si le jeu le permet ; le joueur clique « Accepter ») et **Plus tard** (noté au carnet).
- **Gagné** contre un joueur qui ne paie pas : noté au carnet « <nom> te doit X po ».
- Carnet (onglet) : une ligne par dette, « Payé » à la main ; marquée payée toute seule quand un échange avec ce
  joueur se termine avec au moins la somme.

### Onglet « Taverne »

Nouvel onglet de la fenêtre principale (après BiS, badge « NOUVEAU » pour la 1re version) : tes jetons (« +1 000 à
chaque reset du mercredi, sans plafond », saison), « Défier ma cible » et valeurs proposées, derniers duels, carnet de
l'or, classement de la guilde (10 premiers + ta place), duels pas encore envoyés au site (avec le bouton Synchro).
Options › Taverne : recevoir les défis, voir les duels de la guilde à côté (spectateur), sons, et « Clic droit par
l'ancienne méthode » (visible seulement quand le jeu n'a pas le nouveau menu ; coché, sauf après un arrêt du garde-fou). Taverne coupée par la
guilde : l'onglet garde or et pour rien, le carnet et les derniers duels ; pas de jetons ni de classement.

### Spectateur

Un membre de la guilde avec l'addon qui voit dans son chat les jets d'un duel annoncé (début et fin annoncés à la
guilde en message caché) voit une petite fenêtre « Death roll · à côté » avec l'aiguille. Jamais en combat.

## Les jetons

- **Un solde par joueur du site** (tous ses persos de la guilde), par guilde (groupe du site).
- **Saison** : commence quand la Taverne est activée la 1re fois, puis à chaque « Nouvelle saison » (propriétaire et
  officiers, confirmation, irréversible) : tout le monde repart à **1 000**. Les saisons passées restent consultables.
- **Versement** : +1 000 à chaque **mercredi 5 h, heure de Paris** (choix de Claude : reset hebdomadaire européen) pour
  chaque joueur membre du groupe sur le site avec au moins un perso rangé dans la guilde. Un joueur qui arrive en
  cours de saison commence à 1 000. Pas de plafond.
- **Calcul (site, autorité)** : solde = 1 000 + 1 000 × (resets passés depuis le début de saison, ou l'arrivée du
  joueur, pendant que la Taverne était activée) + gains − pertes des duels comptés. Rien n'est stocké en dur : le
  solde se recalcule toujours depuis les duels et les périodes d'activation (aucune dérive possible).
- **Coupée puis réactivée** : la saison et les soldes sont gardés ; les semaines coupées ne rapportent rien (choix de
  Claude).
- **Départ et retour d'un joueur** (choix de Claude) : le solde suit le joueur ; les mercredis ne comptent que
  pendant qu'il est membre (date d'arrivée : `group_members.joined_at`, remise à jour s'il revient) ; ses duels de la
  saison comptent toujours.
- Un solde ne peut pas passer sous 0 par un duel : la mise est bornée au plus petit des deux soldes vus en jeu. Si un
  cas limite (deux comptes du même joueur en ligne en même temps) le fait passer sous 0, le site le montre tel quel
  (pas de correction cachée).

## Synchro des jetons (exigence « nickel »)

### Le duel en jetons, pas à pas

1. **Défi** (chuchotement caché, nom complet donné par le jeu) : identifiant du duel, départ, enjeu, solde vu.
   **Identifiant unique** : prénom du lanceur + heure du serveur + compteur (base 36), assez court pour les messages.
2. **Accord** : chacun vérifie **son propre** solde en jeu (site + duels pas encore comptés) ≥ mise ; un seul duel
   en cours par perso (les jetons ne peuvent pas être misés deux fois).
3. **Jets** : seulement ceux vus dans le chat (voir plus haut). Les deux addons tiennent la même suite.
4. **Fin** : les deux addons s'échangent l'empreinte de la suite des jets. Égales : le duel est fini. Différentes :
   **contesté**, rien ne compte, les deux joueurs le voient.
5. **Confirmation du perdant** : l'addon du perdant écrit le duel comme « perdu, confirmé » dans sa sauvegarde et
   l'annonce à la guilde (message caché). **Le site ne compte un duel que sur une confirmation venue du perdant.**
   Un gagnant seul ne peut rien faire compter (pas de victoires inventées par un addon trafiqué).
   **L'autre addon ne répond pas** à la fin (parti, hors de portée, déconnecté) : au bout de 30 s, le perdant
   confirme seul d'après ce qu'il a vu dans le chat (choix de Claude : ça ne peut coûter qu'à lui, et aucun vrai
   duel n'est perdu). Le gagnant sans réponse garde son duel « en attente de confirmation ».

### Remontée au site (sans perte)

La confirmation reste dans la sauvegarde du perdant **jusqu'à l'accusé du site** (voir « Descente »). Elle remonte par :

- **l'appli Companion** du perdant : ligne du bloc FRC de son perso connecté (comme les inscriptions `S`) ;
- **un officier qui a l'appli** : comme le relais des inscriptions (`SUP`/`SUA`/`RLY`, Relay.lua), le perdant la
  confie ; l'officier vérifie que l'expéditeur est bien le perdant (nom donné par le jeu, GUID de la liste de guilde)
  et l'écrit dans son propre bloc FRC ;
- **un officier en ligne qui entend l'annonce** à la guilde à la fin du duel : même contrôle, même écriture.

Ces chemins ne dépendent **pas** du réglage « relais » du site (`users.game_relay`), qui ne concerne que les
inscriptions (choix de Flo : jouer = accepter). Au premier duel en jetons, la fenêtre de défi le dit en une ligne
(« Le résultat part au site de la guilde, par ton appli ou un officier. ») ; la page Confidentialité aussi.

Le perdant la renvoie (confie) à chaque connexion tant que l'accusé n'est pas arrivé. Le gagnant garde aussi le duel
(pour l'affichage) jusqu'à l'accusé.

### Côté site

- Table des duels, **clé unique (groupe, identifiant du duel)** : une confirmation reçue dix fois n'est comptée
  qu'une fois. Contrôles : Taverne activée dans la guilde quand le duel a fini (coupée depuis : il compte encore, il
  appartient à la saison), les deux persos rangés dans la guilde et rattachés à deux
  joueurs différents, expéditeur = perdant (son bloc, ou relais d'officier comme `V`), mise ≥ 1, suite des jets
  cohérente (chaque jet entre 1 et le précédent, finit par 1, le perdant a fait le 1), heure dans la saison en cours,
  pas dans le futur. Sinon ignorée (notée au journal comme les relais d'inscription).
- Le duel compte dans la saison où il a été joué ; un duel d'une saison close arrive trop tard : refusé.
- Une confirmation **refusée** est gardée (identifiant, raison) pour être renvoyée au jeu (voir l'accusé) : sans ça,
  un duel refusé continuerait de compter en jeu pendant 14 jours (choix de Claude).
- Une ligne refusée ne bloque jamais une confirmation qui passe tous les contrôles ensuite (revue finale du 14/12/2026 :
  un membre pourrait sinon écrire un refus sous l'identifiant du duel d'un autre) : elle devient comptée, en une seule
  requête (deux confirmations valables en même temps : une seule la compte) ; un refus ne déplace aucun jeton, rien
  n'est compté deux fois. Une ligne comptée n'est jamais réécrite. En jeu, un duel « refusé » listé compté ensuite
  passe « compté ».

### Descente vers le jeu (FRG, signé, le même pour tous)

Deux nouvelles lignes, **après les autres, hors du compte de `END`** (un ancien addon les ignore), seulement quand la
Taverne est activée :

- solde de chaque joueur : ses persos de la guilde joints par `+` (comme la ligne `N`), puis le solde ; plus le
  numéro et la date de début de saison ;
- identifiants des duels **comptés** ou **refusés** ces 14 derniers jours, les refusés marqués : c'est **l'accusé**.
  L'addon qui y trouve un de ses duels l'oublie de sa liste « pas encore comptés » ; un refusé est montré « refusé
  par le site » dans les derniers duels et ne compte plus.

Codes de ligne et de message : au constructeur, sans réutiliser `J`/`K` (encore lus par l'addon 1.7.8 comme quêtes de
guilde). Taille bornée et comptée dans la limite du bloc (60 000 octets) : TB et TC passent après tout le reste du bloc
(plan des soins compris, la gestion de guilde d'abord) et n'ont que la place qui reste ; TB perd ses derniers joueurs, TC
n'est jamais coupée ; si TB sans joueur et TC ne tiennent pas, aucune des deux (l'addon fait comme si la Taverne était
coupée plutôt que de montrer un solde faux).

### Solde affiché en jeu

- **Le mien** = solde du site (dernières données de la guilde) + mes duels finis pas encore dans l'accusé (gains +,
  pertes −) + 1 000 par mercredi 5 h passé depuis la génération de ces données.
- **Celui des autres** (classement) = solde du site + duels annoncés à la guilde **par leur perdant** (expéditeur
  vérifié par le jeu) pas encore dans l'accusé. Un joueur hors ligne au moment d'un duel le voit au prochain envoi des
  données de la guilde.
- Un duel pas encore compté au bout de 14 jours est montré « pas confirmé » et n'est plus ajouté au solde.
- Un duel fini avant le début de la saison (TB) n'est plus ajouté, ni au mien ni à celui des autres : après « Nouvelle
  saison », tout le monde repart des 1 000 du site.

### Reprise après un /reload ou une déconnexion

Le duel en cours est gardé dans la sauvegarde. Au retour, les deux addons comparent leur suite ; si elles concordent,
le duel reprend ; sinon (jet manqué pendant le chargement) il est **annulé sans perte**. Un duel fini avant le
/reload garde son état « fini, à confirmer / à envoyer ».

## Site

- **Membres › Taverne** (nouvel onglet de la page de guilde, visible quand la Taverne est activée) : saison (choix des
  saisons passées), « Tes jetons », classement (**10 premiers + ta place**, colonnes Victoires, Plus gros gain,
  Jetons ; seulement les joueurs qui ont au moins un duel en jetons compté dans la saison, sinon les membres qui ne
  jouent pas, au solde de base, rempliraient le haut du classement : choix de Claude), chiffres de la saison (plus gros duel gagné, victoire la plus rapide en jets, plus longue série, duels
  joués et jetons misés : que des gagnants nommés), 10 derniers duels en jetons. « Nouvelle saison… » pour le
  propriétaire et les officiers.
- **Administration › Addon** : « Taverne (death roll et jetons) » : **Activée** / **Coupée (par défaut)**.
- Textes français et anglais (contrôle `i18n-check`), Nouveauté sur le site.

## Contraintes

- Lua 5.1, client Forever (interface 16001), messages d'addon ≤ 255 octets, préfixe et files existants (`RA.queue`,
  `RA.SendLow`), limite 10 d'affilée puis 1/s par préfixe ; comptes d'essai et vétérans : pas de messages d'addon
  (Forever 1.60.1) → ils jouent comme « sans l'addon ».
- Noms Forever « Prénom Nom » : chuchoter au nom complet donné par le jeu (`RA.WhisperName`), jamais au prénom seul.
- Bloc signé : la même forme canonique pour tous ; aucune donnée personnelle dans les nouvelles lignes.
- Patch construit **sur la branche notes-de-strat** (pas encore sur main) : addon **1.10.0**, Nouveauté **n°97**,
  migration **0058**.
- À vérifier sur le client (le constructeur prévoit un repli) : `RandomRoll` appelable par un addon (sinon bouton
  sécurisé qui exécute `/roll`, réglé hors combat) ; `SetTradeMoney` disponible (sinon la somme est seulement
  affichée) ; portée à laquelle un `/roll` hors groupe est vu ; `Menu.ModifyMenu` et ses étiquettes de menus.

## Tests attendus

- Simulation à **deux joueurs** (wow_sim) : duel en jetons complet ; messages perdus, en double, en retard ; jet pas
  vu ; jet non valable ; contesté ; /reload en plein duel (reprise et annulation) ; défi en combat ; rencontre de
  boss en plein duel ; adversaire sans l'addon (or, pour rien, « Prévenir ») ; deux défis à la fois ; mise > solde ;
  ancienne version de l'addon qui ignore les nouvelles lignes.
- API : comptage une seule fois ; gagnant seul ignoré ; relais d'officier validé ou refusé ; calcul des soldes
  (versements, arrivée en cours de saison, périodes coupées, nouvelle saison) ; lignes FRG signées et identiques pour
  tous ; Taverne coupée → aucune ligne.
- e2e : page Taverne (classement 10 + ma place), Administration › Addon, nouvelle saison.

## Choix validés un par un par Flo (14/12)

Proposés par Claude, confirmés par Flo question par question :

- Versement le mercredi à 5 h (heure de Paris).
- Semaines où la Taverne est coupée : rien n'est versé ; saison et soldes gardés.
- L'autre addon ne répond pas à la fin : le perdant confirme seul au bout de 30 s.
- Confirmations refusées par le site renvoyées au jeu dans l'accusé.
- Classement : seulement les joueurs qui ont joué au moins un duel en jetons dans la saison (en jeu comme sur le site).
- Départ et retour d'un joueur : le solde le suit, les mercredis comptent pendant qu'il est membre.
- Clic droit sans `Menu.ModifyMenu` : **changé par Flo** : repli par l'ancienne méthode (accroches seulement), qui se
  coupe d'elle-même en cas d'erreur ou d'action bloquée ; bouton, `/dr` et raccourci toujours là.

## Laissé au constructeur

Codes exacts des lignes et des messages, noms des fonctions et fichiers (probablement `Tavern.lua` et
`TavernUI.lua`), icône de l'onglet parmi celles du jeu, sons, forme exacte de l'identifiant de duel, structure des
tables (dans le respect de la clé unique et du calcul sans stock), ordre des commits.
