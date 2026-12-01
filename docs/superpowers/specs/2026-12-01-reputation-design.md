# Réputation envers la guilde — conception (patch 1 du chantier 3)

Chantier 3 de la progression de guilde (brainstorm du 28/11/2026, `claude/progression-guilde-idees.md` ; maquette :
https://claude.ai/artifact/CzLeMMnW7tntxzHXktZDDC, onglet « Réputation »). Choix de Flo le 01/12 : ce barème, et la
réputation d'abord ; les hauts faits et les annonces en jeu viendront dans un second patch.

## Intention

Donner une forme visible à ce que chacun apporte à la guilde, comme la réputation d'une faction dans le jeu :
l'entraide d'abord (quêtes, commandes), la présence ensuite. Prestige seulement : rien sur le butin.

## Objectifs

- Une réputation **par joueur et par guilde** (mains et alts ensemble), qui ne baisse jamais, de Neutre à Exalté.
- Calculée sur ce que le site sait déjà : **le passé compte** dès la mise en ligne.
- Un titre par palier, renommable par les officiers ; chaque joueur choisit celui qu'il porte.
- Visible : fiche du joueur (palier, barre, « D'où vient ta réputation »), à côté du nom dans Guilde › Membres, sur
  l'Accueil ; les paliers atteints dans Guilde › Historique.
- Garde-fou : un officier peut corriger (en plus ou en moins), avec un motif, noté au journal.

## Non-objectifs (ce patch)

- Pas de hauts faits ni d'annonce dans l'addon (patch 2) ; pas de défis posés par les officiers.
- Pas de Roster (Retail) : Forever Roster seulement, comme les quêtes de guilde.
- Pas de récompense de butin ni de priorité liée à la réputation.

## Anti-objectifs

- Rien qui classe les joueurs les uns contre les autres (pas de tableau des meilleurs) : chacun voit son chemin.
- Rien qui baisse, rien qui punit l'absence.

## Barème (choix de Flo, 01/12)

| Source | Gain | Compté quand |
|---|---|---|
| Quête de guilde faite (preneur) | 250 | le donneur l'a payée (`paid` ou `received`) |
| Commande d'artisanat réalisée (artisan) | 250 | la commande est « faite » |
| Quête donnée et payée (donneur) | 100 | par preneur payé |
| Raid | 150 | présent ou en retard au bilan du raid (un perso de ce joueur), une fois par raid |
| Sortie donjon | 50 | la sortie est passée et le joueur y avait une place (pas en attente) ; au plus 2 par jour |
| Correction d'un officier | ± montant | avec un motif |

Paliers : Neutre 0 · Amical 1 500 · Honoré 4 500 · Révéré 10 500 · Exalté 21 000 (un joueur régulier, 2 raids et
3 sorties par semaine plus un peu d'entraide : Amical en ~2 semaines, Exalté en ~7 mois). Le total ne descend jamais
sous le palier atteint : une correction négative fait reculer la barre, jamais le palier déjà annoncé.

Plafond « 2 sorties par jour » : mon choix (confiance aux joueurs, mais une sortie se crée en un clic) ; à revoir si
Flo préfère sans plafond.

## Approches

1. **Calcul à la lecture** depuis les tables existantes (quêtes, commandes, bilans de raid, sorties) + une table des
   corrections + une table des paliers atteints (pour les annoncer une seule fois). Retenue : une seule vérité, le passé
   compte sans rien recopier, une quête annulée ou une commande rouverte se corrige d'elle-même.
2. Un journal des gains écrit à chaque événement, rempli une fois pour le passé. Écartée : deux vérités à garder
   d'accord, et chaque nouvelle source doit penser à écrire.
3. Un total stocké par joueur, mis à jour au fil de l'eau. Écartée : impossible d'expliquer « d'où vient » le total.

## Conception

### Calcul

- `reputationFor(db, groupId)` : pour chaque membre, le total, le détail par source (nombre et points) et les 10 gains
  les plus récents (date, source, libellé : « Quête : 20 Cuir épais », « Raid : Molten Core », « Sortie : Stratholme »).
- Raid : présents et retards du bilan rapprochés des persos de la guilde par le même nom qu'aujourd'hui (le prénom sur
  Forever) ; un joueur avec deux persos présents compte une fois.
- Sortie : une sortie compte une fois passée (`expires_at` dépassé) ; plafond appliqué jour par jour (heure de Paris).
- Paliers et barre : `tierOf(total)` dans `@forever/game-data` (seuils ci-dessus), progression vers le suivant.

### Paliers atteints

- Table `reputation_milestones` (guilde, joueur, palier, atteint le). Une tâche du serveur (toutes les 15 minutes, avec
  les raids récurrents) recalcule chaque guilde Forever et ajoute les paliers nouvellement atteints.
- Au premier passage (mise en ligne), les paliers déjà acquis sont posés **sans annonce**, datés du jour où le total a
  passé le seuil.
- Guilde › Historique : « Thalwen est maintenant Honoré auprès de [Guilde] » à la date atteinte. Accueil : la carte
  « Réputation » montre les paliers atteints par la guilde ces 7 derniers jours (pastille sur l'onglet tant que non vu).

### Titres

- Par défaut : Amical « Ami de la guilde », Honoré « Pilier de la guilde », Révéré « l'Inébranlable », Exalté
  « Légende de {guilde} » (Neutre : pas de titre). Les officiers les renomment dans Administration › Réputation
  (40 caractères au plus, `{guilde}` remplacé par le nom).
- Le joueur choisit dans sa fiche : un des titres débloqués, ou aucun ; par défaut, celui de son palier le plus haut.

### Affichage

- Fiche du joueur (Guilde › Membres › Par joueur) : titre, palier en couleur (comme en jeu : rouge… vert, Exalté
  turquoise), barre « 6 230 / 10 500 », « D'où vient ta réputation » (sources et derniers gains). Sur sa propre fiche :
  le choix du titre.
- Membres › Par joueur : le titre sous le nom et un petit repère du palier.
- Accueil : carte « Réputation » (ton palier, ta barre, paliers récents de la guilde).
- Corrections : sur la fiche, « Corriger la réputation » (officiers) : montant (−5 000 à +5 000), motif obligatoire ;
  dans « D'où vient » comme une ligne « Correction par X : motif » ; au journal de la guilde.

### Données

- Migration 0055 : `reputation_milestones`, `reputation_adjustments` (guilde, joueur, montant, motif, officier, date),
  `groups.rep_titles` (jsonb, titres renommés), `group_members.rep_title` (choix : null = le plus haut, `none`, ou un
  palier).
- Gardées tant que la guilde existe ; effacées avec elle, ou avec le compte du joueur.
- Page Confidentialité : réputation calculée, titres, corrections (montant, motif, auteur), visibles des membres.

### Ce que le patch 2 ajoutera

Hauts faits (points, détectés seuls, dont ceux des résumés Warcraft Logs), leur bonus de réputation (10 × points) et
les annonces en jeu façon Curator (addon 1.7.9).

## Laissé au constructeur

- Mise en page exacte (suivre la maquette, onglet « Réputation ») ; couleurs des paliers lisibles en thème clair.
- Libellés courts des gains.

## Livraison

- Nouveauté n°88, migration 0055, branche `claude/reputation` ; pas d'addon.
