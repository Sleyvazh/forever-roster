# Bot : le dernier choix d'inscription retenu — conception courte

**Statut :** validée par Flo (21/12/2026, « Oui, validée »). Petit changement : bot et API interne, rien sur le site
ni dans l'addon.

## Pourquoi

Demande de Flo (21/12) : « pour le bot : mémoriser le dernier choix d'inscription ». Aujourd'hui, à chaque nouveau
raid, « ✅ Je viens » rouvre le menu « perso et spé » (ou classe puis spé sans compte), alors que la plupart des
joueurs viennent chaque semaine avec le même perso dans la même spé. But : s'inscrire en un clic.

## Décidé par Flo (21/12, fenêtre de questions)

- **Au clic : inscrire tout de suite** avec le dernier perso et la dernière spé. La réponse (visible du joueur seul)
  dit « comme la dernière fois » et garde le bouton « Changer de perso / spé ».
- **Mémoire : le dernier raid du même nom** (Hyjal avec le main, Onyxia avec le reroll). Sans inscription à un raid de
  ce nom : la dernière inscription dans la guilde.
- **Reroll : une seule mémoire, bouton existant** (« un bouton pour changer de perso ») : tous les statuts, Reroll
  compris, inscrivent en un clic avec le dernier perso ; on corrige avec « Changer de perso / spé ».

## Ce que voit le joueur

```
Clic sur  ✅ Je viens   (nouveau raid « Hyjal Summit »)

┌─ visible de toi seul ───────────────────────────────┐
│ ✅ C'est noté : **Présent** avec Tournicoti          │
│ (Farouche), comme la dernière fois.                  │
│ [ Changer de perso / spé ]   [ Voir sur le site ↗ ]  │
└──────────────────────────────────────────────────────┘
```

- Premier raid de sa vie dans la guilde : le menu, comme aujourd'hui.
- Déjà inscrit à ce raid : rien ne change (le statut change, sans « comme la dernière fois »).

## Règles (choix de Claude, à corriger si besoin)

1. **« Même nom »** : la règle déjà utilisée pour reprendre la préparation d'un raid (`instanceKey` du nom, dans la
   guilde). « Dernier » : le raid à la date prévue la plus récente (sinon sa date de création), autre que celui-ci.
2. **Ce qui compte comme un choix** : une inscription avec un perso (membre) ou avec classe et spé (sans compte), faite
   sur Discord, sur le site ou relevée en jeu. Un « Absent » sans perso ne compte pas.
3. **Une seule mémoire pour tous les statuts** (décidé par Flo) : Je viens, En retard, Peut-être, Reroll et Banc
   reprennent le dernier perso inscrit, quel que soit le statut de cette ancienne inscription.
4. **Choix devenu impossible** (perso supprimé, parti dans une autre guilde, spé qui n'existe plus) : on passe au
   suivant (guilde), sinon le menu.
5. **Sans compte** : même mémoire, par identifiant Discord (classe et spé). Un compte sans connexion lié par un officier
   suit la règle des membres.
6. **Partout où ces boutons existent** : annonce du raid, « Autre… », rappel de la veille et relance en message privé.
7. « Changer de perso / spé » ouvre le menu d'aujourd'hui ; le nouveau choix devient le dernier choix pour la suite.
8. Textes en anglais : « like last time ».

## Approches

- **A. Lire les anciennes inscriptions au moment du clic (retenue)** : la route `choices` de l'API interne renvoie en
  plus `last` (perso + spé, ou classe + spé) ; le bot s'en sert quand il n'y a pas encore d'inscription à ce raid. Pas
  de nouvelle table, pas de migration ; marche dès le déploiement pour tous ceux qui se sont déjà inscrits une fois, et
  tient compte des inscriptions faites sur le site.
- B. Une table « préférence d'inscription » écrite à chaque inscription : migration, vide le premier jour (personne
  n'aurait de mémoire avant sa prochaine inscription), et une copie de ce que les inscriptions disent déjà. Écartée.
- C. Mémoire dans le bot : perdue à chaque redémarrage, et le bot n'a pas de base. Écartée.

## Hors du lot

- Les sorties donjon (inscription par rôle), les sondages, le site (son formulaire d'inscription ne change pas).
- Pas de réglage « ne pas retenir » : le bouton « Changer de perso / spé » suffit.

## Livraison

- Branche `claude/inscription-memoire` ; Nouveauté n°101 ; ni migration, ni version de l'addon (l'addon ne change pas).
- Tests : API (route `choices` : même nom, repli sur la guilde, choix impossible, sans compte), bot (`flow.ts` :
  inscription directe, menu sinon, texte « comme la dernière fois », anglais).

## Laissé au constructeur

- Forme exacte de `last` dans la réponse de `choices` ; borne du nombre de raids relus.
