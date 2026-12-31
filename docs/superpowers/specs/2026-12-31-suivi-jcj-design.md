# Suivi JcJ de Forever Roster : conception (31/12/2026)

État : **validée par Flo le 31/12/2026**. Maquette : `maquette-jcj-v3.png` (frise).

## Demande et choix de Flo

- Demande : « un addon (FR/EN) qui traque combien de parties : win ou lose : les récompenses de chaque Rank up ».
- À voir en premier : parties avant le prochain rang, récompenses du rang, victoires et défaites, récompenses passées.
- Récompenses : tous les rangs d'un coup, ce qui est déjà acheté, honneur à économiser.
- Par partie : honneur et points de rang, durée et attente, ses scores, avec qui.
- Module de Forever Roster, **onglet masqué d'office** (chacun l'allume dans Options). Raison : cap du 08/12, « gestion de guilde avant tout ».
- Par perso, avec un total.
- Livraison en deux lots : **l'addon, puis le site** (sa fiche ; privé d'office, visible par la guilde si le joueur le coche).
- Style : 1re maquette « moche et trop chargé ». Entre route, bannière et fil des parties : bannière, puis finalement la route « en moins graphique, plus type frise chronologique ».

## Buts

- Une seule page à lire d'un coup d'œil ; le détail au clic ou au survol.
- Aucun texte de jeu écrit à la main quand le jeu le fournit (titres, récompenses, noms des champs de bataille).

Hors sujet pour ce lot : site, classement, conseils de jeu, alerte à l'écran au passage de rang, parties d'avant l'installation (le jeu ne les garde pas).

À éviter : gêner un joueur qui n'a pas allumé l'onglet ; afficher une estimation fausse sans le dire.

## Lot 1 : l'addon

### Page « JcJ » (anglais : « PvP »)

1. Titre du rang ; à droite, choix du perso (ou « Tous mes persos »).
2. Frise des 14 rangs : losange plein = passé, avec sa date si l'addon l'a vu ; plus gros = rang actuel ; vide = à venir. Le trait doré avance vers le rang suivant.
3. Sous la frise, le rang choisi (d'office, le suivant). À venir : récompense, « Encore N parties », « ou N victoires de suite ». Passé : récompense, achetée ou non, date, nombre de parties jouées.
4. Victoires et défaites de la saison, lien « Mes parties ».
5. Honneur à économiser : objets visés, honneur possédé / total, marques manquantes au survol. Sans objet visé : la ligne invite à en choisir un chez le marchand JcJ.

« Tous mes persos » : victoires, défaites et parties additionnées ; pas de frise commune (un rang appartient à un perso).

### « Mes parties »

Bilan par champ de bataille ; liste (résultat, lieu, points, honneur), survol : durée, attente, scores, compagnons ; en bas, bilan avec les compagnons les plus fréquents.

### Règles

- Victoire si `C_PvP.GetActiveMatchWinner()` = `GetBattlefieldArenaFaction()`. Match nul compté à part. Partie quittée avant la fin : « quittée », hors du pourcentage.
- Une reconnexion ou un `/reload` pendant la partie ne crée ni doublon ni partie perdue.
- Points d'une partie = différence du total de points de rang avant et après. Une quête rendue entre-temps n'est pas comptée dans la partie.
- « Encore N parties » = points manquants ÷ moyenne des 20 dernières parties. Sous 5 parties : « environ », avec 100 par victoire et 25 par défaite (chiffres des guides).
- Rang suivant au-delà du plafond de la semaine : « Plafond atteint, suite à la prochaine remise à zéro » remplace l'estimation. Sinon, le plafond n'est pas affiché.
- « Acheté » : objet porté, dans les sacs ou à la banque ; une fois vu, il reste coché.
- Prix : lus chez le marchand JcJ à l'ouverture de sa fenêtre et gardés. Jamais de prix deviné. Avant la première visite : « prix à voir chez le marchand ».
- Fin de partie : une ligne dans le chat (coupable dans Options). Aucune fenêtre ne s'ouvre.
- Nouvelle saison : les anciennes parties restent, rangées par saison.
- Sauvegarde : 1 000 parties détaillées par perso au plus ; au-delà, les totaux restent.

### Vérifié dans le code d'interface de Blizzard (Gethe/wow-ui-source, branche `forever`, 1.60.1.71619)

- Rang : `C_MajorFactions.GetMajorFactionProgressionInfo(2800)` (`renownLevel`, `renownReputationEarned`, `renownLevelThreshold`, `currentWeekProgressiveMaxLevel`, `maxLevel`).
- Total par rang : `C_MajorFactions.GetTotalReputationForRenownLevel(2800, rang)`.
- Récompenses : `C_MajorFactions.GetRenownRewardsForLevel(2800, rang)` (icône et description, dans la langue du client).
- Titres : `PVP_RANK_<n>_<faction>`.
- Fin de partie : `PVP_MATCH_COMPLETE`. Les scores (`C_PvP.GetScoreInfoByPlayerGuid`) sont cachés aux addons pendant la partie : on lit après la fin.

### À vérifier en jeu

Ordre d'arrivée des points et de l'honneur à la fin d'une partie ; scores bien lisibles à ce moment ; numéros d'objets des récompenses ; prix chez Sergeant Ba'sha.

## Approches

1. **Fichiers à part dans Forever Roster (retenue)** : relevé (`Pvp.lua`), page (`PvpUI.lua`). Onglet coupé : le relevé ne tourne pas non plus.
2. Étendre le relevé de raid (`Recorder.lua`) : moins de code, mais mélange le bilan de guilde et des données personnelles.
3. Addon séparé : le plus léger pour la guilde, écarté par Flo.

## Lot 2 : le site (conception à part, après l'essai en jeu)

Parties envoyées avec la synchro habituelle ; bloc sur la fiche du perso ; privé d'office, case « visible par la guilde ». Les parties du lot 1 partiront aussi.

Flo, 31/12 : « sur le site, le PvP s'active dans la Taverne » (à préciser à la conception du lot 2).

## Livraison

Nouvelle fonction, donc nouveau numéro de version : addon 1.13.0. Nouveauté n°108 si toujours libre. Branche `claude/suivi-jcj`. Tests Lua dans le simulateur (victoire, défaite, nul, partie quittée, `/reload`, plafond, français et anglais).
