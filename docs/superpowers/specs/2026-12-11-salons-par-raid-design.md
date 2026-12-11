# Un salon Discord par raid — conception

**Statut :** validée par Flo (11/12/2026, « Oui, validée »). Premier patch (Discord), avant le butin des raids (choix de Flo du 11/12).
Maquette : `maquette-salons-par-raid.png` (Claude outputs).

## Pourquoi

Demande de Flo (10/12) : « pour faire plus simple, je veux que lorsqu'on crée un raid sur le site, le bot crée un canal
correspondant sur Discord avec l'invitation dedans. Et supprime les canaux précédents 1 jour plus tard. » Chaque raid a
son espace (annonce, inscriptions, compo, discussion), sans que personne n'ait à ranger.

Il en a profité pour signaler un bug : lier un raid récurrent à un nouveau salon donnait « Code invalide ou expiré ». Le
salon à part des raids récurrents est retiré (choix de Flo), le bug part avec.

## Ce qui existe

- Salon des raids de la guilde (`groups.discord_channel_id`, lié par code + `/forever-lier`) : le bot y publie chaque raid
  à venir (`/internal/discord/outbox`, relevé toutes les quelques secondes) ; le salon effectif d'un raid est
  `EFFECTIVE_CHANNEL` (salon du raid récurrent s'il en a un, sinon celui de la guilde) ; un changement de salon efface
  l'ancienne annonce (`discord_deletions`) et republie.
- Salon à part d'un raid récurrent (`raid_templates.discord_*`, code de liaison, renommage chaque semaine par le bot,
  `channels.ts`, `/internal/discord/channel-names`).
- Le bot sait renommer un salon (droit « Gérer les salons ») ; il ne crée ni ne supprime de salon aujourd'hui.

## Objectifs

1. Réglage de la guilde « Où vont les raids » (Administration › Discord) : **« Un salon pour chaque raid »** ou
   **« Tous dans #raids »** (comme aujourd'hui, par défaut).
2. Activé : pour chaque raid à venir (ponctuel ou récurrent, avec ou sans date), le bot crée un salon à côté du salon des
   raids de la guilde : **même catégorie, mêmes droits** (il recopie les droits du salon de la guilde), nommé
   `<nom-du-raid>-<jour>-<jj-mm>` dans la langue de la guilde (ex. `hyjal-jeudi-11-12`, `onyxia-saturday-13-12` ;
   sans date : `<nom-du-raid>`). Il y pose l'annonce (boutons d'inscription, compo publiée, comme aujourd'hui) et écrit
   une ligne dans le salon de la guilde : « 📅 Nouveau raid : #hyjal-jeudi-11-12 · Hyjal Summit, jeudi 11/12 à 21:00 ».
3. **Suppression** du salon (et de sa ligne dans le salon de la guilde) **24 h après l'heure du raid**, ou dès que le raid
   est supprimé du site. Un raid sans date garde son salon tant qu'il existe.
4. Nom ou date du raid changés : le salon est renommé (le bot réutilise son renommage).
5. Le bot n'a pas le droit (ou la catégorie est pleine, 50 salons) : l'annonce reste dans le salon de la guilde, une
   erreur s'affiche dans Administration › Discord (encadré de la maquette), le bot réessaie toutes les heures.
6. **Retrait du salon à part des raids récurrents** : colonnes, routes, code de liaison, renommage hebdomadaire,
   interface (« Salon à part… », « Changer de salon… », « Revenir au salon de la guilde »).

## Hors du lot

- Pas de salon vocal, pas de fil Discord, pas de rôle créé ; pas de réglage du nom des salons.
- Les sorties donjon, commandes et sondages gardent leurs salons.
- Retail : rien.

## À éviter

- Effacer un salon que le bot n'a pas créé : il ne supprime que les salons dont il a reçu l'identifiant à la création.
- Un raid qui disparaît de Discord parce que la création échoue : en cas d'échec, l'annonce reste dans le salon de la guilde.
- Des salons visibles par des gens qui ne voient pas #raids : droits recopiés de #raids.

## Approches

- **A (retenue) : le bot crée et supprime, au fil de la relève existante.** Le site dit quels raids attendent un salon et
  quels salons sont à supprimer ; le bot agit et renvoie l'identifiant ; le site republie l'annonce dans le nouveau salon
  comme pour tout changement de salon. Même mécanique que les annonces, les commandes et les sondages.
- B : le site crée les salons lui-même par l'API Discord : il lui faudrait la clé du bot, qui ne quitte pas le bot
  aujourd'hui. Écartée.
- C : créer les salons à l'avance sur un calendrier : ne marche pas pour les raids ponctuels. Écartée.

## Décidé par Flo

- Un salon par raid créé par le bot, l'annonce dedans, supprimé un jour après (10/12).
- Le salon à part des raids récurrents est retiré (11/12, « Le retirer »).
- Une ligne dans le salon de la guilde quand un salon est créé (11/12, « Oui, une ligne »).
- Plan des soins : patch suivant, à concevoir à part.

## Mes choix (à corriger si besoin)

- Réglage **coupé par défaut** (les autres guildes ne changent pas) ; Flo l'active pour sa guilde.
- Activé : tous les raids à venir reçoivent leur salon, ceux déjà annoncés compris (leur annonce quitte #raids).
  Coupé : les salons créés sont supprimés tout de suite et les annonces reviennent dans #raids.
- Salon du raid créé à la première relève où le raid est à annoncer (quelques secondes après la création ; un raid
  récurrent quand il est généré, 7 jours avant par défaut).
- Nom : minuscules, accents retirés, tirets, 90 caractères au plus ; jour et date dans la langue de la guilde.
- Délai de suppression fixe : 24 h après l'heure prévue du raid (pas de réglage).
- Migration (0056) : colonnes du salon à part retirées ; leurs annonces mises dans `discord_deletions` pour être
  effacées puis republiées ; les salons eux-mêmes restent sur Discord (créés par les officiers) : Flo les supprime à la main.
- Nouveauté n°90 (premier patch déployé ; le butin des raids prend la n°91).

## Laissé au constructeur

- Noms des colonnes (salon du raid, ligne dans le salon de la guilde, erreur et dernier essai de la guilde) et des routes
  internes ; forme de l'état « à créer / créé / à supprimer ».
- Recopie des droits (catégorie et droits de #raids) avec discord.js ; détection de la catégorie pleine.
- Textes de l'interface, à partir de la maquette ; français correct, anglais traduit.
