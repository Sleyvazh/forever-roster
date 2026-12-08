# Allègement du site et de l'addon, et suivi des consommables au choix de la guilde : conception

Décidé avec Flo le 08/12/2026 (session sondages / guilde). Un seul patch, puis le chantier homelab.

## Pourquoi

Flo : « On allège l'addon et le site : pas de superflu, **gestion de guilde avant tout**. » Roster (WoW Retail) ne
l'intéresse plus (pas le temps de le rendre intéressant), la réputation l'a lassé, et il faut garder des forces pour la
migration du serveur vers son homelab et sa sécurisation. Juste avant, il avait demandé de pouvoir couper le suivi des
consommables par l'addon, au choix de l'administration de la guilde, avec le consentement de chaque joueur quand il est
actif : les deux partent ensemble (une migration, un addon, un déploiement).

## Objectifs

- Plus rien en ligne (site, bot Discord, addon, Roster Companion) des **quêtes de guilde**, de la **Course au 60 /
  Palmarès** et de **Roster (WoW Retail)**. Leur code quitte le dépôt ; leurs tables et leurs lignes quittent la base.
- Le code d'avant reste disponible : **zip du dépôt à dab3cb1** dans le dossier Claude outputs de Flo (choix de Flo).
- Le **suivi des consommables** devient un réglage de la guilde (coupé par défaut) et, quand il est activé, ne compte
  que les joueurs qui ont **accepté**.

## Ce qui ne bouge pas (non-objectifs)

- Inscriptions, compo, présence, butin (journal, conseil, soft reserve), Discord, absences, avis, signalements, BiS,
  Artisans et commandes, Sorties, Banque, Sondages, Préparation (consommables et fiches de boss : les fiches seront
  retravaillées pour la sortie du raid, plus tard), résumé Warcraft Logs (podium et prix de la soirée).
- **Connexion Battle.net** : gardée sur Forever (connexion et inscription). Seul l'import des persos Retail part.
- Les **annonces Discord des montées de niveau** (60 en grand, rang dans la guilde, jours depuis la sortie, recrue
  « déjà niveau 60 ») restent ; seuls leur lien (vers Guilde › Membres au lieu de la Course) et la mention « Course au
  60 » du pied de l'annonce changent. Le réglage Administration › Discord s'appelle « Annonces des montées de niveau ».
- Les colonnes `game` (groups, characters…) restent : toujours `forever`. Les retirer toucherait presque chaque
  requête pour rien.
- L'historique des Nouveautés reste tel quel (c'est un journal).

## À ne pas faire (anti-objectifs)

- Bloquer un membre dehors (d'où Battle.net gardé).
- Casser l'addon 1.7.8 de ceux qui ne mettent pas à jour tout de suite : le site n'envoie plus les lignes `J`/`K` des
  quêtes (un ancien addon n'y voit plus de quête, sans erreur) et ignore les consommables comptés sans accord.
- Nommer en raid ceux qui ne partagent pas leurs consommables.

## Approches envisagées

1. **Supprimer pour de bon, code et données** (choisie par Flo) : site, bot et addon allégés pour de vrai ; le zip
   garde le code. Données supprimées par la migration ; la sauvegarde de la nuit d'avant le déploiement les garde.
2. Couper sans supprimer, avec des modules activables par guilde (Administration › Modules) : réversible, mais tout le
   code reste à entretenir. Écartée.
3. Deux patchs (allègement, puis consommables) : deux déploiements et deux versions de l'addon. Écartée au profit d'un
   seul patch.

## Ce qui part

### Quêtes de guilde

Site : onglet Guilde › Quêtes, lignes de l'Accueil, Administration › Discord « Salon des quêtes » et « Qui peut
publier des quêtes ». API : routes, `lib/quests`, `internal-quests`, événements. Bot : `/quete`, `quests.ts`,
`quests-core.ts`, salon des quêtes. Addon : lignes FRG `J` et `K`, quêtes en jeu (1.7.8). game-data : `quests.ts`.
Tests, e2e `quetes.spec.ts`, docs. Migration : tables `quests`, `quest_takers`, `quest_notices` ; colonnes
`groups.quests_*` et `quest_creators`.

### Course au 60 / Palmarès

Site : onglet Guilde › Course (Palmarès après la course), carte de l'Accueil et « jour N de la course » sous son
titre, route `/groups/:id/membres/course`
(renvoie vers Membres). API : `GET /:id/guild/race` et le bloc course de l'Accueil, le calcul du classement qui ne
sert qu'à eux. Migration : colonne `guild_games.podium` (« Premiers 60 » figés). Restent : relevé des niveaux
(`guild_levels`), annonces Discord (voir plus haut).

### Roster (WoW Retail)

Deuxième adresse du site (`RETAIL_ORIGIN`, roster.sleyvazh.fr, bloc Caddy, page d'accueil Retail), accès anticipé
(`users.roster_preview`, `roster-preview-cli`), import des persos par Battle.net (`battlenet-import`, table
`bnet_imports`), données du jeu Retail (spés, raids, difficultés, icônes Retail), formats RRG / RRR / RRB, addon
`addon/Roster`, onglet « Retail · bientôt » de Roster Companion, tests et e2e (`sites`, `captures-roster`…), docs.
Migration : suppression des groupes et des persos `retail` (et de ce qui en dépend, en cascade), de la table
`bnet_imports` et de la colonne `users.roster_preview`.

Plus tard, Flo fera un addon de loot council pour Retail **autonome** (sans le site), reprenant beaucoup de
RCLootCouncil : le zip garde l'addon Roster (conseil, butin, messages entre addons) comme point de départ.

À faire par Flo après le déploiement : retirer `RETAIL_ORIGIN` du `.env` du serveur, l'enregistrement DNS de
roster.sleyvazh.fr, l'adresse de retour Roster dans le portail Battle.net, le projet Roster sur CurseForge ; supprimer
la branche `claude/reputation` sur GitHub.

### Réputation

Jamais arrivée sur main : rien à retirer dans le code. Numéros rendus (Nouveauté n°88, migration 0055).

## Suivi des consommables : réglage de la guilde et accord du joueur

Choix de Flo (maquettes du 08/12) :

- **Administration › Addon** (nouvelle section) : « Suivi des consommables par l'addon » : **Activé, avec l'accord de
  chacun** ou **Coupé**. **Coupé par défaut**, pour toutes les guildes (la sienne comprise). En dessous, le décompte
  des accords, en nombres seulement (« 4 acceptent · 1 refuse · 3 n'ont pas encore répondu »).
- **Accord du joueur, guilde par guilde, à donner** (personne n'est compté sans avoir accepté) : ligne « À faire » de
  l'Accueil (Accepter / Refuser) tant qu'il n'a pas répondu et que le suivi est activé ; case par guilde dans
  **Compte**, pour changer d'avis. Retirer son accord efface ce qui a été compté.
- **Coupé** : la liste des consommables demandés reste (site et addon), pour savoir quoi apporter ; rien n'est compté,
  pas d'appel en raid ; le tableau « Qui est prêt » est remplacé par une phrase. Couper efface les quantités.
- **Préparation** : un inscrit sans accord (refus ou pas encore répondu, mêlés) : « ne partage pas ».
- **Côté site** : les quantités de la ligne `K` du FRC et de l'appel en raid (bilan FRB) ne sont gardées que pour les
  persos d'un joueur qui a accepté, dans une guilde où le suivi est activé, même venant d'un ancien addon.
- **Au déploiement** : quantités déjà relevées et appels des bilans effacés (personne n'a encore accepté).
- **Addon 1.7.9** : le FRG porte une ligne `U;<prénoms>` (persos des joueurs qui ont accepté), seulement si le suivi
  est activé ; la même pour tous, donc signée et partageable. Sans `U` : l'addon ne compte rien, ne répond pas à
  l'appel, pas de bouton d'appel, « Suivi des consommables coupé par la guilde ». Avec `U` sans mon perso : rien
  n'est compté ni envoyé, et l'onglet Synchro dit « tu ne les partages pas avec <guilde> (à changer sur le site :
  Accueil ou Compte) ». Chez le chef : « Ne partagent pas : … » à la place de « sans réponse » ; « Annoncer les
  manques » ne les nomme jamais.

## Numéros

Migration **0055** (suppressions et réglages des consommables), addon Forever Roster **1.7.9**, Nouveautés **n°88**
(site plus léger) et **n°89** (consommables au choix de la guilde, addon 1.7.9).

## Laissé au constructeur

- Ordre des commits dans le patch (une étape par partie retirée, puis les consommables), noms des fonctions.
- Détail des textes d'interface, à partir des maquettes ; français correct, anglais traduit.
- Tests : ceux des parties retirées partent ; nouveaux tests API (réglage, accord, filtrage des quantités, ligne `U`),
  tests Lua de l'addon, e2e de la Préparation et de l'Accueil.
