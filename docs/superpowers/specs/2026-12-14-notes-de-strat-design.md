# Notes de strat — conception

**Statut** : conception rédigée le 14/12/2026 d'après les choix de Flo (fenêtre de questions du 14/12). Maquettes
validées par Flo le 14/12 : `maquette-strat-site.png` (fiche de boss sur le site) et `maquette-strat-jeu.png` (cadre
« Strat », sous-onglet « Strat », Options), envoyées dans la conversation (à ranger dans
`C:\Users\audre\Pictures\WoWicons\Claude outputs`). Approche choisie par Flo : **briques communes** avec le plan des soins.

## Pourquoi

Flo (14/12) : « C'est juste pratique de voir ses attributions kick / rappel de strat basique en direct. »
Il l'avait annoncé en concevant le plan des soins (11/12) : « On profitera de ce système, s'il fonctionne, pour faire un
outil de notes préchargées pour les strats. » Le but n'est pas une encyclopédie de strats : chacun voit **pendant le
combat** ce qu'il doit faire sur ce boss (sa place dans la rotation des kicks, sa tâche) et deux ou trois rappels de strat
simples.

## Ce qui existe

- **Fiches de boss** (lot G ; `packages/game-data/src/prep.ts`, `BossSheet` / `BossRow`, colonne `raids.prep` en jsonb) :
  une fiche par boss (nom, `encounterId`, `npcIds`) avec au plus 12 lignes (`PREP_LIMITS.rows`), chacune avec un intitulé
  (40 caractères), jusqu'à 10 persos (`characterIds`) et une consigne (120 caractères). Éditeur : onglet « Préparation »
  de la page du raid (`apps/web/src/components/RaidPrep.tsx`, `BossSheet...`), routes `GET/PUT
  /groups/:id/raids/:raidId/prep` (`apps/api/src/routes/prep.ts`, schéma zod `prepInput`) ; lecture par les membres,
  écriture par les officiers. Reprise toute seule du dernier raid du même nom (`inheritPrep`, `apps/api/src/lib/prep.ts`).
- **Site → jeu** : lignes `F` (fiche) et `T` (tâche) du bloc FRG (`groupAddonExport`, `packages/game-data/src/addon.ts` ;
  seules les fiches qui ont des lignes partent), lues par `Format.lua` (`cur.bosses[raid][idx]`). Le bloc est signé et se
  partage entre joueurs du raid et de la guilde (`Share.lua`). Tailles : `MAX_SHARED_BYTES` 59 000, le plan des soins
  prend au plus `MAX_HEAL_BYTES` 12 000 de ce qui reste.
- **En jeu, aujourd'hui** (`Raid.lua`, `RaidUI.lua`) : en ciblant le boss avant le pull, une fenêtre « Ta tâche »
  (`RA.ShowSheet`, `RA.MyTasks`), « Voir la fiche », et « Annoncer en /raid » pour le chef et ses assistants
  (`RA.AnnounceSheet`). Elle **se ferme au pull** (`ENCOUNTER_START`, `PLAYER_REGEN_DISABLED` → `RA.HideSheet`). Fermée à
  la main : plus proposée pendant 5 min. `/fr boss` montre la fiche entière. L'onglet « En raid » liste mes tâches.
  Boss reconnu par `RA.BossFor` (PNJ, PNJ appris au premier combat, nom) et `RA.BossForEncounter`.
- **Plan des soins** (addon 1.8.0 et 1.8.1) : `Heals.lua` (plans, plan affiché, retouches, messages `HR` / `HB` / `HQ`,
  rattrapage, annonce et chuchotements), `HealsUI.lua` (cadre, Options, sous-onglet « Soins » en grille),
  `NoteFrame.lua` (cadre de note générique à l'apparence réglable : son en-tête dit déjà qu'il servira aux « futures notes
  de strat »). Retouches : la retouche la plus récente l'emporte, plan par plan, repérée par le boss ; acceptées seulement
  d'un chef ou d'un assistant ; gardées 12 h après l'heure du raid ; messages en file pendant une rencontre.

## Objectifs

1. **Site** : la fiche de boss gagne une case « Dans l'ordre (rotation) » par ligne (les persos sont numérotés 1, 2, 3 ;
   ‹ › changent l'ordre) et un bloc **« Rappel de strat »** de 3 lignes de 100 caractères au plus, vu par tout le raid.
   Une fiche peut n'avoir que le rappel.
2. **En jeu, un cadre « Strat »**, masqué par défaut, activé dans les Options, apparence réglable comme le cadre « Soins »
   (réglages à part). Contenu « Ma tâche et le rappel » (par défaut) ou « Fiche entière ». Il **reste affiché pendant le
   combat** (option « Le garder affiché », cochée par défaut). Il suit la rencontre en cours, sinon le boss ciblé (gardé
   ensuite), sinon la fiche que le chef montre à tout le raid.
3. **Retouche en jeu** par le chef et ses assistants, dans un sous-onglet « Strat » de la fenêtre : persos (ajout,
   retrait, remplacement d'un absent), ordre de la rotation, intitulés, consignes et rappel ; « Envoyer au raid » ; « Montrer
   cette fiche à tout le raid ». Ajouter une ligne.
4. **Joueurs sans l'addon** : « Annoncer au raid » (la fiche dans le chat du raid) et « Leur chuchoter leur tâche ».
5. **Briques communes** : ce qui sert aux soins et à la strat (envoi au raid en morceaux, versions, règle du plus récent,
   droits du chef, rattrapage des retardataires, choix du chef, document affiché selon rencontre / cible / choix du chef,
   garde 12 h) sort de `Heals.lua` dans un module commun ; les soins s'en servent sans changer de comportement ni de
   format de message.

## Non-objectifs (pour l'instant)

- Renvoyer au site une retouche faite en jeu (choix de Flo : **les retouches valent pour la soirée**, comme les soins,
  puis s'effacent 12 h après l'heure du raid ; la fiche du site ne change pas).
- Rappels minutés depuis le pull, alertes sonores, suivi des sorts (qui a vraiment kické) : rien qui lise le combat.
- Les fiches dans le salon Discord du raid.
- Un seul cadre qui mélange soins et strat (choix de Flo : les fiches évoluent ; deux cadres séparés, chacun activé à part).
- Mieux reconnaître les boss de Hyjal Summit et Barrow Deeps (identifiants) : toujours plus tard.
- L'addon Roster (Retail).

## Anti-objectifs (échec même si ça marche)

- Un nouveau cadre qui s'impose : personne ne le voit sans l'avoir activé.
- Un cadre qui gêne en combat : il ne prend pas la souris quand il est verrouillé, et on peut le cacher en combat.
- Une retouche que n'importe qui peut envoyer : chef et assistants seulement.
- Casser le plan des soins en sortant ses briques : mêmes messages (`HR` / `HB` / `HQ`, même format), même sauvegarde
  (`ForeverRosterDB.healEdits`), tous ses tests verts sans les réécrire.
- Une fiche plus longue à préparer qu'aujourd'hui : la case et le rappel sont facultatifs.

## Contraintes

- Français correct et anglais partout : site (`apps/web/src/i18n/en.json`, `node scripts/i18n-check.mjs`), addon (`L[...]`
  / `N(...)`, `Locale_en.lua`, `addon/tests/locale_check.lua`, `LOCALE_AUDIT` de `wow_sim.lua`). Rangs en anglais
  (1st, 2nd, 3rd, 4th…), pas « 2e ».
- Sécurité : rien de nouveau à signer ni de secret ; les lignes nouvelles sont couvertes par la signature du bloc FRG.
- Messages d'addon : 255 caractères, préfixe `FRoster` partagé (10 d'affilée puis 1 par seconde), bloqués pendant une
  rencontre de boss : tout passe par la file du raid (`RA.Send`).
- Compatibilité : un addon plus ancien ignore sans erreur les champs et lignes nouveaux ; un addon 1.8.x continue
  d'échanger les retouches des soins avec un addon de cette version.
- Un seul patch (site, API, addon ; bot non touché), livré en `.patch` sur le dernier `origin/main`. Numéros à réserver au
  registre `claude/patchs-en-attente.md` avant le code : **Nouveauté n°96**, **addon 1.9.0** (proposition de Claude : une
  fonction nouvelle, comme 1.8.0 pour les soins ; Flo peut préférer 1.8.2), **pas de migration** (champs nouveaux dans le
  jsonb `raids.prep`, lus avec une valeur par défaut).
- Entrée « parcours des patchs » à ajouter à la liste d'attente du registre.

## Approches

1. **Briques communes (choisie par Flo).** Sortir de `Heals.lua` ce qui n'est pas propre aux soins dans un module
   commun, que `Heals.lua` et un nouveau `Strat.lua` utilisent. Un seul mécanisme à corriger, comme prévu à la
   conception des soins. Risque : toucher au code des soins tout juste sorti ; ses tests (`wow_sim.lua`) servent de
   garde-fou et doivent passer sans changement.
2. **Copie à part.** `Strat.lua` recopie le mécanisme des soins. Plus rapide et sans risque pour les soins, mais environ
   300 lignes en double et chaque correction à faire deux fois. Écartée.
3. **Sans retouche en jeu.** Rappel et cadre seulement ; tout se change sur le site. Plus petit, mais pas de remplacement
   d'un kicker absent en plein raid. Écartée.

## Décidé avec Flo (14/12)

- Les **fiches de boss évoluent** (pas d'outil à part).
- Contenu : rotation numérotée par la case « Dans l'ordre » ; rappel de strat de **3 lignes de 100 caractères au plus** ;
  le chef peut **aussi changer les textes en jeu** (intitulés, consignes, rappel), pas seulement les persos.
- Maquettes site et jeu **validées** telles quelles (y compris : bandeau « Ta tâche » gardé pour ceux qui n'activent pas
  le cadre, remplacé par le cadre pour ceux qui l'activent ; Options « Cadre », « Contenu », « Pendant le combat »,
  « Apparence »).
- Retouches en jeu **pour la soirée** seulement.

## Détail

### Données (game-data, API, site)

- `BossRow` gagne `ordered?: boolean` (faux par défaut). `BossSheet` gagne `strat?: string[]` (0 à 3 lignes, 100
  caractères chacune, lignes vides retirées) et `version?: number` (choix de Claude après la relecture « constructeur »,
  comme les plans des soins : sans version, une retouche faite en jeu l'emporterait 12 h même sur une correction faite
  ensuite sur le site). `PUT /prep` tamponne la version de chaque fiche qui a changé (heure du serveur, en secondes), les
  fiches inchangées gardent la leur, sur le modèle de `stampVersions` (`packages/game-data/src/heals.ts`) ; une fiche
  reprise du raid précédent garde sa version. La version part dans la ligne `F` (champ de plus à la fin) ; en jeu, la
  fiche du site et la retouche se comparent par version, fiche par fiche. `PREP_LIMITS` gagne `strat: 3` et `stratText: 100`. Lus avec une valeur par
  défaut partout (anciennes fiches en base, reprise d'un ancien raid).
- API (`routes/prep.ts`) : le schéma accepte et borne ces champs ; `inheritPrep` les reprend avec la fiche.
- Site (`RaidPrep.tsx`) : comme la maquette `maquette-strat-site.png`. Case « Dans l'ordre (rotation) » par ligne (visible
  dès qu'il y a un perso) ; puces numérotées et ‹ › quand elle est cochée ; bloc « Rappel de strat » (3 champs) sous les
  lignes ; liste des boss : « N lignes · strat » quand le rappel est rempli ; aperçu « En jeu, X verra… » qui donne la
  place dans la rotation. Lecture seule pour les membres : rotation affichée dans l'ordre, rappel affiché.

### Site → jeu (bloc FRG)

- Une fiche part si elle a des lignes **ou** un rappel (aujourd'hui : des lignes seulement). Les boss de l'instance
  choisie sur le site (`knownBosses`, avec leurs identifiants) partent aussi **sans lignes** (ligne `F` seule) : le chef
  peut ainsi remplir en jeu la fiche d'un boss oublié (choix de Claude après la relecture ; un addon plus ancien ignore une
  fiche vide, `RA.Sheets` ne garde que celles qui ont des lignes). Pas de création de fiche à un nom tapé en jeu : le boss
  ne serait pas reconnu de façon sûre.
- Ligne `T` : un champ de plus à la fin, `o` quand la ligne est dans l'ordre (un ancien addon l'ignore).
- Rappel : une ligne nouvelle par ligne de rappel, après les `T` de sa fiche, hors du compte de END comme les autres
  lignes du lot G : `D;<raid>;<idx fiche>;<texte>` (lettre libre dans le FRG : `D` ; ne pas reprendre `J` ni `K`, anciennes
  lignes des quêtes de guilde). `Format.lua` la lit dans `sheet.strat` (3 au plus, 100 caractères).
- Place : les rappels sont petits (30 fiches × 300 caractères au pire) ; vérifier qu'un raid plein reste sous
  `MAX_SHARED_BYTES` avec les soins ; si ça ne tient pas, les rappels passent avant le plan des soins ou ont leur propre
  plafond (au constructeur de choisir et de le tester).

### En jeu : briques communes

Un module commun (nom au constructeur, par ex. `RaidDocs.lua`) fournit, pour un « type de document » (soins, strat) :

- la garde des retouches par raid et par clé de document (le boss normalisé, `norm`), avec version `GetServerTime()`,
  purge 12 h après l'heure du raid ; emplacement de sauvegarde propre à chaque type (`healEdits` pour les soins, inchangé ;
  un autre pour la strat) ;
- l'envoi d'une retouche en morceaux de 255 octets (au plus `MAX_PARTS`), la réception (rang du joueur : chef ou
  assistant, raid courant, version plus récente que la mienne), le rattrapage d'un joueur qui arrive (demande au plus une
  fois par minute, réponse avec toutes les retouches plus récentes), le choix du chef (« montré à tout le raid »), et le
  document affiché (rencontre en cours, sinon boss ciblé gardé ensuite, sinon choix du chef, sinon rien pour la strat) ;
- l'abonnement aux changements (`OnChange`).

Chaque type garde ses **codes de message** : les soins gardent `HR` / `HB` / `HQ` et leur format exact ; la strat prend
trois codes nouveaux (à vérifier libres parmi tous les codes du préfixe `FRoster`). Chaque type fournit son format de
texte (empaqueter / lire une retouche) et ses opérations de copie de travail.

### En jeu : strat (`Strat.lua`, `StratUI.lua`)

- **Fiches du raid** : celles du site (`RA.Current().bosses`), retouches comprises (la plus récente l'emporte, fiche par
  fiche). **Tout ce qui lit les fiches les voit retouchées** (choix de Claude après la relecture) : `RA.Sheets()` rend les
  fiches retouchées, donc le bandeau « Ta tâche », « Voir la fiche », `/fr boss`, mes tâches de l'onglet « En raid »,
  « Annoncer en /raid » et la liste des boss de l'onglet « Soins » suivent la soirée. Le bandeau donne aussi la place
  dans la rotation. Une fiche retouchée est envoyée **entière** (lignes : intitulé, persos dans l'ordre, consigne, case dans
  l'ordre ; rappel).
- **Ma tâche** : les lignes où je figure ; dans une ligne « dans l'ordre », ma place et mes voisins (« Kick : 2e (après
  Gorrak, puis Kaelis) » ; « Kick: 2nd (after Gorrak, then Kaelis) »).
- **Cadre « Strat »** (`NoteFrame`, clé `strat`) : comme la maquette. « Ma tâche et le rappel » : ma tâche surlignée,
  sinon « Pas de tâche pour toi sur ce boss. », puis le rappel. « Fiche entière » : toutes les lignes, mon nom surligné,
  puis le rappel. Source affichée (« boss ciblé », « en combat », « choix du chef »). Option « Le garder affiché » pendant
  le combat (sinon caché en combat, réaffiché après). Masqué hors raid (sauf l'option « partout » si les soins l'ont, au
  constructeur de reprendre ou non).
- **Bandeau « Ta tâche »** actuel : même fonctionnement pour qui n'active pas le cadre (il lit les fiches retouchées) ; cadre activé : pas de bandeau au ciblage
  (`/fr boss` et « Voir la fiche » restent).
- **Sous-onglet « Strat »** (après « Soins » sous Raids ; visible dans les mêmes conditions) : comme la maquette.
  Liste « Fiche : [boss ▾] » (fiches du raid et boss de l'instance encore vides ; une fiche vide remplie en jeu devient
  une fiche du raid à l'envoi) ; « Montrer cette fiche à tout le
  raid » (seulement pour une fiche que le raid a déjà, comme les soins depuis 1.8.1) ; une ligne par tâche : intitulé
  (champ), puces des persos (✕, ‹ › si dans l'ordre, « ! » orange si absent), « + perso ▾ » (joueurs du raid), consigne
  (champ), case « dans l'ordre » ; rappel (3 champs) ; « + Ajouter une ligne » ; contour vert sur ce qui a changé ;
  bandeaux des absents avec « Remplacer par… » (le remplacement vaut pour toutes les fiches, comme pour les soins) ;
  « N changement(s) », « Annuler », « Envoyer au raid » ; « Sans l'addon (N) : … », « Annoncer au raid », « Leur chuchoter
  leur tâche ». Lecture seule pour les autres. Même largeur de fenêtre que l'onglet « Soins » (fenêtre étroite comprise).
- **Annonce** : la fiche dans le chat du raid (découpée comme aujourd'hui), rotation dans l'ordre, puis le rappel.
  **Chuchotement** : à chaque joueur du raid sans l'addon qui a une tâche, sa tâche (et sa place dans la rotation).
- **Options › Notes de strat** : afficher le cadre, contenu, pendant le combat, apparence (mêmes réglages que le cadre
  « Soins », enregistrés à part).
- **Raid d'essai** (`/fr test`) : la fiche d'exemple de Ragnaros gagne une ligne « Kick » dans l'ordre (dont le joueur)
  et un rappel, pour tout essayer seul (cadre, retouche, envoi simulé).

## Laissé au constructeur

- Le découpage exact du module commun et son nom ; les codes de message de la strat ; l'emplacement de sauvegarde.
- Le format texte d'une fiche retouchée (sur le modèle des lignes `F` / `T` / `D`).
- La place du cadre « Strat » par défaut (sans recouvrir celui des soins).
- Les mises en page de l'onglet « Strat » en fenêtre étroite (sur le modèle de `HU.Layout`).
- La façon de garder les rappels sous la taille du bloc partagé.
- Les textes exacts non montrés dans les maquettes (en français correct, avec leur anglais).
