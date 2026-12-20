# Journal de raid — design

Date : 19/12/2026. Statut : cadrage et maquettes v1 approuvés par Flo dans la conversation (« Oui, écris la
conception ») ; ce document attend son accord avant le plan et le code.
Maquettes : `maquette-journal-de-raid.png` (dossier Claude outputs de Flo). Notes de cadrage : `claude/journal-de-raid.md`.

## Pourquoi

Flo veut dans Forever Roster ce qui lui plaît dans l'addon Gulli Dungeon Journal, pour les soirées de raid de la
guilde : savoir quoi faire sur chaque boss, où se placer, ce que le boss peut donner, et ce qui est tombé ce soir et à
qui. Aujourd'hui l'addon a les consignes de la guilde (fiches de boss, plan des soins) et le relevé du butin, mais ni
tactique de base, ni plan de salle, ni carte, ni vue du butin par boss.

## Ce qu'on livre

Une nouvelle entrée **Journal** dans la barre latérale de Forever Roster, pour **trois raids** : Barrow Deeps (8 boss),
Hyjal Summit (13), Onyxia's Lair (1). Tout dans **un seul patch**, dans l'addon principal.

Écran (maquettes 1 à 4) : en haut le choix du raid et « N boss tués sur M ce soir » ; à gauche « Carte du raid » puis
les boss dans l'ordre du run (tués cochés en vert, le prochain marqué) ; à droite la page du boss avec trois volets.

1. **Tactique** (maquette 3). En tête, les consignes de la guilde déjà connues de l'addon pour ce boss (rappel de strat
   et « Ta tâche » de la fiche de boss), en lecture seule. Dessous, la tactique : bandeau des phases, puis un bloc par
   rôle (Tanks, Soigneurs, DPS mêlée, DPS à distance) et un bloc « Les sorts de <boss> ». Le bloc du rôle du joueur est
   ouvert, les autres repliés. Chef et assistants : « Annoncer le résumé au raid » (§ 2).
2. **Plan** (maquette 2). La salle sur fond de minicarte, des positions repérées par les marqueurs de raid (8 au plus),
   chacune avec un nom, un rôle et des joueurs. La position du joueur est encadrée sur le plan et dans la liste, avec un
   bandeau « Ta place : … ». Chef et assistants : « Déplacer un joueur », « Annoncer » (les groupes dans le chat de
   raid), « Envoyer au raid ».
3. **Butin** (maquette 1). « Tombé ce soir » : chaque objet du relevé du raid rattaché à ce boss, son receveur, sa
   méthode et son état (ceux du suivi du butin 1.11.0, « à remettre à… » compris). « Peut tomber » : la table de butin
   du boss, avec « BiS » si l'objet est dans la BiS suivie du joueur, « déjà porté » s'il le porte, et « n / N » : vu n
   fois sur N kills par les guildes du site.

**Carte du raid** (maquette 4) : les feuilles de la carte assemblées depuis les tuiles de minicarte, chaque boss à sa
place avec son numéro d'ordre (vert : tué ; bleu : le prochain) ; molette pour zoomer, glisser pour déplacer ; un clic
sur un boss ouvre sa page.

Sur le site (maquette 5), la fiche du boss de la page du raid gagne deux onglets, **Tactique** et **Plan**, pour les
officiers. Et une page d'administration du site **Cartes des raids** (admins du site), pas dessinée.

## Objectifs

1. Un joueur ouvre le Journal en raid et lit, sans chercher, quoi faire sur le prochain boss pour son rôle et où se
   placer.
2. Le chef prépare le placement sur le site avant la soirée, le retouche en jeu, et tout le raid voit la même chose.
3. Après un kill, tout le monde voit ce qui est tombé et à qui c'est allé, boss par boss.
4. Les chances de butin viennent de ce que les guildes du site ont réellement vu, pas d'une source extérieure.
5. Le Journal est lisible hors raid (préparer sa soirée, regarder le butin d'un boss).

## Non-objectifs

- Les donjons, Molten Core, Blackwing Lair, Zul'Gurub (présents dans le catalogue du site, pas dans le Journal).
- Dessin ou déplacement de pions en direct ; « tu es ici » sur la carte.
- Une page Journal pour les membres sur le site (seuls les éditeurs des officiers et des admins sont ajoutés).
- Un panneau de suivi flottant à part : le suivi du run est dans la liste des boss du Journal (choix de Claude, à
  corriger si Flo voulait le panneau de Gulli).
- Retouche de la tactique en jeu (elle se retouche sur le site ; en jeu on retouche le plan).
- Quêtes, routes, flèches TomTom, tri des donjons : le reste de Gulli.

## À éviter (échec même si « ça marche »)

- Reprendre du code, des textes ou des cartes de Gulli (GPLv3, cartes dessinées par l'auteur) ou recopier un guide :
  Forever Roster est en MIT. Les tactiques sont écrites avec nos mots, les fonds viennent des fichiers du client.
- Une tactique fausse présentée comme sûre. Chaque boss porte sa source et sa date ; ce qui n'est pas recoupé est
  marqué « à confirmer » ; un boss sans source fiable n'a pas de tactique de base plutôt qu'une tactique inventée.
- Un Journal qui alourdit le reste : rien de dessiné tant que l'onglet n'est pas ouvert, aucune fenêtre qui s'ouvre ou
  se redessine pendant un combat de boss.
- Les données du Journal qui font déborder le bloc de synchro de la guilde et cassent le reste (inscriptions, compo,
  soins, strat) : elles voyagent dans leur propre bloc (§ 7).
- Un plan retouché en jeu écrasé par une synchro plus ancienne du site, ou l'inverse (même règle que les soins : la
  version la plus récente l'emporte, document par document).
- Une action bloquée par le jeu au nom de l'addon (« ForeverRoster has been blocked ») à cause des marqueurs au sol.
- Un chiffre de chances trompeur (peu de kills, kills comptés deux fois quand plusieurs relevés du même raid existent).

## Décisions de Flo (19/12)

- Addon Forever Roster ; portée : plan de salle + placement, tactique en clair, cartes des raids, butin par boss avec
  suivi du run, et « loots drop par les boss tués, et leurs attributions ».
- Plan **préparé** (site, puis retouche en jeu), pas de tableau libre en direct.
- Fond des plans : **la minicarte du jeu** (test en jeu réussi le 19/12 à 18:28 : `SetTexture(213030 + i)` affiche les
  tuiles d'Onyxia dans un cadre d'addon).
- **Un seul patch.** Tactique : **base fournie + retouche** par guilde. Construction : **tout dans Forever Roster**.
  Chances : **vues par les guildes du site**. Périmètre : **les 3 raids**.
- Maquettes v1 : « Oui, écris la conception ».
- Marqueurs au sol depuis le plan : on essaie ; « si ça ne marche pas, il les mettra à la main ».

## Approches considérées

- **A. Tout dans Forever Roster (choisie par Flo).** Un onglet de plus ; les données de base (boss, tactiques FR/EN,
  tables de butin, tuiles des cartes) sont dans l'addon ; ce qui est propre à la guilde ou qui bouge (plans, retouches
  de tactique, place des boss, chances) passe par la synchro et le partage en raid. Le plus simple ; l'addon grossit
  pour tous.
- **B. Module « Journal » chargé à la demande** (second dossier du même zip). Recommandée par Claude pour garder
  l'addon principal léger ; écartée par Flo.
- **C. Tout par la synchro.** Écartée : les textes de 22 boss en deux langues ne tiennent pas dans le bloc (59 000
  octets).

## Le design

### 1. Données de base, une seule source

`packages/game-data` reste la source : liste et ordre des boss (`RAID_INSTANCES`), tables de butin (`raid-loot.ts`,
jetons du Tier 1 compris), et deux nouveautés : les **tactiques de base** (FR et EN, par boss : phases, points par
rôle, sorts, source, date, « à confirmer ») et les **cartes** (par raid : feuilles, tuiles de chaque feuille avec leur
numéro de fichier et leur place). Un script génère de là un fichier Lua de données livré dans l'addon ; le site lit la
même source. Un test échoue si le fichier Lua n'est plus à jour.

Format d'une tactique (choix de Claude) : 1 à 4 phases (libellé court) ; par rôle, 5 points au plus de 160 caractères ;
8 sorts au plus (nom, une ligne). C'est ce format court qui tient dans la fenêtre à 760 × 560.

### 2. Tactique : base et retouche de la guilde

- La base est rédigée par Claude pendant le chantier, pour les 22 boss, d'après des sources publiques (pages Forever de
  Wowhead, guides), recoupées quand c'est possible, chacune avec sa référence, comme `raid-loot.ts` (« rien sans
  référence »). Elle se met à jour par une nouvelle version de l'addon et du site.
- La retouche appartient à **la guilde**, par boss, et vaut pour tous ses raids (choix de Claude : on ne réécrit pas la
  tactique à chaque soirée). Elle se fait dans l'onglet Tactique de la fiche du boss, bloc par bloc (un rôle, ou les
  sorts) : une ligne par point. Un bloc retouché remplace le bloc de base ; « Voir la base », « Revenir à la base ».
  Journal du compte de l'officier.
- Affichage : un bloc non retouché suit la langue du jeu ; un bloc retouché s'affiche tel qu'il a été écrit, avec
  « retouchée par ta guilde le … ».
- Les retouches partent dans le bloc du Journal (§ 7) pour les boss des raids proches (même fenêtre que les fiches de
  boss), le raid le plus proche d'abord.
- Rôle du joueur : celui de son inscription au raid en cours ; sinon celui de sa spé ; sinon tous les blocs repliés.
- « Annoncer le résumé au raid » (choix de Claude, après relecture) : pas de champ « résumé » à écrire. L'annonce est
  la ligne des phases puis **le premier point de chaque rôle**, soit 5 lignes au plus dans le chat de raid ; la base
  est donc rédigée avec le point le plus important en premier. Les consignes de la guilde gardent leur propre annonce
  (onglet Strat, inchangé).

### 3. Plan de salle

- Un plan par boss et par raid, rangé avec la préparation du raid, comme le plan des soins : positions (marqueur de
  raid, nom de 24 caractères au plus, rôle parmi Tanks / Mêlée / Distance / Soins / Tous, point sur la salle, 10 persos
  au plus), version posée par le serveur. Onglet Plan de la fiche du boss : glisser un marqueur sur le plan, nommer,
  choisir le rôle, ajouter des persos de la compo ; « Remplir d'après la compo » (range chaque joueur dans la première
  position de son rôle) ; modèles et « Copier vers… » comme les soins.
- En jeu : troisième type de document de `RaidDocs.lua` (retouche par le chef et les assistants, envoi au raid, la
  version la plus récente l'emporte, rattrapage de qui arrive en cours de soirée, raid d'essai). La retouche en jeu
  change **les joueurs** d'une position ; les positions elles-mêmes (place, nom, rôle) se changent sur le site.
- « Annoncer » : une ligne par position dans le chat de raid. Chuchoter leur place aux joueurs sans l'addon, comme les
  soins.
- Marqueurs au sol : pour le chef et les assistants, hors combat, un clic sur un marqueur du plan pose ce marqueur au
  sol. À vérifier en jeu avec Flo au début du chantier ; si le client refuse ou si cela fait bloquer une action, la
  fonction est retirée sans toucher au reste.
- Fond : la partie de la feuille de carte cadrée pour ce boss (§ 5). Sans carte pour ce boss : un fond uni avec le
  boss au centre, les positions restent utilisables.

### 4. Butin

- **Tombé ce soir** : lu dans le relevé du raid en cours (ou du dernier raid fini depuis moins de 3 h), groupé par le
  boss déjà noté sur chaque objet. Receveur, méthode, réponse et état viennent du suivi du butin 1.11.0, dont c'est
  l'objectif n°1 (les attributions du maître du butin sont partagées à chaque relevé du raid) : rien de neuf dans les
  messages entre addons. Un objet dont l'attribution n'a pas été partagée (maître du butin sans l'addon à jour)
  s'affiche avec son receveur seul. Raid sans relevé (pas prévu sur le site) : « Pas de relevé pour ce raid ».
- **Peut tomber** : la table de butin du boss ; noms, qualité et infobulles par le jeu (identifiant d'objet), jetons du
  Tier 1 compris ; « BiS » et « déjà porté » d'après ce que l'addon sait déjà.
- **Chances** : le relevé du raid note désormais chaque boss vaincu (ligne nouvelle du bilan, ignorée d'un site plus
  ancien). Le site compte, toutes guildes confondues, les kills de chaque boss et les objets tombés dessus, à partir de
  ce patch (choix de Claude : le passé, dix jours de raids, n'est pas reconstitué). Un seul bilan par raid existe sur
  le site, donc pas de double compte. Le résultat part dans le bloc du Journal (kills par boss, compte par objet) ;
  l'addon affiche « n / N » à partir de 10 kills, la liste seule avant. Aucune guilde n'est nommée.

### 5. Cartes

- Une carte = une ou plusieurs **feuilles** par raid (étages ou zones qui se recouvrent), chaque feuille = des tuiles de
  minicarte placées. L'addon les affiche par leur numéro de fichier : rien n'est livré, le client a déjà les images.
- Les tuiles et leur place sont générées côté serveur depuis les fichiers du jeu (wago.tools, comme les icônes) et
  rangées dans `packages/game-data`. **Premier travail du chantier, à faire avant le reste des cartes** : vérifier sur
  Onyxia que l'assemblage automatique donne la bonne salle. S'il n'est pas fiable : assemblage à la main dans la page
  d'administration (tuiles posées sur une grille). Si un raid n'a pas de tuiles utilisables : pas de carte pour lui, et
  le plan a son fond uni.
- **Place des boss et cadre de chaque salle** : données du site, posées par un admin du site dans la page « Cartes des
  raids » (clic pour poser un boss, rectangle pour cadrer sa salle), une fois par raid, pour toutes les guildes. Le
  site affiche pour cela les tuiles téléchargées sur le serveur (jamais dans Git). Ces données partent dans le bloc du
  Journal. Sans elles : carte sans boss, plan sans fond de salle.
- Suivi du run (précisé après relecture, choix de Claude) : le Journal tient **son propre suivi**, par perso et par
  raid, à part du relevé du raid : il marche aussi dans un raid qui n'est pas prévu sur le site. Un boss est « tué »
  quand le joueur a vu la fin de rencontre réussie, ou quand le jeu le dit tué pour le verrou du perso (à vérifier en
  jeu) ; essais comptés de la même façon. « Prochain » = le premier non tué dans l'ordre. Le suivi tient **jusqu'à la
  remise à zéro du raid** (ce que dit le jeu ; à défaut, le reset de la semaine, mercredi 5 h) : un raid repris le
  lendemain garde ses boss cochés. L'en-tête dit « ce soir » seulement pour les kills du jour. Rien n'est envoyé aux
  autres joueurs : celui qui arrive en cours de soirée voit ce que le jeu lui dit et ce qu'il voit ensuite.

### 6. Comportement du Journal

- Hors raid : dernier raid consulté. En entrant dans un des trois raids : le Journal choisit ce raid et le prochain
  boss ; boss ciblé ou rencontre en cours : sa page. À l'entrée dans le raid, une ligne dans le chat rappelle `/fr journal` ; la fenêtre
  s'ouvre toute seule si l'option « Ouvrir le Journal en entrant dans un raid » est cochée (coupée par défaut), jamais en combat.
- Boss de Barrow Deeps et Hyjal Summit sans identifiant de rencontre connu : même repérage que les fiches de boss (le
  nom, puis les PNJ appris). Le suivi du run, le butin par boss et les chances reposent sur le nom que donne le jeu à
  la fin de la rencontre : **avant le code**, relever les noms réellement vus (boss notés dans les bilans de raid du
  serveur depuis le 09/12, puis en jeu pour le reste) et ajouter une table d'alias au catalogue pour ceux qui
  diffèrent (combats à plusieurs PNJ surtout : Ravus and Darlissa, Council of Thorns, Time-Lost Battalion, Well of
  Sorrow).
- Textes en français et en anglais selon la langue du jeu ; noms de boss et d'objets dans la langue du client.

### 7. Synchro

Relevé dans le code après relecture : le bloc de la guilde est déjà plein à craquer (plafonds actuels : BiS 24 000,
inscrits 16 000, soins 12 000, strat 10 000, Taverne 6 000, pour 59 000 octets au total, limite du partage entre
joueurs). Y glisser le Journal « dans la place qui reste » ferait sauter les plans un soir de Hyjal.

Choix de Claude : les données du Journal (plans, retouches de tactique, place des boss et cadres, chances) voyagent
dans **un second bloc signé, à part**, avec sa propre place (même plafond), par les mêmes voies que le bloc de la
guilde : collage, Roster Companion, partage entre joueurs (ses messages portent déjà la sorte de bloc ; il lui faut une
seconde instance pour le bloc du Journal). Le bloc de la guilde ne change pas. Dans le bloc du Journal, quand la place manque : plans du raid le plus proche d'abord,
puis place des boss, chances, retouches de tactique. Ce qui n'est pas parti s'affiche comme absent (« retouche pas
reçue : trop de données », carte sans boss), jamais comme une erreur.

Précisé en écrivant le plan (19/12) : le bloc du Journal est placé **avant** les blocs des guildes, dans le même texte.
Les addons actuels ignorent tout ce qui précède le premier bloc de guilde (relevé dans `Format.lua` et `Share.lua`), et
Roster Companion transporte le texte sans le lire : le collage reste **un seul geste**, et il ne devrait **pas** falloir
de nouvelle version de l'appli. Le plan le vérifie par des tests (addon actuel, ancienne version du partage, cœur de
l'appli) ; si un test dit le contraire, on s'arrête et une version de Companion (Windows et Linux ensemble) s'ajoute.

## Contraintes

- Addon Lua 5.1, client de Forever en anglais chez Flo : tout texte dans les deux langues (`Locale_en.lua`, audit des
  traductions). Valeurs du jeu illisibles (`ns.secret`) : se taire.
- Messages d'addon : file du raid existante, codes nouveaux qui ne reprennent aucun code pris (ceux de 1.11.0 compris).
- Un seul habillage, celui du site ; fenêtre redimensionnable de 640 × 480 à 1200 × 900 : le Journal doit rester
  utilisable à 640 × 480 (liste des boss repliable si besoin).
- Site : thème actuel, les trois catalogues de traduction, journal du compte pour les actions d'officier et d'admin.
- Dépend du suivi du butin 1.11.0 (`suivi-butin.patch`) : la branche part de `main` une fois ce patch fusionné.
- Si Roster Companion change : même version pour Windows et Linux, publiées ensemble, et le site déployé après la
  publication de l'appli.
- Numéros (version de l'addon, Nouveauté, migrations) à réserver dans `claude/patchs-en-attente.md` avant le code ;
  branche `claude/journal-de-raid` ; vérification complète (`full.sh`) ; relecture finale par un agent frais.
- Maquette avant tout écran non dessiné (page « Cartes des raids », réglages dans Options, version 640 × 480).

## À relever en jeu par Flo (au début du chantier)

1. Dans Barrow Deeps et dans Hyjal Summit : `/run print(GetInstanceInfo())` (nom et numéro de l'instance), pour
   retrouver leurs tuiles.
2. Le test des marqueurs au sol (commande fournie par Claude le moment venu).
3. Une capture de la minicarte dans une salle de boss de chacun des deux raids, pour vérifier l'assemblage.
4. Le nom affiché à la fin de la rencontre pour les boss pas encore vus dans les bilans, et si le jeu dit quels boss
   sont tués pour le verrou du perso (commandes fournies par Claude).
5. Sur le serveur : la liste des noms de boss notés dans les bilans depuis le 09/12 (requête fournie par Claude).

## Laissé au constructeur

- Noms et forme des lignes nouvelles (bloc du Journal, bilan), codes des messages, forme du stockage (plans, retouches,
  place des boss, comptes de kills) et migrations ; plafonds exacts en octets de chaque famille dans le bloc du
  Journal ; façon de transporter le second bloc (collage en un geste, Companion, partage).
- Méthode d'assemblage des tuiles (lecture des fichiers du jeu) et forme de la page d'administration.
- Découpage du fichier de données Lua, et façon de ne rien dessiner avant l'ouverture de l'onglet.
- Ordre des tâches. Suggestion : 1. squelette du Journal, suivi du run et butin ; 2. tactique ; 3. plan ; 4. cartes.
- Tests : simulateur Lua (`addon/tests/wow_sim.lua`) pour le Journal, le plan partagé (à plusieurs joueurs), le suivi
  du run et le butin par boss ; tests API et web pour les éditeurs, les chances et les droits ; e2e de la fiche du boss.
