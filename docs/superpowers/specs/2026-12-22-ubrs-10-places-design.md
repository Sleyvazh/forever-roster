# Sorties : UBRS à 10 places — conception courte

**Statut :** validée par Flo (22/12/2026, « Oui, validées », maquette comprise). Petit changement : game-data, API (une migration), site, addon ; le bot
ne change pas de logique.

## Pourquoi

Demande de Flo (22/12) : « On patch la création de sorties : ajout de UBRS en mode "10 places" ». Aujourd'hui Upper
Blackrock Spire est exclu exprès de la liste des donjons (« raid à 10, il passe par l'onglet Raids », cahier des
charges `forever-guilde.md`, §3) et toute sortie fait 5 places. But (lecture de Claude, à corriger) : monter un UBRS
vite, « premier arrivé, premier servi », sans la lourdeur d'un raid.

## Décidé par Flo (22/12, fenêtre de questions)

- **Qui a droit à 10 places : UBRS et « Autre ».** UBRS est toujours à 10. « Autre (quête de groupe, élite…) » se crée
  à 5 ou à 10, au choix. Tous les autres donjons restent à 5.
- **Répartition par défaut à 10 : 2 tanks / 2 heals / 6 DPS**, modifiable à la création comme aujourd'hui.
- **Niveaux d'UBRS : 58-60** (comme Stratholme et Scholomance).
- **En jeu, « Inviter les 9 » passe en raid tout seul** : 4 invitations, passage en raid dès que le premier accepte,
  puis les autres invitations.
- **Taille après la publication : « Les deux sens »**, pour « Autre » seulement (UBRS reste à 10). Une sortie à 5 peut
  passer à 10, et une sortie à 10 revenir à 5 s'il y a 5 inscrits ou moins, rôle par rôle.

## Ce que voit le joueur

Maquette : `maquette-ubrs-10.png` (22/12), six vues.

1. **Liste des donjons** de « + Sortie » : « Upper Blackrock Spire 58-60 », zone Blackrock Mountain, avec l'étiquette
   « 10 joueurs ». Rangé avec les donjons de sa fourchette, mêmes règles de tri et de niveau que les autres.
2. **Places** : compteurs Tank et Heal, DPS déduit, « 10 en tout » ; résumé « 2 tanks, 2 heals, 6 DPS ».
3. **« Autre »** : un bouton « 5 joueurs | 10 joueurs » sur la ligne Places. Passer à 10 remet 2 / 2 / 6 ; revenir à 5
   remet 1 / 1 / 3.
4. **Carte de la sortie** : étiquette « 10 joueurs » près du nom, compteur « 4/10 », dix places réparties par rôle.
5. **Discord** : même annonce, lignes plus longues, pied « 4/10 ». Boutons inchangés.
6. **Jeu** (addon 1.12.2) : l'onglet Sorties montre les 10 places ; chez le créateur, « Inviter les 9 » et les lignes
   « 4 invitation(s) envoyée(s), 5 en attente du passage en raid. » puis « raid formé : 5 invitation(s) de plus. »

## Approches

- **A. Une colonne « taille » sur la sortie** (5 ou 10), recopiée dans la ligne `X` de la synchro. Clair, mais un
  champ de plus dans la base, l'API, le bloc signé et l'addon, pour une valeur que les places donnent déjà.
- **B. La taille se déduit des places** (tanks + heals + DPS), les règles disent quel total est permis selon le
  donjon. **Retenue** (choix de Claude) : le bot, la carte du site et l'addon lisent déjà ce total ; la ligne `X` ne
  change pas de forme ; une seule contrainte de base à remplacer.
- **C. Faire d'UBRS un raid « léger » dans la table des raids.** Écartée : elle ramène la compo, la présence et le
  butin, soit la lourdeur que la demande veut éviter.

## Règles (choix de Claude, à corriger si besoin)

1. **Tailles permises** (`game-data`) : un donjon porte sa taille (`size`, 5 par défaut ; UBRS : 10). UBRS → 10
   seulement ; « Autre » → 5 ou 10 ; le reste → 5. Places par défaut : 1 / 1 / 3 à 5, 2 / 2 / 6 à 10. Sans places
   envoyées, l'API prend le défaut de la taille du donjon (« Autre » : 5).
2. **Entrée UBRS** : clé `upper-blackrock-spire`, « Upper Blackrock Spire », 58-60, Blackrock Mountain, fourchette
   « à confirmer » comme celles de Classic.
3. **Taille après la création** (choix de Flo : les deux sens). « Places et note » d'une sortie « Autre » montre le
   bouton « 5 joueurs | 10 joueurs » ; celle d'UBRS ou d'un donjon à 5 ne le montre pas et garde son total. Passer à
   10 propose 2 / 2 / 6, relevé rôle par rôle au nombre d'inscrits s'il le faut ; les places gagnées vont aux premiers
   en attente (règle actuelle). Revenir à 5 propose les places actuelles des inscrits complétées jusqu'à 5 ; la règle
   actuelle s'applique (« Il y a {n} inscrits en {role} : retire-en avant de passer à {p} places. »), donc impossible
   avec plus de 5 inscrits. La liste d'attente n'est pas touchée par un retour à 5.
4. **Base** : migration 0067, la contrainte devient « chaque rôle entre 0 et 10, total 5 ou 10 ». Le lien entre le
   donjon et la taille est vérifié par l'API (création et modification), pas par la base.
5. **Messages** : « Places invalides : 5 en tout. » devient « Places invalides : {n} en tout. » (FR et EN).
6. **Synchro** : ligne `X` inchangée (places `T/H/D`, jusqu'à 10 par rôle).
7. **Addon** : la lecture de la ligne `X` plafonne chaque rôle à 10 (5 aujourd'hui). `O.Invite` : sortie à 5,
   comportement actuel, jamais de passage en raid ; sortie de plus de 5 places, même file d'attente que « Inviter »
   de la Compo d'un raid (`Compo.lua` : 4 invitations, `ConvertToRaid` quand le groupe compte 2 joueurs, puis le
   reste). Déjà en raid : tout part d'un coup. Les inscrits Discord sans perso restent « à inviter à la main ».
8. **Accueil, « Trouver quoi faire »** : UBRS y paraît comme un autre donjon, avec la même étiquette.

## Ajouts de la relecture finale (22/12)

- **Groupe déjà formé** : « Inviter les N » d'une sortie à 10 demande le passage en raid au clic, sans attendre qu'un
  invité rejoigne (dans un groupe de 5, rien ne pouvait partir). Vaut aussi pour « Inviter » de la Compo d'un raid.
- **File qui s'éteint** : les invitations encore en attente du passage en raid sont abandonnées au bout de 5 minutes
  (`Compo.QUEUE_KEEP`), pour qu'un groupe formé plus tard pour autre chose ne passe pas en raid.
- **« Sortie complète »** : une sortie « Autre » complète à 5 puis agrandie à 10 prévient de nouveau son créateur quand
  elle est complète à 10.
- **Surnom « UBRS »** : compris par `/sortie`, par sa complétion et par la recherche de « + Sortie »
  (`DUNGEON_ALIASES` de game-data). Avant, « UBRS » tapé dans `/sortie` créait une sortie « Autre » à 5.
- **Laissés pour plus tard** (mineurs) : places invalides du formulaire pour une compo à un seul rôle ; UBRS absent des
  trois donjons de « Trouver quoi faire » (tri) ; raison du bouton « 5 joueurs » grisé seulement en infobulle ; bandeau
  « dès que complet » de l'addon qui ne revient pas après un agrandissement.

## Limites connues

- Une sortie n'a ni compo, ni présence, ni butin : un UBRS créé là n'a pas de bilan. La voie « Raids » reste.
- **Addon 1.12.1 et plus ancien** : il plafonne à 5 par rôle, un UBRS 2 / 2 / 6 s'y affiche à 9 places (5 DPS) et
  « Inviter » s'arrête à 4. Corrigé en 1.12.2.

## Ce qu'on ne fait pas

- Pas de 10 places pour les autres donjons, pas de 20 ni de 40.
- Pas de changement de taille pour UBRS ni pour les donjons à 5.
- Rien de neuf sur Discord au-delà du total affiché.

## Livraison

- Numéros : **Nouveauté n°103**, **addon 1.12.2**, **migration 0067** (le correctif Taverne prendra la 0068).
- Branche `claude/ubrs-10-places`, partie de `origin/main` (a80d100).
- À mettre d'accord : `forever-guilde.md` §3 (« UBRS à 10 et les raids passent par Raids »), le commentaire d'en-tête
  de `dungeons.ts`, le README de l'addon, le parcours des patchs.
- Tests : game-data (tailles, défauts, validation), API (création UBRS à 10, refus d'un UBRS à 5, « Autre » à 5 et à
  10, « Autre » de 5 à 10 et retour, UBRS dont le total ne change pas, migration), bot (annonce à 10), Lua (ligne `X` à 6 DPS, invitation avec passage
  en raid, sortie à 5 inchangée), i18n, e2e (créer un UBRS).
- À vérifier en jeu par Flo : « Inviter les 9 » seul puis avec un joueur déjà groupé ; l'onglet Sorties à 10 places.
