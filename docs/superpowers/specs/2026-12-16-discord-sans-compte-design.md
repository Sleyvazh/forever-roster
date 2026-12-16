# Inscrits Discord sans compte : un compte sans connexion lié à leurs persos (conception)

16/12/2026, demande de Flo : « trouver un moyen de lier les utilisateurs sans compte lié à Discord à leur perso, pour les
inscriptions et le suivi du butin ». Maquette validée : `maquette-discord-sans-compte.png` (source
`scratchpad/maq9/site.html`), panneaux ① à ④ cités ci-dessous.

## Intention

Des membres de la guilde s'inscrivent aux raids par les boutons Discord sans avoir de compte sur le site. Le site ne
connaît alors que leur pseudo Discord (✱). Il ne connaît jamais leur perso. Conséquences :

- le chef ne peut pas comparer les inscrits aux présents ;
- l'addon invite « Gorrak_77 » au lieu de Gorrak ;
- leur butin, pourtant relevé dans le bilan, n'est compté nulle part : le conseil du butin est faussé.

But : qu'un officier lie une fois ce Discord aux persos du joueur. À partir de là, le joueur est suivi comme un membre :
inscriptions avec son perso, compo, invitations, Présence et compte du butin. On n'oblige personne à créer un compte.

## Ce qui existe (16/12, main 98638f3)

- **Inscription libre** (`lib/signups.ts`, `signUpDiscordGuest`) : `raid_signups` avec `discord_user_id`,
  `display_name` (nom Discord), `cls`, `spec`, sans `user_id` ni `character_id`. C'est la même chose pour les sorties
  (`outing_signups`) et les sondages (`poll_votes`). Le bot (`apps/bot/src/flow.ts`) fait choisir la classe puis la spé
  à chaque raid.
- **Membre lié** : `users.discord_id` (lié par OAuth dans Compte & sécurité, `routes/discord.ts`). Le bot montre alors
  ses persos et ses spés (mode « member »). Le joueur est inscrit avec `character_id`, et le nom du perso s'affiche
  partout (annonce, site, addon).
- **Liste du jeu** (`guild_members`) : chaque perso de la guilde, avec son GUID, sa classe et son niveau. **Joueurs de la
  guilde** (`guild_players`, `guild_links`) : mains et alts, avec ou sans compte.
- **« Créer sa fiche… »** (`createFicheFor`, `lib/guild-links.ts`) : un officier crée la fiche d'un perso de la liste
  sur le compte d'un membre du site. **« Donner la fiche à… »** (`lib/fiche-transfer.ts`) : une fiche passe sur un autre
  compte, avec ses inscriptions à venir.
- **Compte du butin** (`lib/loot-count.ts`) et **Présence** (`routes/raidlogs.ts`) : seulement les fiches des comptes,
  rapprochées des noms du bilan.

## Décisions de Flo (16/12)

1. **Qui fait le lien : les officiers seulement.** Pas de déclaration du joueur sur Discord.
2. **Approche : B**, en étendant « Créer sa fiche… » aux joueurs sans compte (voir Approches).
3. **Où : ① et ③.** « 🔗 Lier… » sur l'inscrit ✱ d'un raid, et « Créer sa fiche… » dans Membres › Guilde.
4. **Discord obligatoire.** Un compte sans connexion vient toujours d'un inscrit Discord. Pas de joueur sans compte et
   sans Discord (on pourra l'ouvrir plus tard).
5. **Alts : oui, cochés par défaut.** Les persos déjà rattachés au même joueur dans Membres › Guilde ont aussi leur
   fiche, et l'officier peut les décocher.
6. **Reprise automatique.** Quand le joueur crée son vrai compte et lie ce Discord, tout passe sur son compte.
7. Après le lien, ses inscriptions Discord affichent le nom de son perso partout. Avant le lien, son pseudo et ✱ restent
   affichés, comme aujourd'hui.

## Approches

- **A. Le joueur de la guilde reçoit son Discord** (`guild_players.discord_id`) : aucun nouveau compte, mais la compo,
  les invitations de l'addon, la Présence, le compte du butin et ses corrections ne connaissent que les fiches. Chacun
  devrait apprendre un 2e chemin, et ce qui n'est pas repris resterait à moitié fait.
- **B. Compte sans connexion créé par l'officier**, avec le Discord et les fiches tirées de la liste du jeu. **Retenue.**
  Le joueur devient un membre comme les autres, donc tout marche d'office. Le prix à payer : marquer ces comptes,
  bloquer ce qu'ils ne doivent pas faire, et écrire la reprise.
- **C. Nom en jeu seulement** (pseudo Discord → un prénom) : le plus petit, mais sans alts, et la compo comme la Présence
  restent à côté.
- Écartée : l'officier corrige le nom à chaque raid, car rien ne serait gardé.

## Ce qu'on construit

### 1. Le compte sans connexion

- Une ligne `users` marquée `placeholder = true`, avec :
  - `placeholder_by` (référence à users, `on delete set null`) et `placeholder_by_name` : l'officier qui l'a créé ;
  - `created_at`, qui existe déjà ;
  - `discord_id` et `discord_username`, tirés de l'inscription (le pseudo affiché par Discord) ;
  - `display_name` : le prénom du perso choisi (son main) ;
  - ni `email`, ni `password_hash`, ni `battlenet_id`.
- Contrainte `users_login_method` élargie : mot de passe, **ou** Battle.net, **ou** (`placeholder` **et**
  `discord_id` non nul).
- Le compte est **membre** (`group_members`, rôle `member`) de chaque guilde où un officier l'a lié. Ses fiches y sont
  rangées. Le perso choisi est son main.
- Il ne peut ni se connecter, ni recevoir d'e-mail, ni devenir officier, propriétaire ou banquier : l'API refuse avec
  « Un joueur sans compte ne peut pas être officier. » (et l'équivalent pour les autres rôles). Pas de soft reserve
  (seul le joueur en fait une, sur le site).
- **Sur Discord, il a les droits d'un inscrit libre, avec ses persos en plus** (choix de la conception, d'après les
  anti-objectifs). Il peut s'inscrire aux raids et aux sorties, et voter aux sondages. Il ne peut pas créer de raid
  (`/raid`), de sortie (`/sortie`) ni de sondage (`/sondage`, `/dispos`), poster des logs (`/logs`) ou prendre une
  commande d'artisanat. Point de passage : `linkedMember` (`apps/api/src/internal.ts`) dit aussi `placeholder`, et chaque
  action refuse ce compte avec le message qu'un inscrit libre reçoit aujourd'hui.
- **MP** (choix de la conception : il ne peut pas les couper, le réglage est sur le site) : il reçoit le rappel de la
  veille des raids où il est inscrit, comme un inscrit libre aujourd'hui. Il ne reçoit **pas** les relances des membres
  qui n'ont pas répondu. Il reste dans la liste « n'a pas répondu » que voient les officiers.
- Un même Discord n'a jamais qu'un compte. Si une autre guilde du site lie le même Discord, le compte existant est
  réutilisé : il devient membre de cette guilde, et on y crée ses fiches.

### 2. ① Lier depuis un raid (officiers)

- Sur chaque inscrit ✱ (`user_id` nul) d'un raid de la guilde, un bouton « 🔗 Lier… », visible des officiers et du
  propriétaire seulement.
- Le dialogue « Lier <pseudo> à son perso » montre :
  - le pseudo et le nombre de raids où il est inscrit ;
  - une recherche dans la liste du jeu (persos actifs). Les persos de la même classe que l'inscription viennent en
    premier. Un perso qui a déjà une fiche sur le site est grisé, avec « fiche de <joueur> (a un compte) ».
- Ses autres persos (alts rattachés au même joueur de la guilde, sans fiche) sont cochés d'office.
- Texte d'aide : ce que fait le lien, qu'il ne peut pas se connecter, la reprise, et la note au journal (maquette ①).
- Bouton « Lier à <perso> ».
- Refusé, avec un message clair :
  - si ce Discord appartient à un vrai compte qui n'est pas membre de la guilde : « Ce Discord a un compte sur le
    site : invite-le dans la guilde. » ;
  - si un perso coché a entre-temps reçu une fiche.
- **Perso d'un joueur qui a un compte** (un alt sans fiche rattaché à un membre du site, même par déclaration) : grisé
  comme un perso qui a une fiche (« joueur : <compte> (a un compte) »), et refusé par l'API. On ne prend jamais le perso
  d'un autre.
- **✱ dont le Discord est celui d'un membre de la guilde** (inscrit librement avant de lier son Discord, ou avant
  d'entrer dans la guilde) : « 🔗 Lier… » ouvre « Ce Discord est celui de <compte> » et le bouton « Rattacher ses
  inscriptions libres à son compte ». Ses ✱ de la guilde prennent son compte et le perso de la même classe, comme au §4.
  C'est sûr : il a prouvé ce Discord par OAuth.

### 3. ③ « Créer sa fiche… » pour un inscrit Discord

- Dans Membres › Guilde › Liste du jeu, la liste « À qui est ce perso ? » garde « Membres du site ». Les comptes sans
  connexion y sont marqués « (sans compte) ».
- Elle gagne un groupe « Inscrits sur Discord, sans compte » : les Discord qui ont une inscription ou un vote libre dans
  cette guilde et pas encore de compte, avec la date de leur dernière inscription.
- Choisir un inscrit Discord fait la même chose que ① avec ce perso. Si le perso a des alts rattachés, le même bloc
  « Ses autres persos » apparaît, cochés d'office.

### 4. Effet du lien (dans cette guilde seulement)

Tout se fait en une transaction :

- créer le compte, ou réutiliser celui de ce Discord ;
- l'ajouter comme membre de la guilde ;
- créer les fiches, comme `createFicheFor` : classe et niveau de la liste, GUID, « Créée par » l'officier, nom repris de
  la liste et race vide ;
- rattacher le joueur de la guilde : si le perso appartenait à un joueur sans compte (`guild_players` sans `user_id`),
  ce joueur prend le `user_id` du compte, et ses liens et son main restent ;
- convertir ses inscriptions libres dans la guilde :
  - **toutes** celles des raids, passées comprises, pour que la Présence soit juste. Elles reçoivent `user_id` et le
    perso de la même classe (le main d'abord). Sans perso de cette classe, `character_id` reste nul, avec la même
    classe et la même spé ;
  - celles des sorties à venir ;
  - ses votes aux sondages, convertis au besoin ;
- noter l'audit et le journal de la guilde.

Après le lien, ① et ③ ne le proposent plus. Il est inscrit avec son perso (maquette ②, panneau Inscriptions).

### 5. Sur Discord

- Le bot le voit comme un membre lié : il choisit sa spé une fois, puis un clic suffit. Il a aussi « Changer de perso /
  spé ».
- La réponse indique au bot que c'est un compte sans connexion, et le bot n'affiche pas « Voir sur le site » (il ne peut
  pas s'y connecter).
- Aucun MP au moment du lien.

### 6. Membres

- Membres › Guilde › Par joueur affiche :
  - l'étiquette « sans compte » ;
  - « Discord : <pseudo> · lié par <officier> le <date> ».
- Menu « … » des officiers :
  - « Créer la fiche d'un autre perso… » (« Créer sa fiche… » avec ce joueur déjà choisi) ;
  - « Supprimer ce compte sans connexion… ».
- La maquette montrait aussi « Délier le Discord ». **Retiré (choix de la conception) :** Discord étant obligatoire, un
  compte sans connexion sans Discord n'a pas de sens. On répare une erreur en supprimant puis en refaisant le lien.
- Partout où les membres du site sont listés (Administration, rôles), le compte porte « sans compte » et ne propose ni
  rôle ni banquier.

### 7. Supprimer ce compte sans connexion (officiers)

Dans cette guilde :

- ses inscriptions redeviennent libres (✱) au lieu de disparaître : `user_id` nul, `discord_user_id` et pseudo remis,
  `character_id` nul. La classe et la spé restent, et la classe vient de la fiche si elle manquait ;
- ses fiches de cette guilde sont supprimées. Les corrections du compte du butin sur ces fiches sont perdues, et le
  dialogue le dit ;
- il n'est plus membre ;
- son joueur de la guilde redevient un joueur sans compte, et ses liens restent.

Le compte n'est supprimé que s'il n'est plus dans aucune guilde. Audit et journal.

Supprimer la guilde du site supprime aussi ses fiches des comptes sans connexion, et ces comptes eux-mêmes s'ils ne sont
plus dans aucune guilde (ajout de la relecture finale, 16/12).

### 8. Reprise automatique (Compte & sécurité)

- Dans le retour OAuth de Discord : si ce Discord appartient à un compte sans connexion, ce compte est **fusionné dans le
  compte connecté**, puis le Discord est lié. Si c'est un vrai compte, l'erreur `discord_taken` reste celle d'aujourd'hui.
- À chaque liaison de Discord, avec ou sans compte sans connexion, les inscriptions libres (✱) de ce Discord dans les
  guildes dont il est membre sont aussi rattachées à son compte, comme au §4.
- La fusion se fait en une transaction :
  - adhésions : il devient membre des guildes du compte sans connexion (rôle `member` s'il n'y est pas déjà) ;
  - fiches : elles passent sur son compte. S'il a déjà une fiche du même GUID, ou une seule fiche faite à la main (sans
    GUID) du même prénom et de la même classe, l'historique (inscriptions, corrections, compo, plans des soins, fiches de
    boss) va sur la sienne, qui prend le GUID, et l'autre fiche est supprimée (ajout de la relecture finale, 16/12). Il garde son main s'il en a un dans la guilde, sinon le main repris
    devient le sien ;
  - inscriptions et votes : celles du compte sans connexion passent sur son compte. S'ils étaient **tous deux** inscrits
    au même raid, c'est la même personne, donc on garde la plus récente (`status_at`) et on supprime l'autre. Même règle
    pour une sortie (`created_at`) et un vote (`updated_at`) ;
  - joueurs de la guilde : le joueur repris est fondu dans le sien, ou reçoit son `user_id` ;
  - chaque autre table qui pointe vers users : voir « Laissé au constructeur » ;
  - le compte sans connexion est supprimé.
- Retour sur la page Compte avec le message de la maquette ④ : fiches reprises, nombre d'inscriptions, guildes. Audit et
  journal de chaque guilde.
- Si la reprise dépasse 50 fiches : refusée, Discord non lié, avec un message.

### 9. Textes et mentions

- Français et anglais (site, bot).
- Nouveauté sur le site.
- Confidentialité (FR et EN) : un officier peut créer, pour un joueur inscrit depuis Discord, un compte sans connexion
  (identifiant et pseudo Discord, fiches tirées de la liste du jeu). Ce compte disparaît quand le joueur le reprend en
  liant son Discord, quand un officier le supprime, ou avec la guilde.

## Non-objectifs

- Pas de commande Discord pour les officiers, pas de lien déclaré par le joueur, pas de MP.
- Pas de joueur sans compte et sans Discord.
- Rien ne change dans l'addon : ces comptes passent dans les blocs comme des membres.
- Pas de changement de la connexion Battle.net ni de l'e-mail.

## Anti-objectifs (échec même si « ça marche »)

- Un compte sans connexion qui peut agir sur le site ou en son nom sur Discord au-delà d'un inscrit libre : session,
  e-mail, rôle, création de raid, de sortie ou de sondage.
- Des MP que le joueur n'a pas demandés et ne peut pas couper (relances).
- Un Discord qui obtient le compte d'un autre par simple déclaration.
- Une suppression ou une reprise qui perd l'historique d'inscriptions d'un joueur sans le dire.
- Une donnée laissée pointer vers un compte supprimé, ou supprimée en cascade par erreur, lors de la fusion.

## Laissé au constructeur

- **Inventaire des tables qui pointent vers `users`** (une cinquantaine de références) : pour chacune, décider ce que
  fait la fusion (déplacer, fondre, laisser partir avec le compte). Un **test d'inventaire** échoue si une référence à
  `users` n'est pas classée. Il lit les clés étrangères de la base de test, pour qu'une table ajoutée plus tard ne passe
  pas en silence.
- La forme exacte des routes et des réponses, sur le modèle des routes guild existantes (`routes/guild.ts`).
- La clé des votes de sondage (`voter_key`) d'un inscrit libre et sa conversion.
- Le compte des membres affiché (« 42 membres ») : il inclut ces comptes, avec l'étiquette.
- La Taverne et les consommables n'ont rien de particulier : le compte se comporte comme un membre qui n'a pas l'addon.
- Numéros : migration et Nouveauté à réserver dans le registre (`claude/patchs-en-attente.md`) avant le code. La 0059
  est prise par le correctif 1.10.2 de la Taverne. Pas de version d'addon.
- Tests :
  - API : lien ①/③, refus, conversion passées et à venir, Supprimer, reprise avec conflits, rôles refusés, test
    d'inventaire ;
  - bot : mode membre et pas de « Voir sur le site » ;
  - web et e2e : un officier lie un inscrit ✱ depuis la page du raid ;
  - i18n.
