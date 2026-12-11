# Nouvelle annonce du raid sur Discord — conception courte

**Statut :** validée par Flo (11/12/2026, « Oui, validée »). Même patch que les salons par raid (premier patch, Discord).
Maquette retenue : `maquette-annonce-raid-B.png` (Claude outputs) ; les trois pistes : `maquette-annonce-raid.png`.

## Pourquoi

Demande de Flo (11/12) : « on améliorera l'ui/ux de l'invitation du bot, un truc plus beau ». Ce qui gêne dans
l'annonce actuelle (ses réponses) : infos clés noyées, trop de boutons (8 sur deux rangées), listes peu lisibles, pas
assez visuel. Modèle : « des inspirations du site et de Raid-Helper ».

## Décidé par Flo

- Piste **B « façon Raid-Helper »** (11/12), **sans la ligne « manque … »** : « ça peut varier beaucoup selon le raid et
  les off spec ».

## Ce que l'annonce devient

- **En-tête** (titre de l'encadré, lien vers le raid) : nom du raid ; dessous, en petit : guilde · mode de butin
  (journal, loot council, soft reserve).
- **Bandeau** : 👑 organisateur (le créateur du raid) · 📅 date · 🕘 heure · ⏳ compte à rebours (horodatages Discord :
  chacun les lit dans sa langue et son fuseau) ; puis 👥 inscrits qui viennent / taille du raid · 🛡️ tanks · ✚ heals ·
  ⚔️ DPS (nombres seuls).
- **Une colonne par classe** (3 par rangée, ordre fixe des classes, seulement celles qui ont des inscrits) : en-tête
  « icône de classe Guerriers (3) » ; une ligne par joueur : son **numéro d'arrivée** (ordre d'inscription, tous statuts
  confondus, comme Raid-Helper), l'icône de sa spé, son nom en gras, ⏰ s'il est en retard. Sans icône (émojis pas
  encore envoyés à Discord) : le nom de la spé après le nom.
- **Ligne du bas, en petit** : 🤔 Peut-être (n) noms · 🔁 Reroll (n) noms · 🪑 Banc (n) noms · ❌ Absents (n) (nombre
  seul).
- **Boutons, une rangée** : ✅ Je viens · 🤔 Peut-être · Absent · Autre… · Voir le raid ↗. « Autre… » répond, visible de
  celui qui clique seulement : ⏰ En retard · 🔁 Reroll · 🪑 Banc · Me désinscrire. « Je viens » garde le parcours actuel
  (choix du perso et de la spé).
- **Compo validée** (publiée par un officier) : même en-tête et même bandeau ; les colonnes deviennent les groupes de la
  compo (comme aujourd'hui), puis « Inscrits non placés ».
- Le rappel de la veille (message privé) prend les mêmes boutons.

## Approches

- **Encadré classique de Discord (retenue)** : c'est lui qui permet les colonnes côte à côte (3 par rangée), comme
  Raid-Helper ; les annonces déjà publiées se mettent à jour sur place, sans republier.
- Nouvelle mise en page de Discord (titres, séparateurs) : pas de colonnes côte à côte, donc pas de piste B. Écartée.

## Hors du lot

- Pas d'image de raid (illustrations du jeu : droits d'auteur), pas d'inscription par bouton de spé (le parcours
  « Je viens » reste).

## Laissé au constructeur

- Pluriels des classes FR/EN ; ordre fixe des classes ; découpe d'une colonne trop longue (1024 caractères par colonne,
  « … et N autres ») ; textes anglais.
