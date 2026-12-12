# Onglet « Soins » en jeu : la grille du site — conception courte

**Statut** : validée par Flo le 12/12/2026 (« Oui, vas-y »). Maquette : `maquette-soins-jeu-v5.png`, piste A.

## Pourquoi
Essai en jeu de Flo (addon 1.8.0, capture du 12/12) : « un peu moche et toujours trop compliqué à comprendre ». Chaque
soigneur avait une rangée de boutons « Gorrak Brakka G1 G2 Magic Curse… » sans titre : rien ne dit que « Gorrak » veut
dire « soigne Gorrak » ; les quatre dissipations même pour une classe qui n'en fait qu'une ; flèches ◀ ▶ ; « Shown to
everyone: targeted boss / This plan » obscur.

## Approches
- **A · La grille du site en jeu (choisie par Flo)** : colonnes titrées (Tanks, Groupes, Dissipations), une case par
  croisement, comme l'onglet du site.
- B · Par cible (une ligne par tank / groupe / dissipation, + et ✕) : écartée par Flo.

## Ce qui est décidé
- Titres : groupe « Tanks » (nom du tank, puis « tank 1 », « tank 2 »), « Groupes » (1 à N selon la taille du raid,
  2 au moins, 8 au plus), « Dissipations » (pastille de couleur et nom). Ligne par soigneur, nom en couleur de classe ;
  partie « Dissipations seulement ».
- Cases : clic = coche / décoche ; case grisée si la classe (lue dans le raid) ne peut pas, toutes permises si la classe
  est inconnue ; contour vert = changé, pas encore envoyé ; « ! » orange = case d'un joueur pas dans le raid ;
  légende sous la grille.
- En haut : « Plan : [Plan de base ▾] » (liste : base, plans propres, plans créés en jeu, boss des fiches sans plan
  propre) et la case « Montrer ce plan à tout le raid ».
- En bas : « ⚠ X n'est pas dans le raid » + « Remplacer par… » (joueur ou tank) ; « + Ajouter un joueur du raid ▾ » ;
  « N changements », « Annuler », « Envoyer au raid » ; encadré « N joueurs du plan n'ont pas l'addon : … » avec
  « Annoncer au raid » et « Leur chuchoter leur consigne ».
- Ni chef ni assistant : la même grille, sans clic.
- Rien d'autre ne change (retouches, messages, cadre). Addon 1.8.1, Nouveauté n°95 (le n°94 a été pris par Roster Companion pour Linux).

## Laissé au constructeur
- La liste à boutons ne dessine pas de grille : l'onglet a sa propre grille qui défile ; modèle de l'onglet (données)
  séparé du dessin pour les tests.
- Case « impossible » : grisée (le jeu n'a pas de motif hachuré prêt à l'emploi) ; coche : texture de case à cocher du jeu.
- Largeurs des colonnes adaptées à la largeur de la fenêtre (minimums).

## Après la relecture finale (même version 1.8.1)
- « Montrer ce plan à tout le raid » seulement pour un plan que le raid a déjà (venu du site ou envoyé) : pour un boss
  sans plan propre ou un plan créé en jeu pas encore envoyé, le bouton est caché (sinon le choix partait vide et le raid
  perdait le plan affiché).
- Case assignée que la ligne ou la classe ne permet pas (remplaçant d'une autre classe) : dorée avec contour orange,
  signalée sous la grille, et un clic l'enlève.
- Groupes affichés : aussi le plus haut groupe occupé dans le raid ou cité dans le plan.
- L'onglet se redessine tout seul quand le plan change (envoi d'un assistant, choix du chef), et à chaque changement
  de taille de la fenêtre.
- Fenêtre étroite : grille ajustée (40 joueurs, 3 tanks tiennent au plus étroit), pastilles seules en tête des
  dissipations avec leurs noms sur une ligne à part, barre d'envoi sur deux lignes si besoin, textes qui passent à la
  ligne pris en compte.
- Pastilles et flèche de liste en petites textures du jeu (la police n'a pas ● ni ▾) ; pas de ☐ ☑ ⚠.
- Corrigé de 1.8.0 : les listes « Remplacer par… » et « + Ajouter un joueur du raid » ne s'ouvraient pas.
