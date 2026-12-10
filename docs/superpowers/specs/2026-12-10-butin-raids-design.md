# Butin des nouveaux raids : extraction recoupée — conception

**Statut** : conception validée par Flo le 10/12/2026. Plan à écrire après la livraison de l'allègement (choix de Flo :
« Allègement d'abord »). À copier dans le dépôt (`docs/superpowers/specs/2026-12-10-butin-raids-design.md`) au début du chantier.

Demande de Flo (10/12/2026) : « préparer une extraction de données pour les objets des raids qui viennent de sortir,
recoupés avec une autre DB pour être sûrs d'avoir tous les objets ». Raids ouverts le 9/12 à 15 h PST (minuit à Paris) :
**Barrow Deeps** (10 joueurs, 8 boss, 3 derrière la porte de réputation des Watchers), **Hyjal Summit** (20 joueurs,
13 boss), **Onyxia's Lair** (40 joueurs, Classic).

## Pourquoi

Flo veut **connaître le butin avant tout** : quel boss donne quel objet, avant même que l'objet tombe chez lui. Ce butin
sert au **module BiS** (les objets de raid classés avec les autres, provenance « raid · boss ») et au **conseil du
butin** (objets connus avant de tomber, via les listes BiS envoyées à l'addon). Le recoupement de plusieurs bases sert à
n'en rater aucun.

## Ce qui existe

- Base du jeu du site (`game_items`) : fichiers du jeu (wago.tools) + correctifs des caches des contributeurs de confiance
  (lots D1 et D2). Les objets propres à Forever n'arrivent qu'une fois qu'un contributeur les a croisés (butin, lien,
  inspection). Wowhead le confirme : le butin de Barrow Deeps et de Hyjal est « obfuscated » tant que personne ne l'a vu.
- Module BiS (`routes/bis.ts`) : provenance = correction d'admin (`item_overrides`), sinon table de départ
  (`BIS_SOURCE_SEED` par numéro, `BIS_SOURCE_BY_NAME` par nom, relevées sur le web avec leur référence), sinon devinée.
- Catalogue du butin (`loot_catalog`, `learnLoot`) appris par les bilans, par instance et boss ; il ne sert qu'à la soft
  reserve. Il ne connaît que les raids de `RAID_INSTANCES` (game-data `prep.ts`) : Barrow Deeps et Hyjal Summit n'y sont
  pas, leurs bilans n'apprennent donc rien.
- Tâche planifiée « Provenances BiS Forever Roster » (lundi 19 h 58) : relève les provenances sur le web et livre un patch.
- Aucune base n'est complète au 10/12 : Wowhead « Coming soon », LootGuard « not confirmed » (sauf Onyxia, 19 objets),
  timesaver « not verified ». Les tables se remplissent au fil des premiers raids.

## Objectifs

1. **Les deux raids connus du site** : Barrow Deeps et Hyjal Summit dans `RAID_INSTANCES` (boss, identifiants de rencontre
   et de PNJ quand on les connaît) et dans `INSTANCE_MAP_IDS` (identifiant de carte quand on le connaît). Effets : les
   bilans remplissent le catalogue, la préparation propose les boss, la soft reserve a son catalogue.
2. **Extraction et recoupement (relevé par Claude)** : pour chaque raid et chaque boss, chaque objet avec son numéro, son
   nom, son emplacement, son niveau d'objet, les sources qui le listent, sa présence dans la base du site (vu ou pas) et
   les désaccords (boss différent, numéro différent, nom seulement).
3. **Provenance « raid · boss »** des objets confirmés, dans une table générée par numéro (`bis-sources-raids.ts`, même
   forme que les provenances relevées, avec la référence de chaque page).
4. **Objets absents de nos données** (choix de Flo : « Stats prises sur le site externe ») : stats lues sur la base
   externe, dans une table générée (`raid-items-web.ts` : numéro, nom, qualité, niveau d'objet, niveau requis, classe,
   sous-classe, emplacement, caractéristiques au format `ItemDetails`, référence). La route BiS les ajoute quand
   `game_items` ne les a pas, marqués **« à confirmer »** ; dès que la base du jeu a l'objet, elle l'emporte et la marque
   disparaît.
5. **Nos raids confirment (C)** : le catalogue appris par les bilans des nouveaux raids donne la provenance « vu dans vos
   raids » à un objet qui n'en a pas d'autre.
6. **Mise à jour chaque semaine** : la tâche des provenances BiS relève aussi les tables de butin des raids ; le
   recoupement avec nos données se refait quand Flo envoie l'export du serveur.

## Hors du lot

- Pas de nouvel écran : le butin se consulte dans le module BiS (choix de Flo). Pas de partie « Butin » sur les fiches de
  boss, pas de changement de l'addon.
- Pas d'import automatique depuis une base externe sur le serveur (approche B écartée).
- Retail : rien.

## À éviter

- Un objet inventé ou mal recopié, visible dans toutes les guildes **sans marque** : tout ce qui vient d'un site externe
  porte sa référence, et les stats externes sont « à confirmer ».
- Des stats externes qui écrasent celles du jeu : la base du jeu l'emporte toujours.
- Contourner un site qui bloque la lecture automatique : une page illisible est notée dans le rapport, sans autre moyen.

## Approches considérées

- **A. Relevé et recoupement par Claude, livré en patch** : lecture des tables publiques (LootGuard, Wowhead, timesaver,
  wowtbc.gg, metaforge…), comparaison avec l'export du site, rapport + patch, refait chaque semaine. Méthode actuelle des
  provenances BiS, sans nouvelle machinerie.
- **B. Import automatique chaque nuit sur le serveur** : écartée (code fragile, Wowhead bloque les robots, données externes
  sans contrôle dans toutes les guildes).
- **C. Seulement les bilans de nos raids** : fiable mais tardif (l'objet n'est connu qu'une fois tombé chez nous).
- **Choix de Flo : A + C.**

## Décidé par Flo

- Usage : module BiS et conseil du butin ; « connaître les loots avant tout ».
- Consultation : dans le module BiS seulement.
- Approche : A + C. Ordre : l'allègement d'abord, la conception en parallèle.
- Objets absents de nos données : stats prises sur le site externe, marquées « à confirmer ».
- 10/12, après le premier recoupement : le cache du jeu de Flo contenait déjà tous les objets relevés, les 108 pièces du
  Tier 1 et 151 autres épiques de raid ; envoyé au site, il les fait entrer avec leurs vraies stats. Les stats externes
  restent **en secours** (choix de Flo : « On la garde en secours »), pour un objet qu'aucun cache n'a encore.

## Mes choix (à corriger si besoin)

- **Export du serveur** : une commande (bash, serveur) sort en CSV les objets de fin de jeu de la base (niveau d'objet
  60 et plus, numéros propres à Forever, vu ou pas) et le catalogue des nouveaux raids ; Flo me l'envoie pour chaque
  recoupement. Raison : le conteneur de Claude n'a pas accès à la base.
- **Confirmé** : objet listé par au moins deux sources concordantes, ou une source + nos données du jeu (boss compris).
  Une seule source : provenance gardée, marquée « une source » dans le rapport.
- **Priorité des provenances** : correction d'admin > table relevée (avec référence) > catalogue de nos raids > devinée.
  Un désaccord entre la table relevée et nos raids va dans le rapport ; l'admin tranche.
- **Pièces de set (jetons)** : la provenance d'une pièce nomme le jeton et le boss qui le donne.
- **Rapport** : page du projet `claude/butin-raids-rapport.md`, copie dans Claude outputs, refaite à chaque relevé.
- **Marque « à confirmer »** dans le module BiS : petite étiquette avec infobulle (« Stats et provenance lues sur
  <site>, pas encore vues en jeu »), FR/EN ; **maquette avant de toucher à l'interface**.
- Numéros réservés au moment du patch (après l'allègement : Nouveauté n°90 si une nouveauté est écrite ; pas de
  migration prévue).

## Laissé au constructeur

- Identifiants de rencontre et de PNJ des nouveaux boss (journaux Warcraft Logs, données du jeu, Wowhead) ; un boss sans
  identifiant connu garde la forme `b(nom, 0)` et l'addon compare le nom.
- Rapprochement par nom quand une source n'a pas de numéro (timesaver) : seulement avec les objets de fin de jeu, les
  homonymes signalés dans le rapport.
- Forme exacte des tables générées et du script qui les produit.
