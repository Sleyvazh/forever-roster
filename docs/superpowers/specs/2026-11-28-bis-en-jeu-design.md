# La BiS et les quêtes de guilde dans l'addon (chantier 1) — conception

Brainstorm avec Flo du 28/11/2026 (nuit et matin). Maquette validée en cours de route :
https://claude.ai/artifact/FioaBgFvyPLYYXSfSXvnn6 (tableaux 1 à 4). Notes complètes et chantiers suivants (podium
Warcraft Logs, réputation) : projet, `claude/progression-guilde-idees.md`.

## Pourquoi

Flo veut « étoffer » les quêtes de guilde avec de la progression (réputation, hauts faits, podium de raid). Avant
cela, il a choisi de commencer par l'addon : que la BiS calculée sur le site (module BiS, lots 1 à 3) et les quêtes de
guilde se voient **en jeu**, au moment où elles servent, sans ouvrir le site. C'est aussi ce qui permettra plus tard
de détecter en direct « BiS complète » (futur haut fait).

## Objectifs

1. Voir sa BiS dans l'addon, regroupée par lieu, avec ce qu'on porte à la place.
2. Être prévenu au bon moment : en entrant dans un donjon, dans la fiche du boss, au butin, à l'équipement, chez un
   vendeur.
3. Voir les quêtes de guilde en jeu (lecture seule) et être prévenu quand on ramasse un objet qu'une quête demande.
4. Fêter la BiS complète auprès de la guilde, sans rien écrire au nom du joueur.

## Non-objectifs

- Agir sur une quête depuis le jeu (prendre, rendre) : reste sur le site et Discord (choix de Flo : « voir seulement »).
- Compter les objets des sacs pour une quête (lot 2 des quêtes, écarté pour l'instant).
- La réputation, les hauts faits et le podium : chantiers 2 et 3.
- L'off-spec : seule la spé principale compte.
- Roster (Retail) : ne change pas.

## Anti-objectifs (ce qui ferait échouer le chantier même s'il marche)

- Gêner en combat : aucune fenêtre ne s'ouvre au ciblage d'un boss ni pendant un combat (Flo : « j'ai peur que la
  fiche de boss soit gênante »).
- Écrire au nom du joueur dans un canal ou le chat de guilde (Forever interdit d'ailleurs aux addons d'écrire sur un
  canal).
- Faire déborder le bloc signé et casser le partage entre joueurs.
- Toucher une variable de Blizzard (« has been blocked », 1.5.3) : les tests de l'addon échouent si c'est le cas.

## Contraintes

- Le bloc signé (FRG) est **le même pour toute la guilde** ; il est relayé de joueur en joueur et vérifié par la
  signature du site. Les lignes nouvelles se placent **hors du compte de END**, pour qu'un addon plus ancien les
  ignore (comme S, O, C, F… dans `docs/addon-format.md`).
- Plafond : 60 000 octets décompressés à la lecture (lot B de la synchro). L'empreinte anti-doublon (1.7.5) doit
  rester stable si rien ne change.
- En instance, Forever cache aux addons l'identité du PNJ ciblé et le chat pendant un combat de boss (1.5.8) : chaque
  valeur venue du jeu est vérifiée avant d'être lue.
- Textes en français et en anglais (contrôle automatique des traductions de l'addon et du site).

## Approches envisagées

**A. Toutes les BiS de la guilde dans le bloc signé (retenue par Flo).** Le bloc porte la liste BiS de chaque perso
(emplacement → objet, porté ou non) et une table des provenances pour les seuls objets qui apparaissent dans une
liste. Chacun lit la sienne ; les BiS des autres servent au bandeau d'entrée. Toujours à jour depuis le site (une
provenance corrigée par un admin arrive à la synchro suivante). Bloc plus gros : de l'ordre de 15 à 25 Ko de plus
pour la guilde de Flo, sous le plafond.

B. Provenances livrées avec l'addon, façon Questie : bloc léger, mais chaque correction demande une nouvelle version.
Écartée.

C. Une liste personnelle à part (« Copier pour le jeu » ou fichier de Roster Companion propre au joueur) : seuls ceux
qui font le geste voient leur BiS, à rebours du copier-coller facultatif. Écartée.

## Ce que Flo a décidé

### Données (site → bloc FRG)

- **BiS suivie = l'Objectif BiS de la fiche** du perso (spé principale ; la fiche n'a qu'un objectif par
  emplacement). Un perso sans objectif n'envoie rien.
- Pour chaque perso joué dans la guilde : ses emplacements avec objectif (objet visé, objet porté, « BiS obtenu »).
- Pour chaque objet visé : sa provenance (`BisSource` : type, lieu, boss ou PNJ, métier, coût), base du site
  d'abord (corrections d'admin), table de départ ensuite.
- **Débordement** (très grosse guilde) : les mains d'abord, puis les alts tant que la place le permet. Les lignes B
  actuelles (« qui veut quoi ») restent pour tous, comme aujourd'hui.
- Quêtes de guilde : les quêtes ouvertes (disponibles ou en cours) avec titre, type, donneur, récompense lisible,
  échéance, places, objectif (objet du jeu et quantité, ou texte), et les preneurs avec leur état. Les mêmes pour tous
  les membres : elles se signent et se partagent.

### Onglet « BiS » (maquette, tableau 1)

- Nouvelle entrée dans la barre latérale, avec « 12/16 ».
- S'ouvre **par lieu** : les objets qui manquent, regroupés par donjon ou raid ; puis les quêtes, l'artisanat, les
  vendeurs, le reste. Filtres « Il me manque » et « Tout ».
- Chaque objet : nom à la couleur de sa qualité, emplacement, provenance, ce qui est porté à la place et le gain
  quand le site le connaît. Clic : fiche de l'objet ; Maj+clic : lien dans le chat.
- L'équipement du joueur est lu en direct dans le jeu : un objet équipé depuis la dernière synchro est coché tout de
  suite.

### Les moments (maquette, tableaux 2 et 4)

- **En entrant dans un donjon** : un bandeau « Ici pour ta BiS (2) » avec les objets et leur boss, et une ligne
  « Aussi pour Gorrak (1) et Kaelys (2) » pour les membres du groupe dont le bloc connaît la BiS. Il reste **jusqu'au
  premier combat**, puis se ferme ; rien si le donjon n'a rien pour personne du groupe ; se coupe dans Options.
- **Fiche du boss** : pas de fenêtre au ciblage. Une seule ligne « Pour ta BiS : … » ajoutée en bas de la fiche du
  boss existante, quand elle s'affiche déjà (bandeau « Ta tâche » ou `/fr boss`) ; rien si le boss n'a rien pour toi.
- **Au butin** : « BiS ! » sur l'objet dans la fenêtre de butin, et une ligne « [objet] est dans ta BiS : 13 / 16 »
  dans le chat. **À l'équipement** : la même ligne. Pas de son.
- **BiS complète** : un petit encart « BiS complète ! » chez le joueur, et une annonce **façon Curator** : envoyée par
  le canal caché des addons à la guilde, chaque guildé qui a Forever Roster voit chez lui « [Forever Roster] Thalwen
  a complété sa BiS (Feral Félin, 16 / 16) ! ». Une fois par perso et par spé ; se coupe dans Options (à l'envoi comme
  à la réception).
- **Feuille de personnage** du jeu (touche C) : un liseré doré sur les emplacements déjà BiS, « BiS 12 / 16 » ; au
  survol, « BiS ✓ » ou l'objectif dans l'infobulle.
- **Vendeur** : cadre doré sur les objets de ta BiS dans la fenêtre du vendeur, et une ligne dans le chat à
  l'ouverture ; rien chez un vendeur qui n'a rien pour toi.

### Quêtes de guilde (maquette, tableaux 3 et 4)

- Onglet Accueil : « Mes quêtes » (marqueur ?, état, récompense) et « Quêtes disponibles » (marqueur !, donneur,
  type, conditions, places). Lecture seule ; renvoi vers Guilde › Quêtes sur le site ou « Prendre » sur Discord.
- **Objet de quête** : dans l'infobulle d'un objet demandé par une quête de guilde, « Quête de guilde : Brisa en
  cherche 20 · Récompense : 5 po · avant samedi » ; au ramassage, une ligne dans le chat, une fois par quête et par
  session. Pour **toutes les quêtes encore ouvertes** et celles que l'on a prises.

## Choix faits par Claude (à contester à la relecture)

- Les BiS des autres membres servent seulement au bandeau d'entrée (« aussi pour… ») et aux infobulles actuelles ; pas
  d'onglet pour consulter la BiS d'un autre en jeu.
- Une provenance sans lieu (artisanat, quête sans zone) se range sous « Artisanat », « Quêtes » ou « Autres » dans la
  vue par lieu.
- Le bandeau d'entrée ne sort pas en raid (le raid a déjà sa fiche du boss et sa préparation) : donjons seulement.
- Le gain affiché (« +14 PA ») est calculé par le site (moteur BiS) et envoyé tout prêt dans le bloc, en texte court ;
  sans comparaison possible, rien n'est affiché.
- « Mes quêtes » : le bloc nomme chaque preneur par les persos de son joueur joués dans la guilde ; l'addon reconnaît
  le joueur à l'un de ses persos.
- BiS complète : comptée sur les emplacements qui ont un objectif ; si l'objectif change après l'annonce, pas de
  seconde annonce pour ce perso et cette spé.
- Version : la prochaine version de Forever Roster après celles en attente ; une Nouveauté sur le site ; page
  Confidentialité à jour (les listes BiS des membres passent désormais dans le bloc partagé entre membres de la guilde,
  comme elles se voient déjà sur le site).

## Laissé au développeur

- Les lettres et le format exact des nouvelles lignes FRG (dans `docs/addon-format.md`), et leur ordre par rapport à M
  et Z.
- La correspondance entre le lieu d'une provenance (« Stratholme », « Blackrock Spire ») et l'instance que le jeu
  donne à l'entrée (identifiant de carte plutôt que nom traduit), dans `packages/game-data`.
- Comment détecter l'objet du butin (fenêtre de butin, messages du chat quand ils sont lisibles, sacs) et l'équipement
  (événements du jeu), dans le respect des valeurs cachées.
- Comment poser le liseré et le cadre sur les fenêtres de Blizzard sans toucher leurs variables (calques enfants, pas
  de modification de leurs fonctions).
- Le message de l'annonce « BiS complète » sur le canal des addons (préfixe existant ou nouveau, format), et ce que
  l'addon garde dans sa sauvegarde pour ne l'envoyer qu'une fois.
- Les tests : jeu simulé (`addon/tests`), export de l'API, et un test de taille avec une grosse guilde fictive qui
  vérifie la règle « les mains d'abord ».

## À vérifier en jeu après la livraison

- Le nom ou l'identifiant d'instance que Forever donne à l'entrée d'un donjon (bandeau).
- Que la fiche du boss s'affiche toujours avec la ligne BiS, y compris par `/fr boss`.
- La fenêtre de butin, celle du vendeur et la feuille de personnage avec les marques dorées.
- L'annonce « BiS complète » chez un autre guildé qui a l'addon.
