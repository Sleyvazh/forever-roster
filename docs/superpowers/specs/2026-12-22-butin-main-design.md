# Bilan rempli à la main (butin et présence) — conception

Date : 22/12/2026. Validé par Flo dans la conversation : maquette `maquette-butin-main.png`, façon A, « joueurs de passage aussi ».

## Pourquoi

Demande de Flo : « Je veux pouvoir gérer les loots à la main plus tard : le raid est déjà fini, le Master Looter n'a pas
l'addon, mais on sait à qui sont partis les loots. » Le compte d'objets reçus doit être juste même sans relevé de l'addon.
Aujourd'hui, un officier peut corriger un objet relevé (« Changer le receveur »), jamais en ajouter un ; sans bilan, rien.

## Choix de Flo

- Présence à la main aussi : inscrits cochés d'avance, plus ceux venus sans s'inscrire.
- Saisie un par un (la fenêtre reste ouverte) **et** liste collée.
- Saisies gardées à part du bilan de l'addon (façon A) : un bilan reçu plus tard ne les efface jamais.
- Un objet peut aussi aller à un joueur de passage (hors guilde) : noté, il ne compte pour personne.

## Approches

- **A (choisie)** : tables à part, réunies au bilan de l'addon à la lecture, au même endroit pour tous les écrans.
- **B (écartée)** : fabriquer un faux bilan d'addon ; le premier vrai bilan reçu effacerait la saisie.

## Règles

- **Qui** : les officiers de la guilde. **Quand** : dès l'heure du raid passée (refus avant). 200 objets par raid au plus.
- **Un objet** : objet, receveur (perso de la guilde, ou nom libre d'un joueur de passage), boss facultatif, façon : BiS,
  Upgrade, jet MS, jet OS, soft reserve, Off-Spec, Transmo, sans précision. Mêmes règles de compte que l'addon (OS, Off-Spec
  et Transmo ne comptent pas ; sans précision compte, sans catégorie). « ajouté par X », modifiable, supprimable.
- **Compte partout** : bilan, objets reçus, Présence & butin, fiche du joueur, conseil en jeu, SR+, résumé public, case BiS
  (cochée, jamais décochée toute seule).
- **Avec un bilan de l'addon** : le même objet pour le même perso des deux côtés ne compte qu'une fois ; la façon saisie à la
  main l'emporte, sinon celle de l'addon reste. Le même objet noté chez quelqu'un d'autre par l'addon : les deux lignes
  restent, avec « aussi noté pour X » (deux exemplaires, ou une correction à faire par l'officier).
- **Un joueur de passage** n'est jamais confondu avec un perso de la guilde du même prénom.
- **Présence** : liste des persos venus. Coché = présent, inscrit non coché = absent, banc = banc. Un bilan de l'addon la
  remplace à l'affichage (la saisie reste en réserve). Sans présence notée, le raid compte pour le butin mais n'entre pas
  dans les colonnes de présence.
- **Liste collée** : une ligne par objet, « perso - objet - façon » (l'ordre perso / objet est reconnu) ; nom anglais, lien
  Wowhead ou lien du jeu. Le site montre ce qu'il a compris : nom corrigé signalé ; joueur inconnu décoché d'avance (à
  cocher pour le noter « de passage ») ; objet introuvable refusé.

## Non-objectifs

Pas de changement de l'addon. Les chances de butin du Journal et le catalogue appris restent nourris par l'addon seul. Pas de
présence pour les joueurs de passage. Pas de retard ni de départ anticipé à la main.
