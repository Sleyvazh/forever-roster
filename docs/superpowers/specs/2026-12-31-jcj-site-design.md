# Suivi JcJ sur le site (lot 2) : conception (01/01/2027)

État : **validée par Flo** (maquette `maquette-jcj-site.png`, « Oui, comme ça » ; choix pris en fenêtre de questions). Suite de `2026-12-31-suivi-jcj-design.md` ; la 1.13.0 a été essayée en jeu (« tout est bon »).

## Choix de Flo

- « Sur le site, le PvP s'active dans la Taverne » : un officier l'ouvre pour la guilde, puis chaque joueur l'active pour lui.
- Le détail est dans Mes persos, onglet JcJ. Privé d'office ; visible par la guilde si le joueur coche.
- Liste des persos visibles dans la Taverne, rangée par rang.
- À l'activation : tout ce que l'addon a noté est envoyé. « Arrêter » efface tout du site ; l'addon garde tout en jeu.

## Règles

- Le JcJ vit dans la Taverne : Taverne coupée, l'onglet JcJ disparaît et rien n'est envoyé ; rien n'est effacé.
- « Fermer pour la guilde » (officier, avec confirmation) : les activations sont retirées et les parties effacées, sauf celles d'un perso suivi par une autre guilde.
- Une partie n'est gardée que pour un perso rangé dans une guilde à la Taverne et au JcJ ouverts, dont le joueur a activé le suivi. Le reste est écarté à la réception.
- Jamais envoyé : le nom des joueurs du groupe. L'honneur possédé et les objets visés restent en jeu aussi.
- Perso sorti de la guilde, joueur parti : ses parties sont effacées à la purge de l'heure. Fiche donnée à un autre joueur : effacées tout de suite.
- 2 000 parties gardées par perso, les plus récentes ; la fiche en montre 200 au plus.

## Échanges avec l'addon (1.14.0)

- Site → jeu (bloc FRG) : `PV;<prénom>:<activé à>,…`, écrite seulement quand le JcJ est ouvert, hors du compte de `END`, comme `U`. L'heure d'activation change à chaque réactivation : l'addon renvoie alors tout.
- Jeu → site (bloc FRC, seulement si l'onglet JcJ de l'addon est allumé et que `PV` cite le perso) :
  - `PR;<saison>;<rang>;<points>;<plafond>;<rang max>;<total par rang, séparés par des virgules>` ;
  - `PU;<saison>;<rang>:<heure>:<parties>,…` ;
  - `PB;<saison>;<quittées>;<carte>:<v>:<d>:<n>,…` et `PM;<carte>;<nom>` ;
  - `PG;<heure>;<saison>;<carte>;<w|l|d|q>;<durée>;<attente>;<points>;<honneur>;<coups fatals>;<morts>;<dégâts>;<soins>;<plafond 0|1>`, une ligne par partie, 200 au plus par bloc, de la plus ancienne à la plus récente ; le reste part aux envois suivants.
- Une partie est repérée par (perso, heure) : la renvoyer ne crée pas de doublon.

## Approches

1. **Parties envoyées par petits paquets, repère gardé par l'addon (retenue).** Réutilise le Ctrl+C et l'accusé de Roster Companion.
2. Tout renvoyer à chaque synchro : simple, mais 60 Ko par perso à chaque fois, au-delà de la limite de l'appli.
3. Seulement les totaux : léger, mais pas de liste des parties.

## Livraison

Addon **1.14.0**, Nouveauté **n°109**, migration **0071**. Branche `claude/jcj-site`, par-dessus `claude/suivi-jcj`.
