# Formats d'échange entre le site et l'addon

L'addon Forever Roster (`addon/ForeverRoster`) n'a pas accès à internet : les données passent par copier-coller.

- **FRR** (site → jeu) : la page d'un raid propose un **Export pour le jeu**, à coller dans l'addon (`/fr compo`), et des macros `/inv`.
- **FRC** (jeu → site) : `/fr export` affiche un texte à coller sur la fiche du perso (**Importer depuis l'addon**).

Ce document fixe ces formats, pour que l'addon et le site évoluent sans se casser.

# FRR, version 1 : compo d'un raid

## Principes

- **Une information par ligne, champs séparés par `;`.** En Lua : `strsplit(";", ligne)`.
- **Aucun `|`**, caractère d'échappement de WoW (liens, couleurs). Le site retire `|`, `;` et les retours à la ligne des noms.
- **Versionné** : la première ligne donne la version. Un addon qui lit une version plus récente qu'il ne connaît doit le dire, pas deviner.
- **Complet** : la dernière ligne donne le nombre de membres. Cela détecte un copier-coller tronqué.

## Lignes

```
FRR;1;<id du raid>;<date unix, 0 si non fixée>;<nom du raid>
M;<nom>;<CLASSE>;<rôle>;<spé>;<groupe>;<place>;<statut>;<source>
…
END;<nombre de lignes M>
```

| Champ | Valeurs |
|---|---|
| `CLASSE` | Jeton de classe du jeu : `WARRIOR`, `PALADIN`, `HUNTER`, `ROGUE`, `PRIEST`, `SHAMAN`, `MAGE`, `WARLOCK`, `DRUID` |
| `rôle` | `Tank`, `Heal`, `DPS`, ou vide |
| `spé` | Intitulé du site (`Feral Bear`, `Holy Heal`…), ou vide |
| `groupe`, `place` | 1–8 et 1–5 pour un perso placé ; `0;0` pour un inscrit pas encore placé |
| `statut` | `present`, `late`, `tentative`, `alt`, `bench`, ou vide (placé sans être inscrit). Les absents ne sont pas exportés. |
| `source` | `site` : perso d'un compte du site (nom en jeu fiable). `discord` : inscription libre, le « nom » est le pseudo Discord. |

Nom de famille : Forever permet d'en ajouter un (« Greta Coulé »), mais le jeu n'utilise que le prénom pour les invitations et `UnitName`. Le site n'exporte donc que le prénom des persos `site`, et l'addon ignore ce qui suit le premier espace.

Ordre : placés par groupe puis par place, puis non placés par nom.

## Exemple

```
FRR;1;4a1e43ea-54e8-4b49-888f-5e19b5754f61;1794513600;Molten Core
M;Tournicoti;DRUID;Tank;Feral Bear;1;1;present;site
M;Givrette;MAGE;DPS;Frost;1;2;late;site
M;Bob;PRIEST;Heal;Holy Heal;0;0;tentative;discord
END;3
```

## Lecture en Lua (esquisse)

```lua
local function ParseFRR(text)
  local raid, members, count = nil, {}, nil
  for line in text:gmatch("[^\r\n]+") do
    local f = { strsplit(";", line) }
    if f[1] == "FRR" then
      if tonumber(f[2]) ~= 1 then return nil, "Version d'export non gérée : " .. tostring(f[2]) end
      raid = { id = f[3], time = tonumber(f[4]), name = f[5] }
    elseif f[1] == "M" then
      members[#members + 1] = { name = f[2], class = f[3], role = f[4], spec = f[5],
        group = tonumber(f[6]), pos = tonumber(f[7]), status = f[8], source = f[9] }
    elseif f[1] == "END" then
      count = tonumber(f[2])
    end
  end
  if not raid or count ~= #members then return nil, "Export incomplet" end
  return raid, members
end
```

Pour placer les joueurs, l'addon utilise `SetRaidSubgroup` / `SwapRaidSubgroup` (hors combat), en comparant `groupe` au sous-groupe actuel de chaque nom.

## Évolutions

Tout ajout se fait **en fin de ligne** ou avec un **nouveau type de ligne**, ignoré par les anciens addons. Tout changement incompatible passe en version 2. Le générateur est `addonExport` dans `packages/game-data/src/addon.ts`, testé dans `time.test.ts`.

## Macros d'invitation

Une macro WoW est limitée à 255 caractères. Le site découpe donc les `/inv Nom` en plusieurs macros, persos placés uniquement.

# Sceau des blocs envoyés au site (addon 1.6.5)

Les blocs que l'addon écrit pour le site (`FRC`, `FRL`, `FRB`) finissent par **`END;<lignes>;<sceau>`** (8/11 : un relevé de guilde retouché à la main avait mis un perso 60). Le sceau : les 16 premiers caractères hexadécimaux du HMAC-SHA256 du bloc, avec la clé `SEAL_KEY` (`packages/game-data/src/seal.ts`, la même dans `addon/ForeverRoster/Format.lua`, `F.Seal`). Le bloc scellé va de l'en-tête à la ligne END réduite à `END;<lignes>` ; chaque ligne sans ses blancs ASCII de début et de fin (espace, tabulation, retours : un collage Windows ne change rien), sans les lignes vides, jointes par `\n`, en UTF-8. La forme stable du relevé (empreinte d'envoi) n'est pas scellée.

- **Site** : `parseCharacterExport`, `parseFRLBlock` et le lecteur des bilans (`raidlog.ts`) refusent le bloc, après les contrôles de version et de longueur : sans sceau, « texte d'un addon ForeverRoster trop ancien (1.6.4 ou avant) : mets l'addon à jour » ; sceau faux, « texte modifié depuis l'addon (retouché à la main, ou abîmé par le copier-coller) ». Rien n'est enregistré pour ce bloc ; les autres blocs du texte passent. Même vérification dans l'aperçu du Ctrl+V (navigateur : SHA-256 en TypeScript, sans dépendance) et à l'envoi de Roster Companion, qui montre la raison et réessaie plus tard. Un bilan s'arrête à sa ligne END : ce qui suit n'en fait pas partie.
- **Ce que le sceau ne fait pas** : la clé est dans le code de l'addon, chez chaque joueur (ce n'est pas un secret). Il arrête une retouche à la main du texte, pas quelqu'un qui lit le code. Deux défenses de plus : l'addon ne scelle que ce que le jeu lui a donné pendant la session (liste, journal et banque de guilde relus depuis la connexion ; XP du perso connecté et ses niveaux jusqu'à `UnitLevel` : une sauvegarde retouchée entre deux sessions ne part pas scellée), et le site prend le niveau d'un membre dans l'observation la plus récente (voir « Ce qu'en fait le site ») : un niveau faux ne tient que jusqu'au relevé suivant.
- **Vecteurs communs** : `seal.test.ts` et `addon/tests/format_test.lua` vérifient les mêmes sceaux ; `addon/tests/sample.frc`, écrit et scellé par le test Lua, est relu par le test du site (`apps/api/test/charexport.test.ts`).

# FRC, version 2 : les persos, du jeu vers le site

L'addon relève chaque perso tout seul (connexion, changement d'équipement, de niveau, de talents ou de métier, fenêtre de métier ouverte, déconnexion) et garde ces relevés dans sa sauvegarde, commune au compte. L'onglet **Synchro** donne un bloc par perso **qui a changé depuis son dernier envoi** (« Tout renvoyer » pour tous) ; Ctrl+C dans ce texte le marque comme envoyé (empreinte du contenu gardée par perso), et le bouton de la minicarte affiche le nombre de persos à envoyer. Sur le site, Ctrl+V hors d'un champ, sur n'importe quelle page, ouvre la mise à jour (fiche retrouvée par le choix précédent, sinon le prénom et la classe, ou créée) ; la fiche d'un perso n'applique que le sien. Un bloc abîmé est signalé sans bloquer les autres. La date de dernière synchro est notée sur chaque fiche.

La version 2 est le format court : listes séparées par des virgules, seulement les talents pris. Le site lit toujours la version 1 (une ligne par objet, patron et talent).

```
FRC;2;<nom>;<royaume>;<CLASSE>;<race>;<niveau>;<faction>;<date unix>;<version de l'addon>;<guid>;<nom complet>
G;<emplacement>:<objet>,<emplacement>:<objet>,…
P;<métier ou compétence>;<rang>;<rang max>
R;<métier>;s<sort>,i<objet>,…
T;<arbre>;<nœud>:<rang>,<nœud>:<rang>,…
S;<groupe>;<raid>;<statut>
V;<groupe>;<raid>;<statut>;<prénom>;<guid>;<clic>
W;<objet patron>;<1 | 0>
K;<objet>:<quantité>,<objet>:<quantité>,…
B;<touche de synchro>
END;<nombre de lignes entre l'en-tête et END>;<sceau (1.6.5)>
```

| Ligne | Contenu |
|---|---|
| en-tête | `CLASSE` : jeton du jeu (`DRUID`…). `race` : jeton du jeu (`Tauren`, `Scourge` pour Undead, `NightElf`…). `nom` : le prénom seul (`UnitName`). |
| en-tête, fin (addon 1.6.2) | `guid` : `UnitGUID("player")` (`Player-<serveur>-<hex>`), vide si le jeu le cache (valeur secrète) ou pour un relevé d'avant 1.6.2 (perso pas reconnecté depuis). `nom complet` : « Prénom Nom » (nom de famille de Forever) : celui de la liste de guilde relevée pour ce GUID (relève de la guilde, FRL) ; sinon celui que donne le jeu (`UnitFullName`, `GetUnitName("player", true)`), gardé seulement s'il commence par le prénom suivi d'un nom de famille ; sinon vide. Un addon plus ancien n'envoie pas ces deux champs : le site lit les deux formes. Le perso repart une fois quand son GUID est connu (il compte dans l'empreinte du perso), pour que le site rapproche les persos d'un même compte. |
| `G` | Objets portés : emplacement du jeu (1 tête, 2 cou, 3 épaules, 15 dos, 5 torse, 9 poignets, 10 mains, 6 taille, 7 jambes, 8 pieds, 11-12 doigts, 13-14 bijoux, 16 main droite, 17 main gauche, 18 distance), identifiant de l'objet. Chemise et tabard ne sont pas exportés. |
| `P` | Compétences du perso, nom tel qu'affiché par le jeu. Le client Forever n'a pas la liste des compétences de Classic : l'addon lit `GetProfessions` s'il existe, et sinon la compétence vue à l'ouverture de chaque fenêtre de métier. Le site reconnaît les métiers en anglais et en français et ignore le reste (armes, langues…). |
| `R` | Patron connu, relevé à l'ouverture des fenêtres de métier : `s` + sort de fabrication, ou `i` + objet fabriqué quand le jeu ne donne que lui. Les fenêtres que le site ne gère pas (ex. Poisons du voleur) sont ignorées et signalées à l'import. |
| `T` | Talents pris (système de talents de Forever, `C_Traits`), par arbre : identifiant du nœud et rang. En version 1 : une ligne par nœud, avec rang max, position, sort, sous-arbre et arbre. |
| `W` | Patron marqué « recherché » en jeu (`1`) ou retiré (`0`) : onglet Patrons ou `/fr cherche <lien>`. Le site retrouve la recette enseignée par l'objet ; un patron déjà connu n'est jamais rétrogradé. |
| `S` | Inscription faite en jeu (onglet Raids, rappel « Tu viens ? ») : identifiant du groupe, du raid, statut (`present`, `late`, `tentative`, `absent` ; depuis l'addon 1.6.6, « Autre » : aussi `alt` et `bench`). Le site l'enregistre pour ce perso ; une ligne par raid, la dernière l'emporte. L'addon envoie la ligne jusqu'à ce que les données du site (FRG) montrent ce statut, ou soient plus récentes que l'accusé de réception, puis l'oublie (1.5.4) : un changement fait ensuite sur le site n'est pas écrasé. |
| `V` | Inscription faite en jeu **par un autre joueur** et transmise par l'officier qui envoie ce bloc (addon 1.6.3, voir « Relais des inscriptions faites en jeu ») : identifiant du groupe, du raid, statut du jeu (`present`, `late`, `tentative`, `absent` ; `alt` et `bench` depuis 1.6.6 : un officier en 1.6.5 les refuse, l'inscription part alors avec l'export du joueur), prénom de celui qui s'est inscrit (1 à 40 caractères, donné par le jeu à l'officier), son GUID (`Player-<serveur>-<hex>`, vide si inconnu) et l'heure de son clic en secondes Unix (heure du serveur de jeu : `GetServerTime()`, sinon `time()`). Écrite par l'addon de l'officier (appli active, option « Transmettre au site les inscriptions de la guilde ») dans le bloc du perso connecté seulement, après les lignes `S` ; 60 au plus par bloc ; comptée par `END` et dans l'empreinte du perso (le bloc repart). Le site la traite comme décrit plus bas (7 contrôles) ; un site plus ancien l'ignore. Ligne `V` en double (même prénom, même raid) : la dernière l'emporte. |
| `K` | Lot G : consommables demandés par les raids chargés (lignes `C` du FRG), comptés dans les sacs et la banque (`GetItemCount`, banque incluse si elle a été ouverte) à la connexion, quand les sacs changent et à l'ouverture de la banque. Le site les garde sur la fiche (onglet Préparation des raids). |
| `B` | Addon 1.6.6 : la touche de synchro rapide du joueur, telle que le jeu l'affiche (`GetBindingText`, ex. `F9`, `Maj-G`), sans codes de couleur ni d'icône ; absente si aucune touche n'est choisie. Hors empreinte (changer de touche ne fait pas repartir le perso) ; dans le bloc de chaque perso. Le site (`syncKey`, 1 à 20 caractères : lettres, chiffres, espace et `+-_.,'()[]`, sinon ignorée) la retient dans le navigateur (`localStorage`, clé `fr-sync-key`) et la montre à l'étape 1 du panneau Synchro et après une synchro réussie. Rien n'est enregistré côté serveur. |

**Ce que le site fait des lignes `V` (addon 1.6.3).** Pour chaque ligne, dans l'ordre, avec l'envoyeur du bloc (le compte relié à l'appli, ou celui qui colle) comme relais (`applyRelayed`, `apps/api/src/lib/addon-import.ts`). Elles sont traitées pour chaque bloc dès que sa partie « inscriptions » est reprise, que le perso porteur soit connu, ignoré ou laissé de côté, et leur résultat s'ajoute à celui du bloc :

1. l'envoyeur est **officier ou propriétaire** de la guilde, sinon refusée ;
2. le raid est un raid de cette guilde, pas passé depuis plus de 24 h ;
3. le perso visé est **rangé dans cette guilde** : par GUID (`characters.guid`), mais seulement si la fiche trouvée porte bien ce prénom (le GUID est déclaré dans le message, il se falsifie : le prénom, lui, vient du jeu) ; sinon par prénom (`sameCharacter`) s'il est seul à le porter dans la guilde (une fiche qui a un autre GUID n'est pas lui) ; deux persos au même prénom sans GUID : refusée ;
4. le perso n'est pas à l'envoyeur ; son joueur est membre de la guilde et a le réglage **`users.game_relay`** activé (défaut : oui, réglage « Mes inscriptions faites en jeu peuvent passer par un officier », Compte et sécurité) ;
5. le clic est au plus à 5 minutes dans le futur et au plus à 7 jours dans le passé ;
6. **gardée** si le joueur a déjà une inscription à ce raid dont `status_at` est postérieur ou égal au clic (le site a le dernier mot), ou qui a déjà ce statut avec ce perso (un même clic ne remplace ni la spé ni la note) ;
7. sinon `signUpSiteUser` (statut du jeu, perso visé) et une ligne du journal de la guilde, `signup_relayed` (`meta` : perso, raid, date du raid, statut ; l'acteur est l'officier) : « Brakka a transmis une inscription faite en jeu · Greta : Peut-être (Onyxia, ven. 14/11) ». Elle figure aussi dans le journal de sécurité du compte de l'officier (« Inscription transmise pour un joueur »).

Rien n'est jamais créé pour un perso inconnu. Le message du bloc est complété : « 2 inscriptions transmises (Greta, Pikou) · 1 gardée · 1 refusée (Kaelys : heure du clic) » (parties à zéro omises). Chaque refus dit le prénom de la ligne et une raison courte : « pas officier » (1), « raid introuvable » ou « raid passé » (2), « perso introuvable », « prénom en double », « GUID en double », « GUID d'un autre perso » ou « GUID différent sur la fiche » (3), « ton perso », « pas membre » ou « relais coupé par le joueur » (4), « heure du clic » (5), « perso sans classe » ou « inscription impossible » (7) ; un même prénom refusé pour la même raison n'est dit qu'une fois ; l'appli accuse réception de ce résultat et l'addon oublie alors les lignes, les refusées comme les autres (les renvoyer ne changerait rien). `POST /api/sync/upload` (appli) et `POST /api/addon/import` (Ctrl+V) : même traitement.

Le générateur est `Format.lua` (`BuildFRC`), le lecteur `parseCharacterExport` dans `packages/game-data/src/charexport.ts` (`relayed`). Le test Lua (`addon/tests/format_test.lua`) écrit `addon/tests/sample.frc`, que le test du site relit : les deux côtés sont vérifiés sur le même texte.

# FRG, version 1 : données des groupes, du site vers le jeu

Sur le site : bouton Synchro (en haut de chaque page), « Copier pour le jeu » (un bloc FRG par groupe, à la suite), ou un seul groupe depuis son onglet **Raids**. En jeu : synchro rapide (raccourci clavier ou clic droit sur le bouton de la minicarte) ou onglet **Synchro** (`/fr synchro`), Ctrl+V : chargé dès que le texte collé est complet. La zone de collage reconnaît aussi l'« Export pour le jeu » d'un raid (FRR, onglet Compo). Plusieurs groupes remplacent ceux déjà chargés ; un seul groupe est ajouté ou mis à jour. Le texte est propre à chaque joueur (il contient ses inscriptions) et se régénère à la demande.

```
FRG;1;<groupe>;<généré le>;<nom du groupe>
R;<raid>;<date>;<nom>;<mon statut>;<mon perso>;<mode de butin>
P;<objet patron>;<recette>;<recherché par>;<connu par>
B;<objet>;<persos qui l'ont en BiS>
S;<raid>;<objet>;<perso>:<bonus SR+>,…
O;<persos des officiers>
C;<raid>;<objet>;<quantité>;<pour>;<nom de l'objet>
F;<raid>;<n° de fiche>;<rencontre>;<PNJ>,<PNJ>;<nom du boss>
T;<raid>;<n° de fiche>;<intitulé>;<persos>;<consigne>
L;<raid>;<persos du conseil>
I;<raid>;<perso>;<Tank | Heal | DPS>;<melee | ranged | caster>
N;<période courte>;<période>;<perso>+<perso>:<nombre>,…
X;<sortie>;<heure>;<donjon>;<titre>;<niv min>;<niv max>;<créateur>;<places>;<tanks>;<heals>;<dps>;<attente>;<note>
Q;<demande>;<prénom du demandeur>;<objet>;<quantité>;<pending | prepared>;<préparée par>
H;<prénoms des banquiers>
Y;<raid>;<prénom>[?]:<statut>:<statut depuis>,<prénom>[?]:<statut>:<statut depuis>,…
W;<prénom>;<m | a>;<spé>;<emplacement>:<objet visé>:<objet porté>:<0 | 1>,…
V;<objet>;<type>;<carte>;<lieu>;<boss ou PNJ>;<métier>
J;<quête>;<type>;<titre>;<donneur>;<récompense>;<échéance>;<places libres>;<places>;<objet>;<quantité>;<objectif>;<niveau min>
K;<quête>;<étape>;<persos du preneur>
M;<persos du groupe>
Z;<keyId>;<signature base64>
END;<nombre de lignes R, P et B>
```

| Ligne | Contenu |
|---|---|
| `R` | Raid à venir (ou commencé depuis moins de 3 h ; ceux sans date à la fin), 15 au plus. Date en secondes Unix (0 : à définir). Mon inscription sur le site et le prénom du perso choisi, vides si je ne suis pas inscrit. |
| `B` | Objet BiS choisi dans la base pour un perso du groupe, pas encore obtenu ni porté : prénoms séparés par des virgules. Infobulle « BiS de », liste des sacs et alerte au butin. |
| `R` (7e champ) | Mode de butin du raid (lot C2) : `journal`, `council` ou `softres`. Ignoré par les addons avant 1.0. |
| `S` | Soft reserve d'un raid : objet réservé et persos qui l'ont réservé, chacun avec son bonus SR+ (0 sans bonus). |
| `O` | Membres du conseil (loot council) : persos joués dans le groupe par le propriétaire et les officiers. |
| `C` | Lot G : consommable demandé pour le raid (onglet Préparation), quantité, et à qui : `all`, `tank`, `heal`, `melee`, `ranged` ou `caster` (DPS lanceurs de sorts). |
| `F`, `T` | Lot G : fiche de boss (attributions) : rencontre du jeu (`ENCOUNTER_START`) et PNJ du boss pour le reconnaître en ciblant, puis une ligne `T` par tâche (intitulé, prénoms, consigne). Les fiches vides ne sont pas envoyées. |
| `L` | Lot G : conseil du butin choisi pour ce raid (persos de ses membres) ; sans `L`, le conseil est celui de la ligne `O`. |
| `I` | Lot G : inscrits qui viennent (ou hésitent), avec le rôle et le type de DPS de leur spé, pour savoir quels consommables chacun doit avoir. Seulement pour les raids qui demandent des consommables. |
| `P` | Patron suivi : identifiant de l'objet « Patron / Plans / Recette » tel qu'il est dans les sacs, nom de la recette, prénoms des persos du groupe qui le **recherchent** puis qui le **connaissent**, séparés par des virgules. Comme l'onglet Artisans, seuls les métiers actuels des persos comptent. |
| `N` | Lot I : objets reçus (spé principale, exclusions et corrections des officiers comprises) sur la période du groupe : libellé court (`saison`, `30 j`, `5 raids`), libellé complet (`depuis le 05/11/2026`…), puis une entrée par joueur (ses persos du groupe joints par `+`, main d'abord, qui partagent le compte) ou par perso, selon le réglage du groupe. Colonne « Reçus » du conseil du butin. |
| `X` | Sortie donjon (addon 1.6.1) : une ligne par sortie **du jour ou de demain** (heure de Paris), non annulée, dont l'heure n'est pas passée depuis plus de 2 h ; une sortie « dès que complet » (heure `0`) reste jusqu'à la fin de son jour. Identifiant de la sortie (même forme que celui d'un raid), heure en secondes Unix (`0` : dès que complet), clé du donjon (`FOREVER_DUNGEONS` de game-data, ou `other` pour « Autre (quête de groupe, élite…) »), nom anglais du donjon ou titre libre, fourchette de niveaux (vide pour `other`), prénom du perso du créateur, places `T/H/D` (ex. `1/1/3`, 5 en tout), inscrits de chaque rôle (prénoms séparés par `,`, dans l'ordre d'arrivée ; un inscrit Discord sans compte s'écrit `@<pseudo>`, sans espace), liste d'attente dans l'ordre (`rôle:prénom`, ex. `Heal:Kaelys,DPS:@vex`), note (80 caractères au plus). Rien de personnel : l'addon reconnaît ses persos dans les listes. Ligne signée comme le reste. |
| `Q` | Demande de retrait à la banque de la guilde (addon 1.6.4), **en cours seulement** (« en attente » ou « préparée » ; les remises, refusées et annulées n'y sont pas) : la plus ancienne d'abord (date de la demande, puis identifiant), **40 au plus** (les 40 plus anciennes). Identifiant de la demande, prénom du demandeur (le main du joueur dans la guilde, sinon son nom sur le site ; prénom seul, nom de famille de Forever retiré), identifiant de l'objet, quantité demandée, étape (`pending` ou `prepared`), prénom de celui qui l'a préparée (vide en attente). Aucun champ ne contient `;`, `|`, `,` ni retour à la ligne (retirés). Aucun champ personnel : la ligne est signée et le même texte sert tous les membres. Une demande sans objet, sans quantité ou sans nom n'est pas écrite. Un site sans banque, ou sans demande en cours, n'écrit pas de ligne `Q`. |
| `H` | Banquiers de la guilde (addon 1.6.4) : prénom du perso main de chaque banquier (« Nommer banquier » sur le site), séparés par `,`, triés, sans doublon ; un banquier sans perso dans la guilde est omis ; **ligne omise** quand il n'y a aucun banquier. Écrite même sans demande en cours (l'addon sait qui est banquier). Aucun champ personnel : signée, la même pour tous. |
| `Y` | Liste des inscrits d'un raid (addon 1.6.3) : une ligne `Y` par ligne `R`, même raid, même ordre, **même vide** (`Y;<raid>;`) : une ligne `Y` présente veut dire « liste connue » ; pas de `Y` (ancien site) : l'addon se comporte comme avant (« inscription inconnue »). Une entrée par inscrit **avec un compte du site** (les invités Discord sans compte n'y sont pas) : `<prénom>:<statut>:<statut depuis>`. Prénom : le perso de l'inscription (`gameName`) ; sans perso (absent), le main du joueur dans la guilde, sinon son premier perso de la guilde ; sans aucun perso : omis. Statut : `present`, `late`, `tentative`, `alt`, `bench` ou `absent`. Statut depuis : heure Unix du dernier **changement de statut** (`raid_signups.status_at`, qui ne bouge pas quand seule la spé ou le perso change). Un prénom porté par des persos de **deux joueurs différents** (tous les persos rangés dans la guilde, comme `M`, et le perso de chaque inscription, même retiré de la guilde depuis) s'écrit `Prénom?` : l'addon ne le prend jamais pour le sien. Ordre d'arrivée (`created_at`, départagé par l'identifiant de l'inscription : même liste à chaque appel). Aucun champ personnel : ligne signée, et le même texte pour tous. Les lignes `Y` d'un bloc font **16 000 octets au plus** en tout (UTF-8, sauts de ligne compris) : elles sont écrites dans l'ordre des raids, et dès que la suivante ferait dépasser, ce raid et les suivants n'ont pas de ligne `Y` (l'addon fait pour eux comme avant la liste), pour que le texte partagé reste sous la limite de 60 000 octets de l'addon. L'addon lit 60 inscrits au plus par raid ; un statut inconnu ou un prénom vide est sauté. |
| `W` | Liste BiS d'un perso joué dans la guilde (addon 1.7.8) : prénom (`gameName`), `m` si c'est le main de son joueur dans la guilde (sinon `a`), spé principale de la fiche, puis une entrée par emplacement qui a un **Objectif BiS** : index de l'emplacement de 0 à 16 dans l'ordre de `GEAR_SLOTS` (0 Tête … 3 Dos … 16 À distance / Relique ; l'addon le range en 1 à 17), objet visé, objet porté d'après le site (`0` : rien), `1` si « BiS obtenu ». Un perso sans objectif n'a pas de ligne. Signée, la même pour tous. |
| `V` | Provenance d'un objet visé par une ligne `W` (addon 1.7.8) : type (`drop`, `quest`, `craft`, `vendor`, `reputation`, `pvp`, `world`, `raid`, `other`), identifiant de carte de l'instance quand on le connaît (`instanceMapId` de game-data, `0` sinon : l'addon compare alors le nom du lieu), lieu (nom anglais), boss ou PNJ, métier. Ordre : correction d'un admin du site, puis table de départ par objet, puis par nom. Seulement pour les objets des lignes `W` écrites. |
| `J`, `K` | Quête de guilde ouverte (disponible ou en cours, addon 1.7.8), les 30 plus récentes : identifiant, type (`collect`, `craft`, `dungeon`, `help`, `other`), titre, prénom du donneur, récompense lisible (« 5 po, Cuir épais ×2 »), échéance en secondes Unix (`0` : aucune), places libres, places, objet demandé et quantité (`0` : objectif en texte), objectif en texte, niveau minimum (`0` : aucun). Puis une ligne `K` par preneur encore actif (`taken`, `turned_in`, `validated`, `paid`) : les prénoms des persos de son joueur joués dans la guilde (l'addon reconnaît le joueur à l'un d'eux). Lecture seule en jeu. Signées, les mêmes pour tous. |

Les lignes `S`, `O`, `C`, `F`, `T`, `L`, `I`, `N`, `X`, `Q`, `H`, `Y`, `W`, `V`, `J` et `K` viennent après les autres (dans cet ordre) et **ne sont pas comptées par `END`** : un addon plus ancien les ignore sans signaler de texte incomplet. `Q` et `H` viennent donc après `X` et avant `Y`, et `Y` avant `W` ; `W`, `V`, `J` et `K` avant `M`. Les lignes `W` et `V` font **24 000 octets au plus** en tout (`MAX_BIS_BYTES`) : les mains d'abord (par prénom), puis les alts ; dès qu'un perso (et les provenances de ses objets pas encore écrites) ne tient plus, la liste s'arrête. `M` (persos du groupe) et `Z` (signature du site) ferment le bloc, juste avant `END`, hors du compte aussi : voir « Partage entre joueurs (signature du site) ». Avec la soft reserve cachée, un membre ne reçoit que ses propres réservations (les officiers les reçoivent toutes) : ce bloc n'est pas signé, il ne se partage pas entre joueurs. L'addon garde le texte de chaque bloc signé (de l'en-tête à `END`) pour le partager ; `M` peut lister plus de 40 persos.

L'addon s'en sert pour :

- **s'inscrire en jeu** : statut choisi par perso, envoyé au site par la ligne `S` du prochain `/fr export` ;
- **les infobulles** : « Recherché par / Connu par » sur l'objet patron, partout (sacs, butin, hôtel des ventes, lien dans le chat) ;
- **les sacs** : liste des patrons suivis présents, avec un bouton **Annoncer** ;
- **le butin** : quand on ramasse un patron suivi ou un BiS recherché, une fenêtre indique qui le recherche, avec **Annoncer au groupe** (message dans le raid ou le groupe, avec le lien de l'objet) ;
- **les sorties donjon** (lignes `X`) : sorties du jour et de demain ; l'inscription se fait sur le site ou sur Discord (pas en jeu en v1) ;
- **mon inscription** (lignes `Y`, addon 1.6.3) : lue dans la liste du site, y compris dans un bloc reçu d'un autre joueur.
- **les demandes de retrait** (lignes `Q` et `H`, addon 1.6.4) : une petite fenêtre à côté de la banque de guilde, pour les officiers et les banquiers ; lecture seule.

Exemple de lignes `X` (le même texte sert aux tests du site, `packages/game-data/src/outings.test.ts`, et de l'addon) :

```
X;0f6c1d2e-0000-4000-8000-000000000001;1792105200;gnomeregan;Gnomeregan;29;38;Pikou;1/1/3;Bramm;Kaelys;Pikou,Tiblou,@mirka;Heal:Brindille;Toutes les quêtes : prenez-les avant d'entrer.
X;0f6c1d2e-0000-4000-8000-000000000002;0;other;Élite de la Vallée;;;Torvin;1/1/3;Torvin;;;;
```

**Ce que l'addon fait des lignes `X` (sorties donjon, addon 1.6.1).** L'addon lit chaque ligne `X` d'un bloc (avant `END` seulement ; hors du compte de `END`, un addon plus ancien l'ignore). Elle fait partie du texte signé, sans champ personnel : un bloc reçu d'un autre joueur apporte les mêmes sorties. Rien n'est envoyé au site ni aux autres joueurs, et il n'y a pas d'inscription en jeu en v1 (site ou Discord) :

- **onglet Sorties** (`/fr sorties`) : sorties du jour et de demain des groupes chargés (heure locale du jeu), « dès que complet » en tête du jour, puis par heure ; places par rôle (« libre » pour une place vide), inscrits, liste d'attente, note, créateur. Une sortie passée depuis plus de 2 h disparaît ; une sortie « dès que complet » reste jusqu'à la fin du lendemain du jour où le bloc a été généré. Mes persos (celui connecté et ceux du compte déjà vus par l'addon) sont reconnus par leur prénom : « ta sortie », « tu viens en DPS », « tu es en attente ». Sans sortie : « Crée-en une ou inscris-toi sur le site ou sur Discord. » ;
- **bandeau**, une fois par sortie (fermé : plus jamais pour elle), 15 min avant l'heure et jusqu'à 1 h après, ou dès qu'elle est complète pour « dès que complet » ; jamais en combat ni pendant une rencontre (caché, il revient après). Chez le **créateur** (un de mes persos) : « Gnomeregan à 21:00, complet », les inscrits (en ligne ou non, d'après la liste de guilde du jeu ; déjà dans mon groupe) et **Inviter les N** : `C_PartyInfo.InviteUnit` pour les inscrits qui sont des persos, pas déjà dans le groupe ni hors ligne, hors combat, seul ou chef du groupe, 5 au plus (pas de passage en raid) ; un `@pseudo` est donné « à inviter à la main ». Le même bouton est dans l'onglet, le jour même. Chez un **inscrit** : **Chuchoter <créateur>** ouvre la saisie d'un chuchotement au créateur, vide (rien n'est envoyé tout seul).

Exemple de lignes `Q` et `H` (celles de `addon/tests/sample.frg`, écrit par `packages/game-data/src/share.test.ts`) :

```
Q;0b5a1c2d-0000-4000-8000-000000000001;Nessa;8170;10;pending;
Q;0b5a1c2d-0000-4000-8000-000000000002;Vex;10940;5;prepared;Kaeldra
H;Gorrak
```

**Ce que l'addon fait des lignes `Q` et `H` (demandes de retrait à la banque, addon 1.6.4).** `Format.ParseFRG` les lit avant `END` seulement (hors de son compte, un addon plus ancien les ignore) : `g.requests = { { id, who, itemId, n, status, by } }` (40 au plus, un identifiant une seule fois ; une ligne sans identifiant, sans objet, sans quantité ou à l'étape inconnue est sautée) et `g.bankers = { prénom, … }`. Elles font partie du texte signé, sans champ personnel : un bloc reçu d'un autre joueur apporte les mêmes demandes. Rien n'est envoyé, ni au site ni aux autres joueurs : on marque « Préparée » ou « Remise » sur le site. `BankRequests.lua` :

- **quand** : à l'ouverture de la banque de guilde (`G.BankOpened`, Guild.lua), si le prénom de l'un de mes persos (`G.MyChars` : celui connecté, ceux du compte déjà vus par l'addon, ceux de mes inscriptions ; comme le relais des inscriptions) est dans la ligne `O` (officiers) ou `H` (banquiers) d'un groupe qui a au moins une ligne `Q`. La ligne `H` ne porte que le perso main du banquier : il ouvre la banque avec n'importe quel perso du compte. Plusieurs groupes : celui qui porte le nom de ma guilde du jeu, sinon le premier par nom. Un simple membre (ni `O` ni `H`), un groupe sans demande en cours, ou des données d'avant 1.6.4 : aucune fenêtre ;
- **la fenêtre** « Demandes de retrait (N) », petite (560 px de large), à droite de la banque, en lecture seule, habillage Forever ou site : une ligne par demande, dans l'ordre reçu. Colonnes : **Qui** (prénom), **Objet** (lien en couleur de qualité : infobulle au survol, Maj+clic dans la saisie du chat), **Qté**, **Onglet** (nom du ou des onglets où l'objet se trouve d'après le relevé de la banque en cours, séparés par une virgule ; « … » tant que les onglets visibles ne sont pas tous lus ; « — » si l'objet n'y est pas, y compris dans un onglet que le rang du joueur ne voit pas), **Étape** (« En attente », « Préparée par X »). Sous le titre : le nom du groupe et l'heure des données du site ; en pied : « Lecture seule : on marque « Préparée » ou « Remise » sur le site. » et **Fermer** ;
- **jamais en combat ni pendant une rencontre** : elle se cache, et revient à la fin si la banque est toujours ouverte ;
- **fermée avec la banque**, ou par le joueur (Fermer, croix, Échap) : elle ne rouvre alors qu'à la prochaine ouverture de la banque, même si les données du site ou le relevé changent entre-temps ;
- **à jour tant que la banque est ouverte** : nouveau relevé d'un onglet (un dépôt, un retrait), nouvelles données du site (la fenêtre se ferme toute seule s'il n'y a plus de demande, et se rouvre à la suivante) ; le nom d'un objet que le jeu ne connaît pas encore est repris à sa réception.

**Ce que l'addon fait des lignes `Y` (liste des inscrits, addon 1.6.3).** `Format.ParseFRG` les lit avant `END` seulement (hors de son compte) : `g.signups[<raid>] = { { name, status, at, dup } }`. La liste est celle du site, la même pour tous : chaque joueur y reconnaît ses persos (`G.MyChars`, prénoms seuls) et en tire son inscription (`G.SiteSignup`) :

- **bloc reçu d'un autre joueur** (partage) : pour chaque raid qui a une liste, mes champs personnels viennent de la liste : une seule entrée à un de mes persos, sans `?` : mon statut (`r.status`), mon perso (`r.char`) et l'heure de mon statut sur le site (`r.siteAt`) ; aucune entrée à moi : pas inscrit (`r.status = nil`, pas « inconnu ») ; une entrée `?` à mon prénom, ou deux entrées à moi : inconnu (`r.unknown`). `g.mineAt` prend la date du bloc quand tous ses raids ont leur liste (mes champs sont alors aussi frais que lui). Un raid sans liste (site plus ancien) : comme avant (mon inscription gardée, un raid nouveau est « inconnu ») ;
- **mes propres données** (collage, Roster Companion) : `r.status` et `r.char` restent ceux de la ligne `R` ; seul `r.siteAt` vient de l'entrée de la liste au prénom de `r.char` ;
- **le site a le dernier mot** : `G.Reconcile` oublie l'inscription faite en jeu si `r.siteAt` existe et `r.siteAt >= s.at` (le site a changé mon statut après mon clic, ou a enregistré ce clic). L'heure du clic (`s.at`) est `GetServerTime()` s'il existe (l'heure du serveur de jeu, comparable à celle du site), sinon `time()`. Les règles d'avant (accusé de réception, données plus récentes que l'envoi) restent ;
- l'onglet **Raids** dit « site : pas d'inscription » quand la liste est là sans aucun de mes persos.

Exemple de lignes `Y` (celles de `addon/tests/sample.frg`, écrit par `packages/game-data/src/share.test.ts`) : `Y;6b3a4f5e-d6c7-48b9-ac9d-8e7f6a5b4c3d;Greta:present:1793996400,Thalwen?:late:1793998200,Brindille:tentative:1793999400` (Thalwen est porté par deux joueurs). Générateur : `signupsLine` et `groupAddonExport` (`packages/game-data/src/addon.ts`, champ `signups` de `GroupExportRaid` ; limite `MAX_SIGNUP_BYTES`), rempli par `groupExport` (`apps/api/src/routes/addon.ts`). L'`ETag` de `GET /api/sync/frg` ne change pas de forme : il change quand une inscription change.



# FRB, versions 1 et 2 : bilan d'un raid (jeu → site)

Pendant un raid prévu sur le site (raid chargé en jeu avec « Copier pour le jeu », heure prévue passée depuis moins de 3 h ou dans moins de 2 h), l'addon relève chaque minute les membres du groupe de raid, et note le butin vu dans le chat (`CHAT_MSG_LOOT`) à partir d'une qualité réglable (épique par défaut), avec le dernier boss vaincu (`ENCOUNTER_END`, 15 min). Le bilan suit les blocs FRC dans l'export de la synchro.

```
FRB;1;<id du raid du site>;<début unix>;<fin unix>;<relevé par>;<nom du raid>
A;<prénom en jeu>;<vu la 1re fois unix>;<vu la dernière fois unix>;<nombre de relevés>
L;<id de l'objet>;<reçu par>;<heure unix>;<boss ou vide>
END;<nombre de lignes A et L>;<sceau (1.6.5)>
```

**Version 2 (lot C2)** : l'en-tête ajoute l'instance (nom renvoyé par le jeu), et `L` la façon dont l'objet a été attribué.

```
FRB;2;<id du raid du site>;<début unix>;<fin unix>;<relevé par>;<nom du raid>;<instance>
L;<id de l'objet>;<reçu par>;<heure unix>;<boss>;<méthode>;<réponse>;<détail>
```

**Lot G (addon 1.0)** : l'addon écrit la version 2. Hors du compte de `END`, l'appel aux consommables lancé en raid :

```
Q;<heure unix>;<lancé par>
K;<prénom>;<objet>:<quantité>,…   (ou « - » : pas de réponse, pas d'addon)
```

**Lot K1 (addon 1.3)** : 9e champ de l'en-tête, `1` si celui qui a relevé est le chef de raid (il a distribué du butin avec l'addon, ou menait le raid au moins la moitié des relevés), `0` sinon. Roster Companion n'envoie tout seul que le bilan du chef ; un envoi automatique d'un autre officier ne remplace pas ce bilan (réponse `kept`). Collé à la main, le dernier bilan remplace toujours le précédent.

Méthode : `council`, `sr`, `roll`, `ml` (maître du butin) ou vide ; réponse au conseil : `bis`, `upgrade`, `off`, `transmo` ou vide ; détail libre (« 3 votes », « jet 87 + 10 »). Le site lit les versions 1 et 2. Chaque bilan alimente aussi le **catalogue de butin** (objet, boss, instance ; aucune donnée de joueur), qui sert à proposer les objets d'un raid en soft reserve : les tables de butin ne sont pas dans les fichiers du jeu.

Sur le site (Ctrl+V n'importe où), le bilan est enregistré sur le raid (un nouveau collage le remplace), seulement par un officier du groupe ou le créateur du raid. Les prénoms sont rapprochés des fiches des membres. Statuts : présent ; en retard (arrivé plus de 10 min après l'heure prévue) ; parti tôt (absent du dernier quart de la soirée, au moins 15 min) ; banc (inscription « banc ») ; inscrit, absent (inscrit présent ou en retard, jamais vu). Un objet reçu qui est l'objectif BiS d'une fiche y est coché « obtenu ».


# FRL, version 1 : relève de la guilde (jeu → site)

**Lu par le site à partir de l'addon 1.6.2 et de Roster Companion 0.3.1** (lot « Guilde ») ; relevé par l'addon depuis 1.6.0. L'addon relève sa guilde en silence et garde le relevé dans sa sauvegarde ; il l'envoie au site avec la synchro (voir « Envoi »), jamais aux autres joueurs. `/fr guilde` montre ce qui a été relevé, quand le relevé a été envoyé, et donne le texte seul (« Copier le relevé »).

Ce que l'addon relève (`addon/ForeverRoster/Guild.lua`, API de Retail 12.1.5 : chaque fonction peut manquer sur le client de Forever, chaque valeur secrète est laissée vide) :

- **Liste de guilde** : `C_GuildInfo.GuildRoster()` 15 s après la connexion, puis au plus toutes les 10 min (et à l'ouverture de `/fr guilde` s'il est temps), lue à `GUILD_ROSTER_UPDATE` (`GetGuildRosterInfo`, `GetGuildRosterLastOnline`, `GetGuildInfo("player")`). Notes d'officier seulement si `C_GuildInfo.CanViewOfficerNote()`.
- **Journal de guilde** : `QueryGuildEventLog()` au même rythme, lu à `GUILD_EVENT_LOG_UPDATE` (`GetGuildEventInfo`).
- **Banque de guilde** : seulement pendant qu'elle est ouverte (`PLAYER_INTERACTION_MANAGER_FRAME_SHOW` avec `Enum.PlayerInteractionType.GuildBanker`, ou `GUILDBANKFRAME_OPENED` sur un client qui le connaît). Chaque onglet visible est demandé à son tour (`QueryGuildBankTab`, lu à `GUILDBANKBAGSLOTS_CHANGED`, sinon tel quel au bout de 3 s), puis son journal et celui de l'or (`QueryGuildBankLog`, lu à `GUILDBANKLOG_UPDATE`). Un dépôt ou un retrait fait banque ouverte est relu ; rien n'est relu une fois la banque fermée. Seul le dernier relevé est gardé.
- **Niveau et XP** du perso connecté (`UnitLevel`, `UnitXP`, `UnitXPMax` à `PLAYER_XP_UPDATE`, au plus une fois par minute, et à la déconnexion) et heure exacte de chaque montée de niveau (`time()` à `PLAYER_LEVEL_UP`), pour chaque perso du compte.
- Jamais en combat ni pendant une rencontre (`ENCOUNTER_START` à `ENCOUNTER_END`) : remis à la fin.

```
FRL;1;<guilde>;<faction>;<liste relevée le unix>;<relevée par>;<notes d'officier 1|0>;<mon rang>;<membres>;<royaume>;<version de l'addon>
M;<nom complet>;<CLASSE>;<niveau>;<rang>;<n° du rang>;<en ligne 1|0>;<hors ligne depuis (heures)>;<note publique>;<note d'officier>;<guid>
J;<journal relevé le unix>;<relevé par>
E;<type>;<joueur 1>;<joueur 2>;<n° du rang>;<il y a (heures)>
B;<banque relevée le unix>;<relevée par>;<or (cuivre)>;<nombre d'onglets>
T;<onglet>;<nom>;<visible 1|0>;<lu 1|0>
I;<onglet>;<case>;<objet>;<quantité>
X;<onglet>;<type>;<qui>;<objet>;<quantité>;<onglet de départ>;<onglet d'arrivée>;<il y a (heures)>
O;<type>;<qui>;<montant (cuivre)>;<il y a (heures)>
P;<perso>;<niveau>;<XP>;<XP du niveau>;<relevée le unix>;<guid>
U;<perso>;<niveau>;<atteint le unix>;<guid>
END;<nombre de lignes entre l'en-tête et END>;<sceau (1.6.5)>
```

| Ligne | Contenu |
|---|---|
| en-tête | Guilde : nom (`GetGuildInfo`), faction (`Horde`, `Alliance`) et royaume (`GetRealmName`) ; sur Forever, une guilde correspond à un couple règles + faction. `relevée par` : prénom du perso qui a relevé la liste ; l'heure de relève (`liste relevée le`) départage deux relevés de la même guilde envoyés par des membres différents (le plus récent l'emporte). `membres` : nombre donné par le jeu (`GetNumGuildMembers`), à comparer au nombre de lignes `M`. Sans liste relevée : `0` et champs vides. |
| `M` | Un membre, triés par nom. **Nom complet** tel que le jeu le renvoie : « Prénom Nom » (nom de famille de Forever ; vérifié sur la bêta, membres hors ligne compris), ou le prénom seul pour un perso sans nom de famille. Les prénoms ne sont pas uniques dans une guilde (un prénom peut même être un article, « Le ») et une guilde mêle plusieurs serveurs : **la clé d'un membre côté site est son GUID** (champ 11, `Player-<serveur>-<hex>`). La clé « prénom en minuscules » de l'addon ne sert qu'à son affichage. Rang : nom et numéro (0 : maître de guilde). Hors ligne depuis : en heures (années, mois de 30 jours, jours et heures donnés par le jeu), `0` en ligne, vide si inconnu. Note d'officier vide si l'en-tête dit `0`. |
| `J`, `E` | Journal de guilde, les plus récents d'abord (100 au plus), noms complets. `type` du jeu : `invite`, `join`, `promote`, `demote`, `remove`, `quit` ; `n° du rang` : le nouveau rang (promotion, rétrogradation). Date approximative : relevé moins « il y a ». |
| `B`, `T` | Dernier relevé de la banque. Onglet que le rang du joueur ne voit pas : `0;0`, jamais demandé ; onglet visible pas encore lu (banque fermée trop tôt) : `1;0`. Lues par le site (voir « Ce qu'en fait le site »). |
| `I` | Objets des onglets lus, une ligne par case occupée (1 à 98). Les mascottes de combat (lien sans `item:`) ne sont pas relevées. |
| `X`, `O` | Journaux des onglets visibles et de l'or, 50 lignes chacun au plus, les plus récents d'abord. `type` du jeu : `deposit`, `withdraw`, `move`, `repair`… ; onglets de départ et d'arrivée pour `move`. |
| `P`, `U` | Persos du compte relevés dans cette guilde (prénom) : dernière XP lue ; heure exacte de chaque niveau atteint depuis l'addon 1.6.0. Dernier champ (1.6.2) : GUID du perso (celui de l'en-tête FRC), qui le rattache à sa ligne `M` et à sa fiche du site ; vide tant que le perso ne s'est pas connecté avec l'addon 1.6.2. |

- Toutes les lignes comptent dans `END`. Chaque partie est facultative : sans journal, sans banque ou sans XP, leurs lignes manquent.
- Échappement comme les autres formats : `;`, `|` et retours à la ligne remplacés par une espace (`F.clean`). Valeur secrète ou illisible : champ vide.
- Forme stable : mêmes lignes, avec les champs qui bougent tout seuls vidés (heures de relève, qui a relevé, mon rang, version de l'addon, en ligne, « il y a » des journaux), la dernière connexion en jours (`(relevé − heures × 3600) / 86400`, arrondi en dessous) et l'XP en dixièmes de niveau. Son empreinte (`F.Hash`) décide d'un nouvel envoi : le relevé ne repart que si elle a changé depuis le dernier envoi.
- Taille : un bloc FRL peut peser jusqu'à **256 Kio** (guilde de 1 000 membres). Roster Companion le lit jusque-là (`MAX_TEXT_FRL` dans `outbox.rs` ; un perso reste limité à 64 Kio) et l'envoie seul s'il ne tient pas dans un lot ordinaire ; un bloc plus gros que ce qu'une requête du site accepte (`MAX_UPLOAD_TEXT` dans `sync.rs` : 250 000 octets, pour un texte de 250 000 caractères et un corps de 256 Kio au plus) n'est pas envoyé : la raison s'affiche dans « Vers le site », nouvel essai dans une heure (ou dès que l'addon en écrit une autre version).
- Sauvegarde : `ForeverRosterDB.guilds["<guilde>-<royaume>-<faction>"]` (`roster`, `events`, `bank` ; envoi : `sentSig`, `sentAt`, `ackSig`) et, pour chaque perso, `ForeverRosterDB.chars[…].guild`, `.xp`, `.levels` (GUID : `.snapshot.header.guid`, relevé avec le perso). Une fiche de guilde qu'aucun perso du compte n'a plus est retirée à la connexion.
- Générateur : `F.BuildFRL` (`addon/ForeverRoster/Format.lua`), testé dans `addon/tests/format_test.lua` ; relève, en-tête FRC et envoi simulés dans `addon/tests/wow_sim.lua` (section 8 quinquies), dont la sauvegarde est relue par Roster Companion (test `roundtrip.rs`, qui vérifie le bloc `frl`).

## Ce qu'en fait le site (lot « Guilde »)

- **Import** : `POST /api/addon/import` (Ctrl+V sur n'importe quelle page) et `POST /api/sync/upload` (Roster Companion) lisent chaque bloc FRL (`parseGuildBlocks`, `packages/game-data/src/guild.ts` ; `apps/api/src/lib/guild-import.ts`). Le Ctrl+V reconnaît un texte qui commence par `FRL;`, ou un bloc FRL placé après des blocs FRC et FRB ; quand il n'y a rien à choisir (chaque perso a sa fiche, pas de bilan), le site applique tout de suite et affiche le résultat.
- **Lien de guilde** : un relevé ne s'applique qu'aux guildes du site liées à cette guilde du jeu (clé `<guilde>-<royaume>-<faction>`). Le premier relevé d'un officier (ou du propriétaire) du site lie la guilde toute seule s'il n'a qu'une guilde Forever sans lien ; sinon la guilde du jeu est proposée dans l'Administration de chacune (gardée 30 jours), où un officier la lie ou la délie (« Délier » efface la liste, le journal, les niveaux et la banque). Un relevé d'une autre guilde du jeu est ignoré.
- **Liste** : tout membre de la guilde du site peut l'envoyer ; la plus récente (heure `liste relevée le` de l'en-tête) l'emporte. Les membres sont rangés par GUID (champ 11) ; un membre absent d'une liste complète est noté parti, et effacé 90 jours après son départ avec ses niveaux et son rattachement.
- **Rattachement des persos à leurs joueurs** (`lib/guild.ts`, `lib/guild-links.ts`) : un lien posé par un officier (« Rattacher à… », un ou plusieurs persos cochés, vers un joueur de la liste ou un membre du site sans perso reconnu) passe avant tout ; puis la fiche du site qui porte le GUID du perso (synchronisée par l'addon) ; puis (8/11) une fiche rangée dans la guilde que la liste retrouve par son nom, comme pour le niveau (`matchFiches`). « Créer sa fiche… » (officier) fait la fiche d'un perso sur le compte d'un membre, avec son GUID ; « Donner la fiche à… » (`lib/fiche-transfer.ts`) la passe sur un autre compte, inscriptions à venir comprises.
- **Notes d'officier** : gardées seulement si l'en-tête dit `1` **et** que l'envoyeur est officier ou propriétaire de la guilde sur le site ; montrées aux officiers seulement. Les notes de guilde suggèrent le main d'un perso (« Alt de X »…), à accepter par un officier.
- **Journal** : arrivées, départs, renvois, promotions et rétrogradations de l'Historique et de l'Accueil (date à l'heure près), effacés au bout de 12 mois.
- **Niveaux** : lignes `P` et `U` (heure exacte, % d'XP) pour les persos rattachés par leur GUID ; sinon le niveau de la liste, daté du jour du relevé (« vers le »). Ils font la Course au 60 et ses annonces Discord.
  - **La plus récente observation fait foi** (8/11, `guild_members.level_at`, migration 0044) : liste (heure de l'en-tête), XP (heure de la ligne `P`) ou montée de niveau (heure de la ligne `U`), même plus basse que le niveau gardé. Avant, le site gardait le plus haut niveau vu : un seul relevé retouché restait à vie. Une liste plus ancienne que l'XP ou la montée déjà lue est prise, sans son niveau ; une montée plus ancienne que le niveau gardé n'en donne que l'heure, jamais au-dessus du niveau du perso.
  - Les niveaux notés au-dessus du niveau d'un membre (corrigé vers le bas) sont effacés à chaque relevé, Course au 60 comprise ; un podium figé qui comptait un 60 effacé est refait (`freezePodium`). Le résultat du relevé le dit (« 1 niveau corrigé »). Les fiches rapprochées suivent (`syncFicheLevels`), et leur `level_synced_at` est effacé quand elles prennent le niveau de la liste.
- **Banque** (`B`, `T`, `I`, `X`, `O` ; lot « Banque », `apps/api/src/lib/guild-bank.ts`) : enregistrée dans la même transaction que le relevé, visible par **tous les membres** de la guilde du site (page Guilde › Banque, `/groups/:id/membres/banque`). Le site la consulte seulement, il ne la modifie pas.
  - **Un dernier relevé lu par onglet** : le contenu d'un onglet lu (`1;1`) remplace le sien s'il est plus récent que son dernier relevé ; un onglet que l'envoyeur ne voit pas (`0;0`) ou pas encore lu (`1;0`) garde le contenu d'avant, et un relevé plus ancien apporte un onglet que le site n'avait jamais lu. Chaque onglet note quand et par qui il a été lu (la page montre les onglets lus plus d'une heure avant le dernier relevé, ou jamais). Les noms d'onglets (`T`) suivent le relevé le plus récent (heure de la ligne `B`) et l'or (`B`) le relevé le plus récent qui le donne ; le nombre d'onglets ne baisse jamais (le jeu n'en retire pas, et l'addon peut en voir 0 avant d'ouvrir la banque) : un relevé qui en voit moins n'en efface aucun. Le compte du site qui a envoyé le relevé est noté, pas affiché.
  - **Journaux** (`X`, `O`) : dédoublonnés comme le journal de guilde (même ligne, « il y a N heures » à 2 h près, la date la plus ancienne gardée) et gardés **12 mois** (purge, page Confidentialité). Une ligne dont la date est impossible ou d'avant 2000, ou dont l'objet dépasse un entier de la base, est sautée ; un montant, un or ou une quantité démesurés ne sont pas gardés.
  - **Bornes** : 8 onglets, 98 cases par onglet, 50 lignes de journal par onglet et 50 lignes d'or par relevé.
  - **Objets** : les cases (`I`) sont montrées avec le nom, la qualité et l'icône du catalogue du site ; un objet absent du catalogue s'affiche « Objet n° <id> » dans un cadre neutre.
  - « Délier » la guilde du jeu efface aussi la banque.
  - **Routes** (membres de la guilde Forever seulement ; une guilde Roster répond 400) :
    - `GET /api/groups/:id/guild/bank` : `{ linked, bank: { at, by, money, moneyAt, tabs: [{ tab, name, at, by, slots: [{ slot, id, n }] }] } | null, objects, lastMoney }` ; `objects` : les objets des cases par identifiant, `lastMoney` : les deux derniers mouvements d'or. Guilde du site pas liée : `linked: false`, `bank: null`.
    - `GET /api/groups/:id/guild/bank/log?kind=items|money&before=<ISO>&beforeId=<id>&limit=50` : `{ moves, money, objects, more }`, le plus récent d'abord, `limit` lignes au plus par page (de 1 à 200, 50 par défaut) ; `more` : il reste des lignes plus anciennes. Le journal du jeu n'est daté qu'à l'heure près, beaucoup de lignes ont la même date : l'ordre est (date, identifiant) décroissant et la page suivante reprend après la dernière ligne reçue, `before` et `beforeId` étant sa date et son identifiant (`before` seul est exclusif ; `beforeId` demande `before`).
    - Types : `GuildBankResponse` et `GuildBankLogResponse` (`packages/game-data/src/bank.ts`, qui donne aussi la disposition de la fenêtre du jeu et les textes des journaux).
- **Réponse** : un résultat par bloc, de clé `frl:<guilde>-<royaume>-<faction>` (champs 3, 10 et 4 de l'en-tête), `kind: "guild"`, avec les guildes du site mises à jour (`groups`).

## Envoi au site (addon 1.6.2, Roster Companion 0.3.1)

Une guilde relevée (fiche de la sauvegarde) part au site quand l'empreinte de sa forme stable a changé depuis son dernier envoi (« Tout renvoyer » : toujours). Depuis 1.6.5, le bloc ne porte que ce que le jeu a donné pendant la session : liste, journal et banque relus depuis la connexion, XP du perso connecté et heures de ses niveaux jusqu'à son niveau actuel (les autres persos du compte envoient les leurs à leur déconnexion) ; un bloc gardé d'un envoi précédent n'est réutilisé que s'il est scellé :

- **Copier-coller** : dans le texte de la synchro (Ctrl+C de l'onglet Synchro et de la synchro rapide), après les blocs FRC et FRB (un site plus ancien ne reconnaît un collage que s'il commence par `FRC;` ou `FRB;`) ; Ctrl+C le marque envoyé. « Copier le relevé » (`/fr guilde`) donne le bloc seul, et son Ctrl+C le marque envoyé aussi. Sur le site : Ctrl+V sur n'importe quelle page.
- **Roster Companion** : un bloc par guilde dans la boîte d'envoi, gardé tel quel (même texte, même `sig`) tant que l'empreinte ne change pas, remplacé sinon :

```lua
{ kind = "frl", key = "frl:<guilde>-<royaume>-<faction>", sig = "<empreinte de la forme stable>", text = "FRL;1;…\nEND;<n>" }
```

  L'appli l'envoie à `POST /api/sync/upload` comme les `frc` (même lot, ou un lot à lui s'il est gros) ; l'accusé de réception (`acks["frl:<guilde>-<royaume>-<faction>"] = <sig>` dans `ForeverRoster_Data`) le marque envoyé (`sentSig`), sans revenir sur une empreinte plus récente notée par un Ctrl+C. Le compte rendu de l'appli le nomme « relevé de la guilde « <guilde> » ».
- **Réponse du site** : un résultat par bloc FRL, de clé `frl:<guilde>-<royaume>-<faction>` (champs 3, 10 et 4 de l'en-tête), avec un statut comme pour les autres blocs (`updated`, `kept`, `ignored`, `refused` : accusé ; `error` : nouvel essai dans une heure). Jamais `unknown` : pour un relevé, l'appli le traite comme une erreur. Un bloc sans résultat attend avant d'être renvoyé (30 s, puis de plus en plus espacé, 15 min au plus).


# Messages entre addons (lot G, addon 1.0)

**File du raid (1.7.3, `Raid.lua`, `RA.queue`)** : chaque message du raid (versions, consommables, butin, conseil) est mis en file et part tout de suite si le jeu le prend. L'addon lit le résultat de `SendAddonMessage` (dernier retour) : `AddonMessageThrottle` (3) ou `ChannelThrottle` (8), nouvel essai 1 s plus tard ; `AddOnMessageLockdown` (11, combat de boss), nouvel essai 3 s plus tard et à `ENCOUNTER_END` / `ADDON_RESTRICTION_STATE_CHANGED` ; `GeneralError` (9), 3 essais ; tout autre refus (destinataire parti, plus de groupe) ou 15 min d'attente : abandonné. L'ordre est gardé. `RA.stats` (`sent`, `retried`, `dropped`) s'affiche dans `/fr partage`. Avant la 1.7.3, un message refusé était perdu.

**Noms des chuchotements (1.7.7)** : sur WoW Forever, chaque perso a un prénom et un nom de famille, sans royaume ; le jeu écrit « Prénom Nom » et joint un perso par « Prénom-Nom », un prénom seul ne le joint pas à coup sûr (relevé dans le code de l'addon Curator, 1.13.1). Les messages gardent les prénoms (affichage, données du site) ; au moment de chuchoter, `RA.WhisperName` retrouve « Prénom-Nom » : nom de famille de l'unité du groupe (`UnitName`, second retour), sinon liste du raid, sinon le dernier nom complet vu dans un message de ce joueur ; à défaut, le prénom. Un nom de famille égal à mon royaume (le jeu le donne parfois à la connexion) ne compte pas. `CR` part au nom brut de celui qui a demandé.

**Accusés de réception du conseil (1.7.7, `RA.SendTracked`, sur le modèle du « fil » de Curator)** : `LA` et `LV` portent un numéro (dernier champ : heure de la machine en millisecondes en base 36, puis 2 caractères au hasard) vers chaque destinataire dont l'addon sait accuser réception (`VR;<version>;a`) ou dont la version n'est pas encore connue (la question des versions part alors). Le destinataire applique le message s'il est plus récent que le dernier lu de cet expéditeur pour la même session et le même type (sinon : doublon ou renvoi en retard, ignoré), puis accuse réception dans tous les cas : `LK;<n°>,<n°>…` sur le canal du groupe, 0,5 s après, plusieurs numéros par message. Sans accusé, renvoi 5, 10, 15 puis 20 s après le départ réel (l'horloge attend tant que le message est dans la file du raid), perdu 20 s après le 5e envoi (70 s). Une version connue sans `a` reçoit le message une fois, sans numéro ; un joueur qui ne répond pas à la question des versions dans les 5 s est compté sans addon. Un nouveau vote remplace celui qui attendait encore ; `LC` ou un groupe quitté : suivi oublié, sans ligne. Une ligne dans le chat à chaque fois : arrivée chez tout le conseil, chez certains (et sans accusé possible pour les autres), ou perdue (si c'est chez le maître du butin : le mot à lui chuchoter). `RA.wire.stats` (`ok`, `lost`) s'affiche dans `/fr partage` (« Accusés du conseil »). Raid d'essai : les joueurs fictifs à jour accusent réception.

Préfixe `FRoster`, champs séparés par « ; », canal du raid (ou du groupe) sauf mention. Rien ne passe par le site.

| Message | Sens | Contenu |
|---|---|---|
| `VQ` / `VR;<version>[;a]` | tous | Qui a l'addon : question à l'arrivée dans un raid (ou « Redemander »), chacun répond avec sa version ; `a` (1.7.7) : accuse réception des réponses et votes du conseil. |
| `CQ;<objets>` | chef → raid | Appel aux consommables ; chacun répond en privé `CR;<objet>:<quantité>,…` (sacs et banque). Clos après 8 s ; résultat gardé avec le bilan (`Q`, `K`). |
| `LO;<session>;<objet>;<nom>` | maître du butin → raid | Objet proposé au conseil : fenêtre de réponse chez chacun. Le nom (1.2, ignoré avant) s'affiche tant que le jeu ne connaît pas encore l'objet. |
| `LA;<session>;<réponse>;<objets portés>;<note>[;<n°>]` | joueur → conseil (privé) | Réponse : `bis`, `upgrade`, `off`, `transmo` ou `pass`. Sans addon : chuchoter « bis », « up », « os » ou « transmo » au maître du butin (aussi en anglais : upgrade, off, offspec, transmog, tmog, pass). |
| `LV;<session>;<candidat>[;<n°>]` | conseil → conseil (privé) | Vote (vide : vote retiré). |
| `LK;<n°>,<n°>…` | conseil → groupe | Accusé de réception de `LA` / `LV` numérotés (1.7.7). |
| `LC;<session>;<gagnant>` | maître du butin → raid | Conseil terminé : les fenêtres de réponse se ferment. |
| `SHV`, `SHQ`, `SHD` | guilde, raid, chuchoté | Partage des données du site entre joueurs (1.6) : voir « Partage entre joueurs (signature du site) ». |
| `SHW` | guilde | Demande à la connexion « qui a les données du site ? » (1.6.3) : même section. |
| `SUP`, `SUA`, `RLY` | guilde, chuchoté | Relais des inscriptions faites en jeu (1.6.3) : voir « Relais des inscriptions faites en jeu ». |

Les jets (soft reserve, MS / OS, jet libre) passent par `/roll` : l'addon du maître du butin lit le message du jeu (`RANDOM_ROLL_RESULT`, dans la langue du client), ne compte que le premier jet de chacun et le bon dé (100, ou 99 en OS), ajoute le bonus SR+ ; en cas d'égalité, seuls les ex æquo relancent.


# Roster Companion (lots K1 à K3, addon 1.3 et 1.4)

L'appli (en option, `apps/companion`) fait la synchro sans copier-coller, avec les mêmes formats. Le jeu écrit la sauvegarde de l'addon à la déconnexion et au `/reload` ; il lit les fichiers d'addon à la connexion, au `/reload`, et au chargement d'un addon chargé à la demande (voir « Actualisation sans /reload »).

**Du jeu vers le site.** À `PLAYER_LOGOUT` (aussi déclenché par `/reload`), l'addon écrit dans sa sauvegarde (`WTF\Account\<compte>\SavedVariables\ForeverRoster.lua`) :

```lua
ForeverRosterDB.outbox = { v = 1, at = <unix>, addon = "1.3.0", blocks = {
  { kind = "frc", key = "Tournicoti-Forever EU", sig = "<empreinte>", text = "FRC;2;…\nEND;7" },
  { kind = "frb", key = "frb:<id du raid>", sig = "<log.updated>", lead = true, text = "FRB;2;…;1\n…\nEND;12" },
  { kind = "frl", key = "frl:Les Lanternes-Forever EU-Horde", sig = "<empreinte de la forme stable>", text = "FRL;1;…\nEND;42" },
} }
```

Seulement ce qui a changé depuis le dernier envoi (comme l'onglet Synchro). L'appli lit ce fichier sans l'exécuter, envoie les blocs à `POST /api/sync/upload` (`{ text, create, ignore, manual }`) et n'envoie tout seul un bloc `frb` que si `lead` est vrai. Un bilan qui n'est pas celui du chef est proposé dans l'appli (« Bilan à envoyer à la main », bouton « Envoyer ») : envoyé avec `manual: true`, il remplace le bilan du site, comme un Ctrl+V. Réponse : un résultat par bloc (`updated`, `created`, `unknown` : perso que le site ne connaît pas, à créer ou ignorer ; `ignored`, `kept`, `refused`, `error`).

**Du site vers le jeu.** `GET /api/sync/frg` donne le même texte que « Copier pour le jeu » (tous les groupes du jeu de l'adresse appelée), avec un `ETag` qui ne change qu'avec les données. L'appli l'écrit, avec les accusés de réception, dans l'addon séparé `ForeverRoster_Data` (`Data.lua`), que l'addon principal lit à `PLAYER_LOGIN` (`## OptionalDeps: ForeverRoster_Data`) :

```lua
ForeverRosterData = { v = 1, at = <unix>, app = "0.1.0",
  frg = "FRG;1;…", frgAt = <unix>,              -- "" : plus aucun groupe
  acks = { ["Tournicoti-Forever EU"] = "<empreinte>", ["frb:<id du raid>"] = "<log.updated>" },
  report = { at = <unix>, items = { "Tournicoti", "bilan de « Vroum Vroum »" } } }
```

- `frg` remplace les groupes chargés, sans message, s'il est plus récent que le dernier chargement (un collage manuel plus récent est gardé) ; groupe par groupe depuis l'addon 1.5.9 : un groupe dont l'addon a déjà une version aussi récente (reçue d'un joueur par le partage) reste, un groupe absent de `frg` disparaît.
- `acks` : le perso est marqué envoyé (`sentSig`), le bilan aussi (`sentAt`) ; le compteur de la minicarte retombe.
- `report` : affiché dans l'onglet Synchro (« Roster Companion s'en occupe »), textes nettoyés des codes du jeu. L'appli est considérée active si `at` date de moins de 3 jours.
- Toutes les chaînes sont écrites par l'appli en chaînes Lua échappées octet par octet (`\\`, `\"`, `\ddd`), jamais en crochets longs.

**Actualisation sans /reload (lot K3, addons 1.4 et 1.5).** L'appli écrit le même `Data.lua` dans 20 copies, `ForeverRoster_Data1` à `ForeverRoster_Data20` (9 avec l'appli 0.1.0), avec `## LoadOnDemand: 1`. Le jeu lit les fichiers d'un addon chargé à la demande au moment où on le charge, mais il ne voit que les fichiers présents à son lancement (vérifié sur le client de Forever : un fichier créé jeu ouvert reste inconnu) ; l'addon ne peut donc pas savoir quand l'appli a du nouveau. Charger la copie suivante (`C_AddOns.LoadAddOn`) remplace `ForeverRosterData`, puis l'addon applique les données comme à la connexion. Chaque copie ne se charge qu'une fois par session : 20 actualisations, puis il faut un `/reload` (qui remet le compte à zéro). Quand l'addon charge une copie (1.5) :

- tout seul, si la dernière actualisation (ou la connexion) date d'au moins 2 minutes : à l'ouverture de sa fenêtre, 30 et 5 minutes avant chaque raid chargé, 15 et 2 minutes avant chaque sortie dont le joueur fait partie (créateur, inscrit ou en attente ; 1.7.6) (vérifié toutes les 30 s), à l'appel (`READY_CHECK`), en entrant dans un groupe de raid ou dans une instance de raid, et au moins toutes les 15 minutes (1.6.3 ; toutes les heures avant : avec 20 copies, 5 h de jeu sans `/reload` au lieu de 20 h). Depuis 1.7.6, des données du site reçues d'un autre joueur (partage) comptent comme une actualisation : les 15 minutes repartent, sans dépenser de copie ; message dans le chat seulement s'il y a du nouveau dans les groupes ;
- les 20 copies utilisées : le jeu n'autorise le rechargement de l'interface qu'après un clic ou une touche du joueur (`C_UI.Reload`, restreint) ; l'addon affiche donc une fenêtre « Recharger / Plus tard », hors combat, au plus une fois par heure (1.5.1, inchangé en 1.6.3 malgré l'actualisation toutes les 15 minutes) ;
- à la demande : « Charger les nouveautés » (onglet Synchro), sa touche (Échap > Options > Raccourcis > AddOns) ou `/fr actualiser` ;
- en combat, l'actualisation attend la fin du combat.

« Synchroniser » (onglet Synchro), sa touche ou `/fr synchroniser` rechargent l'interface (hors combat) : la sauvegarde est écrite (l'appli envoie au site dans les secondes qui suivent) et les données de l'appli rechargées, sans limite. Pendant que le jeu tourne, l'appli relève le site toutes les minutes. Les dossiers sont créés avec `ForeverRoster_Data` : le jeu ne voit un nouveau dossier d'addon qu'après avoir été relancé. Dans la liste des addons du jeu, les copies sont rangées sous l'en-tête repliable « Roster Companion » (`## Category`), « Copie 01 » à « Copie 20 » (appli 0.2.1).

**Fichiers servis par le site** : `/downloads/ForeverRoster.zip` et `/downloads/ForeverRoster.json` (`name`, `file`, `version`, `interface`, `sha256`, `size`), lus par l'appli pour installer ou mettre à jour l'addon.

# Roster : l'addon pour WoW Retail (lot R3)

Addon à part (`addon/Roster`, titre « Roster », sauvegarde `RosterDB`, commande `/roster`), servi par roster.sleyvazh.fr (`/downloads/Roster.zip` et `Roster.json`). Il partage avec Forever Roster la boîte à outils `addon/shared` (fenêtres, listes, habillages, police des titres), copiée dans chaque zip à la construction du site. Interfaces annoncées : `120100, 120105` (12.1.0 et 12.1.5).

Mêmes principes que les formats de Forever (une information par ligne, `;`, aucun `|`, version en tête, `END` qui compte les lignes, ajouts en fin de ligne ou nouveaux types de ligne). Les en-têtes commencent par `RR` : un texte de Roster collé dans Forever Roster (ou l'inverse) est reconnu et refusé avec un message clair, jamais mal lu.

**Noms en jeu** : toujours `Prénom-Royaume`, royaume normalisé comme le jeu (`GetNormalizedRealmName`) : nom du royaume sans espaces, tirets ni points, apostrophes gardées (« Conseil des Ombres » → `ConseildesOmbres`, « Kael'Thas » → `Kael'Thas`). Pour comparer, l'addon et le site ignorent la casse, les accents, les apostrophes, les espaces, les tirets et les points du royaume (le premier tiret sépare le prénom du royaume). Le site génère ces noms avec `normalizedRealm()` et `fullName()` (`packages/game-data/src/roster-addon.ts`), l'addon avec `ns.Format.FullName` (`addon/Roster/Format.lua`).

**Classes** : jetons du jeu `WARRIOR`, `PALADIN`, `HUNTER`, `ROGUE`, `PRIEST`, `DEATHKNIGHT`, `SHAMAN`, `MAGE`, `WARLOCK`, `MONK`, `DRUID`, `DEMONHUNTER`, `EVOKER`. **Spés** : clé anglaise du site (`Beast Mastery`, `Devourer`…). **Difficultés** : `normal`, `heroic`, `mythic`.

## RRG, version 1 : données des groupes (site → jeu)

« Copier pour le jeu » sur Roster (bouton Synchro de la barre du haut), collé dans l'onglet Synchro de l'addon (ou sa synchro rapide). Un bloc par groupe de WoW Retail, à la suite.

```
RRG;1;<groupe>;<généré le unix>;<nom du groupe>
R;<raid>;<date unix, 0 : à définir>;<nom>;<difficulté>;<effectif>;<mon statut>;<mon perso Prénom-Royaume>;<mode de butin>
END;<nombre de lignes R>
```

Mêmes raids que FRG (à venir ou commencés depuis moins de 3 h, puis sans date ; 15 au plus). `mon statut` et `mon perso` vides si je ne suis pas inscrit. Mode de butin sur Roster : `journal` (le butin est seulement noté) ou `council` (distribution par Roster : conseil, jets). **Pas de soft reserve sur Roster** (choix de Flo, 07/10).

**Lot R3b (addon 0.2)**, après les `R`, hors du compte de `END` (un addon 0.1 les ignore) :

```
O;<persos des officiers et du propriétaire, Prénom-Royaume, séparés par des virgules>
L;<raid>;<persos du conseil choisis pour ce raid, Prénom-Royaume, virgules>
N;<période courte>;<période>;<perso>+<perso>:<nombre>,…
```

- `O` : conseil du butin par défaut (persos joués dans le groupe par le propriétaire et les officiers).
- `L` : conseil choisi pour ce raid sur le site (onglet Butin du raid) ; sans `L`, le conseil est celui de `O`. Depuis l'addon 0.4.1, `L` et `O` passent après le conseil défini en jeu quand il a été réglé, et après celui que le chef de butin envoie au raid (`MC`) : voir « Conseil défini en jeu » plus bas.
- `N` : objets reçus sur la période du groupe (colonne « Reçus » du conseil), comme FRG : libellé court (`saison`, `30 j`, `5 raids`), libellé complet, puis une entrée par joueur (ses persos du groupe joints par `+`, main d'abord) ou par perso. Même règle que la colonne « Reçus » du site (`lootSkipReason`) : tout compte sauf une réponse Off-spec ou Transmo, un jet OS ou libre, un objet gardé par le chef de butin (`ml`, détail « gardé ») et ce qu'un officier exclut. Un objet donné directement par le chef de butin (`ml`) compte. L'addon y ajoute les objets de ce soir (bilan en cours), même règle, sans ceux que le chef de butin n'a pas encore distribués.

**Retours du raid de test (addon 0.3, 09/10)** : détail des objets reçus, juste après `N`, hors du compte de `END` (un addon 0.2 l'ignore) :

```
D;<perso>+<perso>:<BiS>:<Upgrade>:<jets MS>,…
```

- `D` : mêmes entrées que `N`, dans le même ordre et avec les mêmes noms, sur la même période. Trois nombres (choix de Flo, « BiS · Upgrade · Jets MS ») : conseil `bis` ; conseil `upgrade` (et le « Spé 1 » d'un historique importé) ; jet dont le détail commence par `MS`. Les autres objets qui comptent (donné directement par le chef de butin, objet seulement noté, conseil sans réponse, correction sans catégorie) sont dans le total `N` seulement : total ≥ BiS + Upgrade + MS. Un objet qui ne compte pas (`lootSkipReason`) ou qu'un officier exclut n'est dans aucun nombre. Le site omet les entrées à 0:0:0, et la ligne `D` entière quand toutes le sont : une entrée de `N` absente de `D` vaut 0:0:0.
- Corrections du compte (lot I) : une correction peut avoir une catégorie (`bis`, `upgrade`, `ms`, ou aucune ; `kind` de `POST /api/groups/:id/loot-corrections`, colonne `loot_corrections.kind`, migration 0033) ; l'import d'un historique crée une correction BiS (« Historique Season 2 : 3 BiS ») et une correction Upgrade (« Historique Season 2 : 4 Spé 1 ») par joueur, aucune pour une catégorie à 0.
- Exemple (`addon/tests/sample.rrg`) : `N;saison;depuis le 05/10/2026;Kaeldra-Hyjal+Vex-Kael'Thas:3,Tharok-ConseildesOmbres:2,Brumelune-Ysondre:0` puis `D;Kaeldra-Hyjal+Vex-Kael'Thas:1:1:1,Tharok-ConseildesOmbres:1:0:0` (Tharok a aussi un objet sans catégorie ; Brumelune, à 0:0:0, n'est pas dans `D`).

Ordre : `O`, puis un `L` par raid (dans l'ordre des `R`), puis `N`, puis `D`, puis `M` et `Z` (partage entre joueurs, voir « Partage entre joueurs (signature du site) »). Lignes vides omises (pas de `O` sans officier, pas de `L` si aucun membre du conseil choisi n'a de perso dans le groupe : l'addon prend alors `O`).

## RRR, version 1 : compo d'un raid (site → jeu)

« Export pour le jeu » de l'onglet Compo d'un raid de Roster, collé dans l'onglet Synchro (ou Compo) de l'addon.

```
RRR;1;<raid>;<date unix, 0 si non fixée>;<nom du raid>;<difficulté>;<effectif>
M;<Prénom-Royaume>;<CLASSE>;<rôle>;<spé>;<groupe>;<place>;<statut>;<source>
END;<nombre de lignes M>
```

Comme FRR : `rôle` `Tank`, `Heal`, `DPS` ou vide ; `groupe` 1–8 et `place` 1–5 (`0;0` : inscrit pas encore placé) ; `statut` `present`, `late`, `tentative`, `alt`, `bench` ou vide ; `source` `site` ou `discord` (pour `discord`, le nom est le pseudo Discord, à inviter à la main). Ordre : placés par groupe et place, puis non placés par nom. Les macros d'invitation du site utilisent `/inv Prénom-Royaume`.

## RRB, version 1 : bilan d'un raid (jeu → site)

Relevé par l'addon pendant un raid chargé (même fenêtre que FRB : heure prévue passée depuis moins de 3 h, ou dans moins de 2 h ; un relevé commencé continue tant que le joueur reste dans le groupe de raid, jusqu'à 6 h après l'heure prévue). Il part avec la synchro rapide (onglet Synchro), collé sur Roster (Ctrl+V n'importe où), enregistré par un officier du groupe ou le créateur du raid.

```
RRB;1;<raid>;<début unix>;<fin unix>;<relevé par Prénom-Royaume>;<nom du raid>;<instance>;<chef 1|0>;<difficulté du jeu>
A;<Prénom-Royaume>;<vu la 1re fois unix>;<vu la dernière fois unix>;<nombre de relevés>
L;<objet>;<reçu par Prénom-Royaume>;<heure unix>;<boss>;<méthode>;<réponse>;<détail>;<nom de l'objet>
E;<rencontre>;<nom du boss>;<heure de fin unix>;<1 vaincu | 0 échec>
END;<nombre de lignes A, L et E>
```

- `A` : présence, un relevé par minute (comme FRB).
- `L` : objet vu dans le chat (« … reçoit le butin », `CHAT_MSG_LOOT`, plus secret depuis 12.0.7) à partir de la qualité réglée dans l'addon (épique par défaut), équipement seulement depuis 0.3.1 (armes, armures, jetons : pas les composants comme les Étincelles, ni consommables, gemmes, recettes, montures, mascottes) ; chaque attribution du chef de butin est notée même si le relevé était en pause au moment du clic (/reload…), et rattrapée avant l'export ; nom de l'objet tel que le lien le montre (le site n'a pas la base des objets de Retail). En R3a `méthode`, `réponse` et `détail` sont vides (butin de groupe du jeu). **R3b** : pour un objet distribué par Roster, `reçu par` est le gagnant (pas le chef de butin qui l'a ramassé) ; `méthode` : `council` (conseil), `roll` (jets MS / OS ou jet libre), `ml` (donné directement par le chef de butin, ou gardé : détail « gardé ») ; `réponse` (conseil) : `bis`, `upgrade`, `off`, `transmo` ; `détail` comme Forever (le compte des objets reçus en dépend) : « 3 votes » (conseil), « MS 87 », « OS 54 », « jet 54 » (jet libre), « gardé » ; un jet OS ou libre, une réponse Off-spec ou Transmo et un objet gardé ne comptent pas dans « Reçus ». Un objet ramassé par le chef de butin et pas encore distribué reste à son nom, sans méthode.
- `E` : chaque fin de rencontre (`ENCOUNTER_END`) : identifiant de la rencontre, nom du boss, heure, vaincu ou non.
- `chef` : 1 si celui qui a relevé menait le raid au moins la moitié des relevés, **ou** s'il a distribué du butin avec Roster (R3b, comme le bilan du maître du butin sur Forever Roster). Les autres relevés apprennent les gagnants par `LW` : le bilan du chef de raid les a aussi.
- `difficulté du jeu` : `normal`, `heroic`, `mythic` (d'après l'instance), vide si inconnue.

## Messages entre addons Roster

Préfixe `RosterRT`, champs séparés par `;`, canal du raid (ou du groupe ; `INSTANCE_CHAT` pour un groupe formé par la recherche de groupe). Pendant une rencontre de boss, le jeu bloque les messages d'addon (`SendAddonMessage` renvoie `AddOnMessageLockdown`, 12.0) : ils attendent dans une file et partent à la fin du combat, quand le jeu lève la restriction (`ADDON_RESTRICTION_STATE_CHANGED`), ou au nouvel essai suivant, au rythme permis (10 messages d'affilée par préfixe, puis 1 par seconde).

| Message | Sens | Contenu |
|---|---|---|
| `VQ` / `VR;<version>` | tous | Qui a l'addon : question à l'arrivée dans un raid (ou « Redemander »), chacun répond avec sa version. Ceux qui ne répondent pas sont signalés au chef de raid, qui peut leur chuchoter d'un clic d'installer l'addon Roster (le nom seulement, sans lien). |
| `ML;<1 \| 0>;<chef de butin Prénom-Royaume>` | chef de raid ou chef de butin → raid | R3b : distribution par Roster activée (1) ou non (0), et qui est le chef de butin. Envoyé quand ça change, quand quelqu'un rejoint le raid (au plus toutes les 10 s) et en réponse à `MQ`. |
| `MQ` | joueur → raid | R3b : demande l'état de la distribution (arrivée dans le raid, `/reload`). **0.4.1** : le chef de butin répond aussi par `MC`. |
| `MC;<id>;<partie>/<parties>;<Prénom-Royaume>,…` | chef de butin → raid | **0.4.1 (R4b)** : conseil de ce soir (voir « Conseil défini en jeu »). |
| `LR;<objet>` | chef de butin → raid | R3b : le chef de butin a un jet du butin de groupe pour cet objet (`START_LOOT_ROLL`) et l'a pris (Besoin, sinon Transmo, sinon Cupidité) : les addons des autres passent cet objet. |
| `LO;<session>;<item:…>;<nom>` | chef de butin → raid | R3b : objet proposé au conseil (lien d'objet sans couleurs, avec ses bonus : niveau d'objet juste) : fenêtre de réponse chez chacun. Le nom (affiché tant que le jeu ne connaît pas l'objet) est coupé pour que le message tienne en 250 octets. |
| `LA;<session>;<réponse>;<objets portés>;<note>[;<joueur>[;r]][;<total>;<BiS>;<Upgrade>;<jets MS>;<main>]` | joueur → chef de butin et conseil (chuchoté) | R3b : `bis`, `upgrade`, `off`, `transmo` ou `pass` ; objets portés sur cet emplacement `objet:niveau` (deux au plus, séparés par des virgules) ; note libre (60 caractères). Le conseil connu du joueur vient des données du site (depuis 0.4.1 : du `MC` du chef de butin, sinon du conseil défini en jeu) : sans rien de tout cela, la réponse ne part qu'au chef de butin. Relais du chef de butin (6e champ : le joueur `Prénom-Royaume`, accepté seulement du chef de butin) : réponse chuchotée par un joueur sans l'addon (« bis », « up », « os », « transmo » ou « passe », et depuis 0.3.2 leurs équivalents anglais : upgrade, off, offspec, off-spec, transmog, tmog, pass ; chuchoté au conseil, note vide) ; depuis 0.2.1, chaque réponse reçue de l'addon d'un joueur est renvoyée **au raid** avec un 7e champ `r` (note et objets portés gardés) : seuls les membres du conseil, qui ont ce conseil, la gardent. **0.4 (R4a)** : champs 8 à 12, les nombres du chef de butin pour ce joueur (voir « Historique durable » ci-dessous). |
| `LV;<session>;<candidat>` | conseil → conseil et chef de butin (chuchoté) | R3b : vote (vide : vote retiré). |
| `LC;<session>;<gagnant>` | chef de butin → raid | R3b : conseil terminé, les fenêtres de réponse se ferment. |
| `LW;<clé>;<objet>;<gagnant>;<méthode>;<réponse>;<détail>[;<id>;<v>;<niveau>]` | chef de butin → raid | R3b : objet attribué (clé : l'objet chez le chef de butin ; méthode, réponse et détail comme la ligne `L` du RRB). Les autres addons qui relèvent le raid notent le gagnant dans leur bilan : le bilan du chef de raid et celui du chef de butin concordent. **0.4 (R4a)** : identifiant et version de l'entrée de l'historique, niveau de l'objet ; chaque addon qui le reçoit crée la même entrée dans son historique. |
| `RS;<objet>;<msos \| free>` | chef de butin → raid | R3b : jets ouverts pour cet objet (MS : `/roll 100`, OS : `/roll 99` ; libre : `/roll 100`) ; les jets sont lus dans le chat (`RANDOM_ROLL_RESULT`), le premier de chacun compte, égalité : seuls les ex æquo relancent, sur « Relancer » du chef de butin (annoncé dans le raid, pas de nouveau `RS`). |

**Retours du raid de test (addon 0.3, 09/10).**
- **Objets portables** : chacun ne peut répondre BiS, Upgrade ou Off-spec qu'à un objet qu'il peut porter ; sinon seulement Transmo (et Passer). Armure (tête, épaules, torse, taille, jambes, pieds, poignets, mains) : le type exact de la classe (tissu : mage, prêtre, démoniste ; cuir : chasseur de démons, druide, moine, voleur ; mailles : évocateur, chasseur, chaman ; plaques : chevalier de la mort, paladin, guerrier). Le reste (armes, boucliers, objets tenus en main gauche, jetons réservés à certaines classes) : d'après l'infobulle du jeu (une ligne en rouge = pas pour toi). Le chef de butin applique la règle de l'armure aux réponses chuchotées (sans l'addon) : BiS, Upgrade ou Off-spec sur une armure d'un autre type devient Transmo.
- **Tout au conseil** : le chef de butin peut proposer d'un coup tous les objets à distribuer (un `LO` par objet). Une seule annonce numérote les objets (« 1 [A], 2 [B]… ») ; sans l'addon, on chuchote la réponse suivie du numéro (« bis 2 ») ; une réponse sans numéro ne vaut que s'il n'y a qu'un conseil ouvert (sinon le chef de butin rappelle la forme en chuchotant). Fenêtres de réponse et du conseil : on passe d'un objet à l'autre (bande d'objets en haut).
- **Échange** : dès qu'une fenêtre d'échange s'ouvre avec un joueur à qui des objets sont attribués (qu'il l'ait ouverte ou que le chef de butin ait cliqué « Échanger »), l'addon du chef de butin y pose ces objets (6 au plus). « Échanger » sans fenêtre au bout de quelques secondes : le message d'erreur du jeu s'il y en a un, sinon la marche à suivre (le gagnant ouvre l'échange, l'objet sera posé tout seul).

**Retours du raid du 11/10/2026 (Roster).** Pas de BiS, Upgrade ni Off-spec sur une arme que la classe ne peut pas équiper (Transmo et Passer seulement) : la règle de l'armure s'étend aux armes (sous-classe d'arme du jeu), aux boucliers et aux objets tenus en main gauche, chez le joueur (avant l'infobulle), chez le chef de butin (réponses chuchotées : devenues Transmo) et au conseil (réponse grisée, « ne peut pas le porter »). Règles de Retail (Midnight 12.x, sources dans `addon/Roster/Loot.lua`) :

| Classe | Armes, bouclier, main gauche |
|---|---|
| Chevalier de la mort | haches, masses et épées (une et deux mains), armes d'hast |
| Chasseur de démons | haches et épées à une main, glaives de guerre, armes de pugilat, dagues (12.1) ; main gauche : sans avis |
| Druide | masses (une et deux mains), armes d'hast, bâtons, armes de pugilat, dagues, main gauche |
| Évocateur | haches, masses et épées (une et deux mains), bâtons, armes de pugilat, dagues, main gauche |
| Chasseur | haches et épées (une et deux mains), armes d'hast, bâtons, armes de pugilat, dagues, arcs, armes à feu, arbalètes |
| Mage, démoniste | épées à une main, bâtons, dagues, baguettes, main gauche |
| Moine | haches, masses et épées à une main, armes d'hast, bâtons, armes de pugilat, main gauche |
| Paladin | haches, masses et épées (une et deux mains), armes d'hast, bouclier, main gauche |
| Prêtre | masses à une main, bâtons, dagues, baguettes, main gauche |
| Voleur | haches, masses et épées à une main, armes de pugilat, dagues ; arcs, armes à feu, arbalètes : sans avis |
| Chaman | haches et masses (une et deux mains), bâtons, armes de pugilat, dagues, bouclier, main gauche |
| Guerrier | haches, masses et épées (une et deux mains), armes d'hast, bâtons, armes de pugilat, dagues, bouclier ; arcs, armes à feu, arbalètes : sans avis |

Tout autre type est refusé ; « sans avis » (pas sûr), cannes à pêche et types disparus : rien n'est refusé (chez le joueur, l'infobulle du jeu décide).

**Distribution par Roster (R3b), comme RCLootCouncil.** Le chef de butin est le chef de raid, sauf s'il en désigne un autre (onglet En raid). Il active « Distribution par Roster » pour le raid (activée d'office quand le raid chargé est en mode `council` sur le site). Alors, à chaque jet du butin de groupe, l'addon de chacun attend le `LR` du chef de butin pour cet objet (20 s au plus) puis passe (`RollOnLoot`, passer) ; sans `LR` (chef de butin pas éligible à ce butin…), il ne passe pas et le dit au joueur. Chacun peut couper le passer automatique pour lui (Options, `RosterDB.autoPass = false`). Le chef de butin reçoit les objets, décide entre les pulls (conseil, jets MS / OS, jet libre, garder), puis échange l'objet au gagnant tant que le jeu le permet (2 h, joueurs présents au moment du butin ; minuteur lu dans l'infobulle de l'objet). À chaque attribution (un clic), l'addon l'annonce dans le canal du raid (« Brumelune reçoit [Objet] (conseil : BiS) ») **et** le chuchote au gagnant (« Tu reçois [Objet] : passe me voir pour l'échange »), choix de Flo. Les joueurs sans l'addon qui gagnent un objet au butin de groupe (ils n'ont pas passé) sont signalés au chef de butin, qui peut leur chuchoter de garder l'objet pour l'échange.

**Historique durable (lot R4a, addon 0.4.0).** Étude « Roster autonome » (§5.2, §5.4, §5.7) : l'addon garde lui-même tout ce que Roster distribue, sans raid du site et sans limite de durée (sauvegarde `RosterDB.hist`, `addon/Roster/History.lua`) ; le site n'est plus indispensable pour les compteurs du conseil.

- **Entrées** : une par objet attribué (conseil, jets, choix du chef de butin), gardé (« gardé », ne compte pas) ou gagné au butin de groupe par un joueur qui n'a pas passé (noté chez le chef de butin, détail « butin de groupe », compte sans catégorie comme un objet seulement noté). Identifiant `<node>-<heure base 36>-<n>` (`node` : 5 caractères base 36 tirés au premier lancement de l'addon, un par installation) ; version `v` (heure du serveur, `GetServerTime`) et auteur `by` ; `seq` : horloge locale, +1 à chaque changement fait ici ou reçu (synchro entre officiers à venir). La version la plus récente gagne (`v`, puis `by`, puis une somme du contenu) : un même LW reçu deux fois ne change rien, une attribution refaite (nouveau gagnant) remplace l'ancienne partout. Une suppression sera une tombe (`del`), jamais un retrait. Catégorie `cat` : `bis`, `up` (Upgrade), `ms` (jet MS), `other` (compte, dans le total seulement), absente : ne compte pas (même règle que `lootSkipReason`).
- **Soirées** : relevées dès que le joueur est dans un groupe de raid, dans une instance de raid (`GetInstanceInfo`), distribution par Roster active, sans raid du site ; une soirée par instance et difficulté, reprise après un `/reload` (moins de 4 h sans relevé) : présence chaque minute (`Prénom-Royaume` → première fois, dernière fois, relevés), boss (`ENCOUNTER_END` : rencontre, nom, heure, vaincu ou non), chef de butin.
- **`LW` (champs 8 à 10)** : `LW;<clé>;<objet>;<gagnant>;<méthode>;<réponse>;<détail>;<id>;<v>;<niveau>`, par exemple `LW;1794513000-242394-3;242394;Brumelune-Ysondre;council;bis;3 votes;k3f9q-tm1a0x-1n;1794520000;639`. Un addon 0.3 ne lit que les 7 premiers champs. Un LW sans identifiant (chef de butin en 0.3) donne l'identifiant `lw-<somme djb2 (modulo 2³², en base 36) de « <nom du chef de butin, en minuscules, sans accents ni apostrophes>;<clé de l'objet> »>`, le même chez tous, et le même que celui que le chef de butin donne à ses attributions d'avant la 0.4 en passant en 0.4.
- **`LA` (champs 8 à 12)** : à chaque réponse qu'il relaie (relais au raid `r`, réponse chuchotée relayée au conseil avec un 7e champ vide, ou sa propre réponse avec les champs 6 et 7 vides), le chef de butin joint ses nombres pour ce joueur : `<total>;<BiS>;<Upgrade>;<jets MS>;<main si alt>` (main : lot R4c, vide pour l'instant), ou `-;;;;` s'il n'a ni données du site ni historique. Exemple : `LA;5128830;bis;242111:636;BiS pour moi;Tharok-Hyjal;r;4;2;1;0;`. Seuls ceux du chef de butin sont pris : le conseil voit **ses** nombres (les mêmes pour tous, sans site ni synchro) ; avec `-`, chacun voit les siens et la fenêtre du conseil le dit (« comptes : aucun historique chez Tharok »). Un addon 0.3 ignore ces champs (le 7e reste `r` ou vide).
- **« Reçus » pendant la transition** : tant que des données du site sont chargées (`N`, `D` du groupe du raid en cours, sinon du seul groupe chargé qui en a), compte = celui du site **plus** les entrées de l'historique postérieures à la date de génération du bloc RRG (`RRG;1;<groupe>;<généré le>`), sans double compte ; sans données du site, l'historique seul. Le butin des alts compte pour la personne (choix de Flo) : les persos d'une même entrée `N` comptent ensemble ; les liens main / alts viendront avec le lot R4c.
- Rien ne change pour le site dans ce lot : le bilan RRB est toujours relevé pendant un raid du site ; l'envoi de l'historique au site (bloc RRH) viendra avec le lot R4f.

**Conseil défini en jeu (lot R4b, addon 0.4.1).** Étude « Roster autonome » (§5.3, §5.11) : le conseil du butin vient de la guilde, sans le site (`addon/Roster/Council.lua`).

- **Membres** : les membres de la guilde d'un rang 1 à N (rang 1 : maître de guilde ; « rang minimal » N, 2 par défaut), plus les noms ajoutés à la main (de la guilde ou non), moins les noms retirés à la main. Calcul en continu sur la liste de guilde (`GetGuildRosterInfo`, rang `rankIndex + 1` ; noms des rangs : `GuildControlGetRankName`) : un officier promu entre, un ancien officier rétrogradé sort, sans que personne n'y touche.
- **Qui modifie** (choix de Flo) : les membres d'un rang 1 à N. Un nom ajouté à la main vote mais ne modifie pas le conseil. On ne peut pas choisir un rang minimal au-dessus du sien.
- **Réglage** (sauvegarde `RosterDB.hist.councils`, un par guilde, clé « nom de la guilde-royaume » sans casse ni accents) : `{ minRank, v, by, seq, extra = { [clé du nom] = { name, on, v, by, seq } } }`, `on` = `true` (ajouté), `false` (retiré), absent (suit son rang). Chaque changement est une version (`v` : heure du serveur, `by` : auteur, `seq` : horloge de l'historique), prête pour la synchro entre officiers (lot R4g, message `HK`) ; en attendant, le réglage reste dans l'addon de celui qui le fait.
- **Conseil de ce soir**, membres présents dans le raid, pris dans l'ordre : (1) le dernier `MC` complet du chef de butin ; (2) le conseil défini en jeu, s'il a été réglé (rang choisi, ou noms ajoutés ou retirés) ; (3) celui du site (`L` du raid, sinon `O`) ; (4) le conseil de la guilde au rang par défaut. Sans aucun des quatre, le chef de butin décide seul.
- **`MC;<id>;<partie>/<parties>;<Prénom-Royaume>,<Prénom-Royaume>,…`** (raid) : le chef de butin envoie son conseil de ce soir (lui compris s'il en est) quand la distribution s'active, quand il devient chef de butin, en réponse à `MQ`, 2 s après un changement (réglage, liste de guilde ; plusieurs changements : un seul `MC`) et avant de proposer des objets s'il a changé (ou s'il date de plus de 10 min). Parties de 255 octets au plus (20 au plus), noms jamais coupés ; `id` commun aux parties. Exemple : `MC;5128801;1/1;Kaeldra-Hyjal,Tharok-Hyjal,Brumelune-Ysondre`. Accepté seulement du chef de butin, appliqué quand toutes les parties sont là (dans n'importe quel ordre) ; oublié quand le chef de butin change. Un membre qui devient ainsi du conseil ouvre le conseil des objets déjà proposés. Rien n'est envoyé si le chef de butin ne connaît aucun conseil (chacun garde alors le sien). Un addon 0.4.0 ou 0.3 ignore `MC` et garde son conseil du site.
- **Confiance** (pour la synchro entre officiers) : « officier » (rang 1 à N), « membre » (au conseil sans être officier), ou rien, d'après la liste de guilde au moment de la question ; tant qu'elle n'est pas lue, la question est mise de côté puis reprise.
- **Liste de guilde** (client 12.1.5 : `IsInGuild`, `GetGuildInfo("player")`, `GetNumGuildMembers`, `GetGuildRosterInfo`, `GuildControlGetNumRanks`, `GuildControlGetRankName`, `C_GuildInfo.GuildRoster`, `GUILD_ROSTER_UPDATE`) : lue un instant après chaque mise à jour, demandée au serveur à la connexion, à l'arrivée dans un raid et à l'ouverture d'Options › Conseil du butin (au plus toutes les 10 s), sinon au plus toutes les 5 min ; jamais en combat ni pendant une rencontre (reprise après) ; valeurs secrètes ignorées ; rien de la liste n'est gardé dans la sauvegarde.

Sur le site (lot R3a) : « Copier pour le jeu » donne RRG sur Roster (FRG sur Forever Roster ; `GET /api/sync/frg` suit la même règle), l'onglet Compo d'un raid de Roster donne RRR et des macros `/inv Prénom-Royaume`, et le Ctrl+V de Roster n'accepte que des bilans RRB (rencontres gardées dans `raid_logs.encounters`, difficulté dans `raid_logs.difficulty`, migration 0031). Un texte d'un addon collé sur le site de l'autre jeu est refusé avec l'adresse à utiliser. Roster Companion ne gère pas encore Roster.

## Langue des addons (Forever Roster 1.5.6, Roster 0.3.2)

L'interface suit la langue du client du jeu (`GetLocale()` : `frFR` → français, toute autre → anglais), ou celle choisie dans les options (`lang` = `"fr"` ou `"en"` dans la sauvegarde ; `/fr langue`, `/roster langue`, appliquée au rechargement de l'interface). Mécanisme commun : `addon/shared/Locale.lua` (`ns.L["texte français"]`, `ns.L("format", …)`, `ns.N` pour les tables construites au chargement) ; traductions dans `Locale_en.lua` de chaque addon et `addon/shared/Locale_en_Kit.lua`. **Rien de ce qui est décrit dans ce document ne change avec la langue** : messages entre addons, textes pour le site (FRC, FRB, RRG, RRR, RRB…), détails du bilan (« gardé », « 3 votes », « MS 87 »), sauvegarde. Annonces au raid et chuchotements partent dans la langue de celui qui les envoie ; les réponses chuchotées par les joueurs sans l'addon sont lues dans les deux langues. Vérifications : `lua5.1 addon/tests/locale_check.lua` (chaque texte a sa traduction, aucun texte français oublié hors de `L`) et le contrôle des textes à la fin de `wow_sim.lua`, `roster_sim.lua` et `roster_ui_test.lua` (`addon/tests/locale_audit.lua`).

# Partage entre joueurs (signature du site)

Décidé avec Flo le 12/10. Avant : chaque joueur cliquait « Copier pour le jeu » et collait dans l'addon avant chaque raid. Maintenant **un** joueur colle (ou reçoit par Roster Companion) et l'addon partage les données de chaque groupe avec les joueurs de la guilde connectés et ceux du raid (pour ceux hors de la guilde) qui ont l'addon. Le **site signe** chaque bloc (RSA 2048, PKCS#1 v1.5, SHA-256) ; chaque addon vérifie avec la clé publique compilée dans l'addon. Signé, plus récent que le mien et d'un groupe dont je suis membre : appliqué tout seul, d'où qu'il vienne. Le reste est ignoré, jamais appliqué. Un bloc non signé (ancien site, pas de clé sur le serveur) n'est jamais partagé. Les deux addons (Forever Roster et Roster), mêmes règles.

## Lignes M et Z (RRG et FRG)

```
M;<persos du groupe, séparés par des virgules>
Z;<keyId>;<signature base64>
```

- Après toutes les autres lignes du bloc, **juste avant `END`**, et **pas comptées par `END`** : un ancien addon les ignore.
- `M` : tous les persos rangés dans le groupe sur le site (mains et alts des membres actuels), écrits comme la ligne `O` du format : prénom seul en FRG (`Greta`), `Prénom-Royaume` en RRG (`Tharok-ConseildesOmbres`) ; sans doublon, triés. **Toujours là**, même vide (`M;`) et même sans signature. L'addon qui reçoit le bloc d'un autre joueur ne le garde que si l'un de ses persos y est. `M` fait partie du texte signé.
- `Z` : seulement si le serveur a une clé (`SYNC_SIGNING_KEY`, voir docs/operations.md). Dernière ligne avant `END`.
- Exception : un bloc FRG avec un raid en soft reserve **cachée** n'est pas signé (chacun y reçoit des réservations différentes, qui ne doivent pas passer à d'autres) : ce groupe n'est pas partagé, chacun colle le sien comme avant.
- Exemples signés avec la clé de test : `addon/tests/sample.rrg` (écrit par `packages/game-data/src/roster-addon.test.ts`) et `addon/tests/sample.frg` (deux groupes, écrit par `packages/game-data/src/share.test.ts`) ; déterministes (signature PKCS#1 v1.5).

## Forme canonique (ce qui est signé)

Lignes du bloc de l'en-tête (`RRG;…` ou `FRG;…`) à la dernière avant `Z`, sans `Z` ni `END` :

- chaque ligne sans `\r`, espaces et tabulations retirés au début et à la fin (lignes vides omises) ;
- **champs personnels vidés** dans les lignes `R` (champ 1 = `R`) : champs 7 et 8 en RRG (mon statut, mon perso), 5 et 6 en FRG ; les séparateurs restent (`R;<raid>;<date>;<nom>;;;journal` en FRG). Seuls les champs présents sont vidés (le site écrit toujours tous les champs) ;
- lignes jointes par `\n`, sans `\n` final, en octets UTF-8.
- (FRG, 1.6.3) les lignes `Y` (liste des inscrits) font partie du texte signé sans autre traitement : elles ne contiennent aucun champ personnel.
- (FRG, 1.6.4) les lignes `Q` (demandes de retrait en cours) et `H` (banquiers) aussi : elles ne contiennent aucun champ personnel, le même texte sert tous les membres.

Ainsi le bloc d'un joueur vaut pour tous les membres : deux joueurs du même groupe, au même moment, ont la même forme canonique et la même signature. Un bloc dont les champs personnels sont déjà vides est sa propre forme canonique. Code : `canonicalGroupBlock(text, kind)` et `splitGroupBlocks(text, kind)` dans `packages/game-data/src/share.ts` (partagés par l'API et les tests).

## Signature et keyId

- Signature : RSASSA-PKCS1-v1_5 avec SHA-256 sur les octets de la forme canonique, en base64 standard avec `=` (344 caractères pour une clé de 2048 bits).
- `keyId` : 8 premiers caractères hexadécimaux (minuscules) du SHA-256 du module RSA (octets big-endian, sans zéro de tête).
- Clé de **test** (tests seulement, jamais dans un zip) : `addon/tests/fixtures/site-test-key.pem` (privée, PKCS#8), `site-test-key.pub.pem`, `SiteKeyTest.lua` ; keyId `a3de5db8`. Les tests de l'API et les tests de bout en bout (`e2e/start.mjs`) signent avec elle.
- Clés publiques dans les addons : `addon/shared/SiteKey.lua` (chargé par les deux `.toc`, avant `Share.lua`) : `ns.SITE_KEYS["<keyId>"] = { n = "<module hexadécimal>", e = 65537 }`, écrit par `node scripts/site-key.mjs <clé publique.pem> --write` (plusieurs clés possibles lors d'un changement de clé). Vide tant que la clé de production n'y est pas : l'addon n'annonce rien et n'accepte rien.
- `GET /api/sync/key` (sans connexion) : `{ keyId, publicKey }` (PEM de la clé publique) ; 404 si le serveur n'a pas de clé.
- `GET /api/sync/frg` (Roster Companion) : blocs signés comme « Copier pour le jeu » ; l'`ETag` ignore la date de génération et la signature (qui change avec elle) mais garde le keyId.

## Messages entre addons (SHV, SHQ, SHD, SHW)

**Empreinte des données (Forever Roster 1.7.5 ; Roster ne change pas)** : l'annonce devient `SHV;<kind>;<groupe>;<at>;<len>;<e>`, où `<e>` est l'empreinte des données sans leur date : les 8 premiers caractères hexadécimaux du SHA-256 du texte canonique (champs personnels vidés, sans les lignes `Z` et `END`) dont la date de l'en-tête est vidée (`FRG;1;<groupe>;;<nom>`). `<at>` est l'heure où le joueur a pris le bloc sur le site : deux joueurs qui chargent les mêmes données à quelques secondes d'écart ont deux dates, et la même empreinte. À la réception, si l'empreinte annoncée est celle de mon bloc signé : annonce plus récente, je ne demande rien (une ligne au journal) ; annonce plus ancienne, je ne réponds pas par la mienne. Sans empreinte, ou mal formée (pas 8 caractères hexadécimaux) : comme avant. Une ancienne version ignore le champ en plus. Une diffusion qui passe sur le canal (demandée par un autre) est toujours prise si elle est plus récente. La date des blocs ne change pas : elle sert aussi à l'addon pour savoir si le site a vu une inscription faite en jeu.

**Format compressé (Forever Roster 1.7.4, `addon/ForeverRoster/Share.lua` ; Roster ne change pas)** :

| Message | Sens | Contenu |
|---|---|---|
| `SHQ;<groupe>;<at>;<canal>;z` | chuchoté à celui qui annonce | Le `z` final : « je lis le format compressé ». Une ancienne version l'ignore et répond en clair. |
| `SHZ;<groupe>;<at>;<i>;<n>;<morceau>` | diffusion, GUILD ou RAID, préfixes `FRosterS1` à `FRosterS3` | Morceau `i` sur `n` du texte partagé compressé : `deflate` brut (LibDeflate, niveau 5), puis encodé pour le canal des addons (`EncodeForWoWAddonChannel` : aucun octet nul). Le morceau est le reste du message, octets quelconques. |

- **Choix du format** : la diffusion part 0,5 à 3 s après la première demande ; compressée si toutes les demandes entendues d'ici là portent `z`, en clair (`SHD`) sinon. Une diffusion compressée récente n'empêche pas une diffusion en clair demandée par une ancienne version ; une diffusion en clair récente (moins de 60 s) vaut pour tous.
- **Réception** : morceaux dans n'importe quel ordre, mêmes limites que `SHD` (400 morceaux, 60 000 octets, 2 textes par expéditeur, 120 s), puis décodage et décompression par `Inflate.lua`, qui s'arrête à 60 000 octets de sortie. Le texte obtenu suit ensuite le même chemin que `SHD` (plus récent, membre, signature du site). Illisible, ou signature fausse : l'ancien format est redemandé à l'expéditeur (`SHQ` sans `z`), une fois par version. Après 20 versions illisibles dans la session (`Sh.Z_FAILS` : un joueur qui en fabrique, ou une compression fautive), le format compressé est coupé jusqu'à la fin de la session : demandes sans `z`, `SHZ` ignorés ; les diffusions de ce joueur, elles, ne changent pas. Sans la bibliothèque (`zOn` de l'adaptateur) : tout en clair, et pas de `z` dans les demandes.
- **Envoi** (`Raid.lua`, `RA.SendBulk`) : chaque préfixe a son allocation (10 d'affilée, puis 1 par seconde) ; débit total plafonné comme ChatThrottleLib (4 000 octets d'affilée, puis 800 par seconde, 40 octets comptés en plus par message) ; rien en combat, après les messages du raid, attente si le jeu bloque, 10 min au plus. Les messages `SHV`, `SHQ`, `SHW` et `SHD` restent sur `FRoster`.
- **Mesures** (jeu simulé) : 4 200 octets, 7 à 10 morceaux partis d'un coup au lieu de 22 en 18 s ; 20 000 octets, 29 à 47 morceaux en 6 à 13 s au lieu de 104 en 100 s.

Préfixe de chaque addon (`RosterRT` pour Roster, `FRoster` pour Forever Roster) et sa file d'envoi ; chaque message ≤ 255 octets.

| Message | Sens | Contenu |
|---|---|---|
| `SHV;<kind>;<groupe>;<at>;<len>` | annonce, GUILD ou RAID | « J'ai le groupe `<groupe>` généré à `<at>` » (`kind` : `RRG` ou `FRG` ; `len` : taille en octets). Seulement pour un bloc **signé**. Envoyé sur GUILD 20 à 40 s (au hasard) après la connexion et juste après un collage ou de nouvelles données ; sur RAID en rejoignant ou en formant un raid. |
| `SHQ;<groupe>;<at>` | chuchoté à celui qui annonce | « Envoie, j'ai `<at>` » (0 : rien). Seulement si le `<at>` annoncé est plus récent que le mien ; sans données pour ce groupe, une fois par groupe et par session au plus. |
| `SHW;<kind>` | demande, GUILD | « Qui a les données du site ? » (1.6.3) : envoyée **25 à 45 s** (au hasard) après la connexion, une fois par session, en guilde seulement, partage activé ou non (on reçoit toujours). Forever Roster seulement (`Share.Want`) ; Roster (Retail) comprend `SHW` mais n'en envoie pas. Qui l'entend (même `kind`), a le partage activé et détient au moins un bloc signé répond par `Share.Announce("GUILD", true)` **1 à 5 s** plus tard : un groupe annoncé sur GUILD par n'importe qui depuis moins de 60 s est réannoncé à la fin de ce délai (le demandeur vient de se connecter, il a pu manquer l'annonce) ; en pratique un seul joueur répond. Un même expéditeur de `SHW` n'est écouté qu'une fois par 300 s (`Share.WANT_GAP`). Ensuite le chemin d'avant : `SHV`, `SHQ`, `SHD`. |
| `SHD;<groupe>;<at>;<i>;<n>;<morceau>` | diffusé sur le canal de l'annonce | Morceau `i` sur `n` du texte partagé (forme canonique, puis la ligne `Z`, puis `END`). Une seule diffusion, sur le canal où l'`SHV` demandé a été annoncé, après 0,5 à 3 s au hasard, annulée si quelqu'un d'autre diffuse déjà cette version ou une plus récente ; une diffusion d'une même version par canal et par 60 s au plus. |

À la réception : morceaux réassemblés (abandon après 120 s), signature vérifiée (`keyId` connu de `ns.SITE_KEYS`, signature valable sur la forme canonique), `at` plus récent que le mien, et l'un de mes persos dans `M` ; alors l'addon applique les données en gardant **mes** champs personnels (mon statut et mon perso pour chaque raid, d'après mes données précédentes). Les données appliquées restent signées et peuvent être relayées à leur tour.

Option de chaque addon (onglet Options) : « Partager les données du site avec la guilde et le raid », activée d'office ; désactivée, l'addon n'annonce et n'envoie plus rien (il reçoit toujours). L'onglet Synchro indique, pour chaque groupe, d'où viennent les données (« collées », « reçues de X ») et quand.

### Forever Roster

Branchement : fin de `Group.lua` (adaptateur de `Share.lua`) et `Raid.lua` (préfixe `FRoster`, réception des `SHV`, `SHQ`, `SHD`, file de fond).

- **Noms** : prénoms seuls, comme le reste de l'addon (royaume et nom de famille de Forever retirés, casse ignorée). L'expéditeur est celui que donne `CHAT_MSG_ADDON` (« Prénom-Royaume », 1.6.3) : `Raid.lua` passe ce nom brut à `Share.lua`, qui y chuchote le `SHQ` (et `SUA`, plus bas) : un chuchotement au prénom seul peut échouer, ou toucher un homonyme, quand la guilde mêle plusieurs serveurs. L'affichage (adaptateur `display`) et les comparaisons restent au prénom, et `g.origin.from` aussi ; l'écho de mes propres messages (guilde, raid) est ignoré. Mes persos, pour la ligne `M` : celui connecté, ceux du compte déjà vus par l'addon (`ForeverRosterDB.chars`) et ceux de mes inscriptions (champ 6 des lignes `R` de mes données).
- **Champs personnels** : un bloc reçu remplace le groupe (les autres groupes restent), avec mon statut et mon perso (champs 5 et 6 des lignes `R`) repris de mes données précédentes pour chaque raid ; un raid nouveau pour moi est « inscription inconnue » (`unknown`) — **sauf** quand le bloc porte la liste des inscrits du site (lignes `Y`, 1.6.3), où mon inscription est lue dans la liste (voir « Ce que l'addon fait des lignes `Y` »). Le groupe retient la date de mes dernières données à moi (`mineAt`) : `G.Reconcile` compare l'accusé de réception d'une inscription faite en jeu à cette date, pas à celle du bloc reçu, et ne se prononce pas sur un raid inconnu. Les inscriptions en attente (lignes `S` du FRC) partent donc comme avant.
- **Sources** : collage (synchro, synchro rapide) et Roster Companion (`frg` de `ForeverRoster_Data`, blocs signés aussi) ; `G.Load(text, replace, quiet, how)` garde son sens (plusieurs groupes : ils remplacent les autres ; un seul : ajouté ou mis à jour ; `how = "companion"` pour l'origine affichée). Annonce à la guilde 20 à 40 s après la connexion (les données de Roster Companion lues à la connexion partent avec elle) et demande `SHW` 25 à 45 s après, à la guilde et au raid 1 à 3 s après un collage ou une actualisation de Roster Companion qui apporte du nouveau, au raid 3 à 8 s après l'arrivée dans un raid ou quand il s'agrandit ; un bloc reçu est relayé sur l'autre canal 2 à 6 s après.
- **File de fond** : les messages du partage ne partent jamais tout de suite. Le jeu limite les messages d'addon (10 d'affilée par préfixe, puis 1 par seconde) ; l'addon compte aussi ses messages du raid et la file laisse toujours 6 messages libres pour eux ; elle attend que la file du raid soit vide (1.7.3). Rien en combat (`InCombatLockdown`, joueur en combat), attente si le jeu répond `AddOnMessageLockdown` ou une limite atteinte ; un message attend 10 minutes au plus.
- **Journal** : `Share.Log` / `Share.Journal` (40 lignes en mémoire, perdues à la déconnexion, traduites à l'écriture) : voir « Diagnostic : `/fr partage` ».
- **Option** : `ForeverRosterDB.share = false` (onglet Options). **Onglet Synchro** : « collées le … », « chargées par Roster Companion le … » ou « reçues de X le … » pour chaque groupe (3 lignes au plus), avec « non partagées : pas signées par le site » (soft reserve cachée, ancien site) ou « clé du site inconnue ».

## Diagnostic : `/fr partage` (addon 1.6.3)

On ne peut plus essayer le partage à plusieurs avant de le livrer (plus d'accès à la bêta) : `/fr partage` (alias `/fr share`) montre ce que l'addon a reçu, partagé, confié ou relayé pendant la session, en **texte brut à coller** dans une demande d'aide. Une fenêtre sans onglet (`U.ShowShareDiag`, `UI.lua` ; même famille que « Copier le relevé » de `/fr guilde`) : une zone de texte qu'on peut sélectionner mais pas modifier, **Copier** (sélectionne tout et donne le focus : Ctrl+C) et **Fermer**. Texte traduit, trois blocs séparés par une ligne vide (`U.ShareDiagText`) :

1. **Une ligne par groupe chargé** (`Group.ShareLines`) : `<nom> : <origine> · version du <jj/mm hh:mm> · <signée par le site | non partagée : raison> · liste des inscrits : <oui | non | sans raid>`. L'origine est celle de l'onglet Synchro (« collées le … », « chargées par Roster Companion le … », « reçues de X le … »). Raisons : « pas de signature du site », « clé du site inconnue », « bloc illisible ». « oui » : un raid du groupe a une liste `Y` ; « non » : aucun (site plus ancien) ; « sans raid » : le groupe n'a aucun raid. Sans groupe : « Aucun groupe chargé. ».
2. **Une ligne de réglages** : `Partage : activé|coupé · Confier mes inscriptions : activé|coupé (appli active ici | pas d'appli ici) · Relais : oui|non (<raisons>)`. Raisons du « non » (toutes celles qui s'appliquent, `Relay.WhyNot`) : « pas d'appli ici », « coupé » (option), « pas en guilde », « pas officier » (aucun de mes persos dans la ligne `O` d'un groupe chargé). Puis **l'heure du serveur**, qui date les clics d'inscription : « Heure du serveur : décalage de N s avec l'horloge du PC » (`GetServerTime() - time()`, sous `pcall`), ou « Heure du serveur : absente (horloge du PC utilisée) ».
3. **Le journal de la session** (`Share.Journal`), une ligne `hh:mm:ss  <texte>` par entrée, la plus ancienne d'abord ; « Rien dans le journal de cette session. » s'il est vide.

Le journal (`Share.Log`) tient **40 lignes en mémoire** (la plus ancienne sort), perdues à la déconnexion et à `Share.Reset` ; chaque ligne est écrite déjà traduite, dans la langue du moment. Il est alimenté par `Share.lua` (`SHW` envoyé, entendu ou ignoré et pourquoi ; annonce `SHV` faite ou entendue, ou ignorée parce que trop grosse (« trop gros : N octets, limite 60000 », une fois par groupe et par version) ; demande `SHQ` envoyée, reçue ou ignorée et pourquoi ; diffusion `SHD` faite ou annulée ; réception : morceaux attendus, abandon, données appliquées ou refusées et pourquoi) et par `Relay.lua` (`SUP` envoyé, `SUA` reçu ou ignoré (pas d'un officier du groupe), `RLY` entendu ou envoyé, `SUP` gardé, redit ou ignoré et pourquoi, accusé de l'appli, export copié, ménage, fenêtre affichée). Certaines lignes ne se disent qu'une fois par session (raison d'inéligibilité du relais, refus d'un groupe dont je ne suis pas membre).

# Relais des inscriptions faites en jeu (addon 1.6.3)

Décidé avec Flo le 28/10 pour rendre le copier-coller facultatif : très peu de joueurs ont Roster Companion. Ceux qui l'ont reçoivent les données du site tout seuls et les passent aux autres (partage, section précédente) ; dans l'autre sens, ils **transmettent au site les inscriptions faites en jeu** par ceux qui n'ont pas l'appli. Une inscription faite en jeu part toujours au site avec l'export du joueur (ligne `S` du FRC, Ctrl+C ou appli) : le relais s'y ajoute, il ne le remplace pas. Équipement, métiers et talents ne passent pas par le relais (étudié, pas fait : il faudrait une preuve propre à chaque joueur). Code : `addon/ForeverRoster/Relay.lua` ; le site : `applyRelayed` (voir « Ce que le site fait des lignes `V` », section FRC).

```
Greta (sans l'appli)  --SUP, GUILD-->  Brakka (officier, appli)  --SUA, chuchoté-->  Greta
                                       Brakka : garde, puis écrit une ligne V dans son bloc FRC
                                       au /reload ou à la déconnexion → Roster Companion → site (7 contrôles, journal de la guilde)
```

## Messages (SUP, SUA, RLY)

Préfixe `FRoster`, par la file de fond de `Raid.lua` (`RA.SendLow` : jamais en combat), ≤ 255 octets. Jamais traduits.

| Message | Sens | Contenu |
|---|---|---|
| `SUP;<groupe>;<raid>;<statut>;<clic>;<guid>` | joueur → GUILD | « Mon inscription en jeu » : statut `present`, `late`, `tentative` ou `absent` ; `clic` : heure du clic (`GetServerTime()`, sinon `time()`), en chiffres ; `guid` : `UnitGUID("player")` (`Player-<serveur>-<hex>`) ou vide. Envoyé par le perso inscrit seulement : l'expéditeur donné par le jeu doit être lui. |
| `SUA;<raid>;<clic>` | officier → joueur, chuchoté | « Reçue, je la transmets au site. » Chuchoté au **nom complet de l'expéditeur du `SUP`** tel que le jeu le donne (« Greta-Forever EU »). |
| `RLY;<groupe>,<groupe>,…` | officier → GUILD | « Je transmets pour ces groupes » : les groupes où un de ses persos est officier, identifiants séparés par `,` et coupés pour tenir dans 255 octets. |

## Chez le joueur

- **Confie** si : l'appli n'est pas active ici (`Companion.Active()` faux), l'option « Confier mes inscriptions faites en jeu à un officier qui a Roster Companion » est activée (`ForeverRosterDB.confide ~= false`, onglet Options), et le joueur est en guilde (`Relay.CanConfide`).
- **Envoie un `SUP`** pour une inscription du perso connecté vivante (raid pas passé) qui n'est pas encore reçue par le site : au clic (1 à 3 s plus tard ; un clic qui suit de près part avec le précédent) ; à la connexion (40 à 60 s) pour chaque inscription pas encore confiée, ou confiée depuis plus de 6 h et toujours pas réglée ; en entendant un `RLY` qui couvre son groupe (2 à 6 s plus tard, au plus une fois par minute, seulement s'il a une inscription à confier). 10 `SUP` au plus d'un coup.
- **`SUA` reçu** (chuchoté, même clic, d'un **officier du groupe de l'inscription** : prénom de l'expéditeur dans la ligne `O` de mes données ; sinon ignoré et noté au journal) : `s.confided = { by = <prénom>, at = <heure> }` ; le premier reçu l'emporte, et un `SUA` d'un autre clic est ignoré ; un nouveau clic efface la confiance ; une inscription confiée depuis plus de 6 h, renvoyée, prend le `SUA` suivant.
- **État affiché** (onglet Raids) : « confiée à X : part au site à son prochain /reload » ; sans officier joignable : « aucun officier avec l'appli en ligne : elle partira dès qu'il y en aura un, ou avec ton export » ; ligne des groupes : « Inscription de X : sans Roster Companion, elle est confiée à un officier qui a l'appli (ou part avec ton export). » ; option coupée ou appli ici : les textes d'avant. L'inscription est ensuite oubliée comme avant (`G.Reconcile`, `r.siteAt >= s.at` : voir « Ce que l'addon fait des lignes `Y` »).

## Chez l'officier

- **Éligible** si : appli active, option « Transmettre au site les inscriptions de la guilde » activée (`ForeverRosterDB.relaying ~= false`), en guilde (`Relay.Eligible`) ; et, pour un groupe donné, un de mes persos dans sa ligne `O` (officiers, ligne signée du FRG : `Relay.Officer`). Le site revérifie le rôle.
- **`SUP` reçu** (GUILD seulement, de quelqu'un d'autre que moi), contrôles dans l'ordre ; le premier qui échoue ignore le message et l'écrit au journal : message lisible (clic entier) ; groupe dans mes données ; j'y suis officier ; raid de ce groupe dans mes données, pas passé depuis plus de 24 h ; statut connu ; expéditeur (prénom) dans la ligne `M` du groupe et pas un de mes persos ; clic entre maintenant − 7 jours et maintenant + 5 minutes ; **GUID** : si la liste de guilde relevée (`/fr guilde`) a un membre à ce GUID, son prénom doit être celui de l'expéditeur ; si le GUID manque, celui du membre au même prénom s'il est seul à le porter ; GUID inconnu de la liste alors que le seul membre à ce prénom en a un autre : refusé (un GUID vide dans la liste, membre relevé sans GUID, compte comme inconnu) ; sans liste de guilde : le GUID tel quel. Un clic plus ancien que celui déjà gardé est ignoré ; le même clic redit : `SUA` renvoyé.
- **Gardée** dans `ForeverRosterDB.relayed["<prénom en minuscules>|<raid>"] = { group, raid, status, at, name, guid, got, from }` (`from` : nom complet de l'expéditeur, cible du `SUA` ; `outKey` et `outSig` s'y ajoutent quand elle est écrite pour l'appli). 200 au plus (la plus ancienne reçue sort) ; oubliée 7 jours après réception ou 24 h après le raid. Réponse : `SUA` chuchoté.
- **Envoi** : au `/reload` et à la déconnexion, dans le bloc FRC du perso connecté, une ligne `V;<groupe>;<raid>;<statut>;<prénom>;<guid>;<clic>` par inscription gardée (60 au plus par bloc, les plus anciennes reçues d'abord). Elles comptent dans `END` et dans l'empreinte du perso (le bloc repart) ; `outKey` / `outSig` notent le bloc où chacune est écrite. **Accusé de l'appli** pour ce perso et cette empreinte : inscriptions oubliées, sans faire repartir le perso (`Export.Quietly`) ; lu sur un autre perso du compte, il reconnaît le bloc par l'empreinte de ses lignes `V`. **Ctrl+C** d'un export qui les contient : oubliées aussi (sauf celle dont le clic a changé depuis).
- **Fenêtre** « Envoyer au site » (`UI.AskReload`) : une minute après la première inscription gardée pas encore écrite dans la sauvegarde, puis vérifiée toutes les 30 s ; seulement hors combat, hors instance, et au plus une fois par 30 minutes. « Envoyer au site » recharge l'interface (`Companion.Reload`) ; « Plus tard » : elles partent au prochain `/reload` ou à la déconnexion. Texte : le nombre, puis prénom, statut, raid et date (5 lignes au plus, puis « et N autres »).
- **Onglet Synchro** : « Relais : N inscriptions confiées par la guilde, envoyées au site au prochain /reload » avec « Envoyer maintenant », seulement avec l'appli et s'il y en a.
- **`RLY`** : 30 à 50 s après la connexion si éligible, et une fois quand on le devient pendant la session (appli vue pour la première fois : vérifié au tick de 30 s) ; rien si je ne suis officier d'aucun groupe.

## Côté site

- Les 7 contrôles et le journal de la guilde : section FRC, « Ce que le site fait des lignes `V` ». Le journal de la guilde (Administration) montre « Brakka a transmis une inscription faite en jeu · Greta : Peut-être (Onyxia, ven. 14/11) ».
- **Réglage du joueur** : Compte et sécurité (Forever Roster seulement), bloc « Inscriptions faites en jeu », case « Mes inscriptions faites en jeu peuvent passer par un officier » ; activé d'office. `PATCH /api/account/preferences { gameRelay: boolean }` (au moins un des réglages `gameLang`, `gameRelay`) ; `gameRelay` dans `GET /api/auth/me` et les réponses du compte (`publicUser`). Coupé : le site refuse les lignes `V` qui visent ce joueur ; ses inscriptions ne partent qu'avec son export (copier-coller).
- **Migration 0039** : `raid_signups.status_at timestamptz not null default now()` (rempli avec `updated_at` pour les lignes existantes, mis à jour seulement quand le **statut** change : `signUpSiteUser`, `signUpDiscordGuest`, le PATCH des officiers, les absences) et `users.game_relay boolean not null default true`.

## Garde-fous

- **Officiers seulement** : l'addon ne relaie que pour une guilde où un de ses persos est officier (ligne `O` signée), et le site exige que l'envoyeur le soit.
- **Le site garde le dernier mot** : une inscription relayée n'est prise que si personne n'a changé le statut du joueur après son clic.
- **Le bon joueur** : l'expéditeur du `SUP` est donné par le jeu ; son GUID est comparé à la liste de guilde ; un prénom porté par deux membres sans GUID est refusé ; le site retrouve le perso par GUID (avec le même prénom) ou par prénom unique.
- **Réglage de chacun** sur le site, activé d'office ; journal de la guilde.
- Données reçues d'un autre joueur : toujours vérifiées par la signature du site, comme avant.

## Pas vérifiable sans la bêta

Messages d'addon de guilde à plusieurs sur Forever (jamais essayés), `IsInInstance` et `UnitGUID` réels du client Forever, `GetServerTime` (absent : `time()`, l'horloge du PC, décalage possible de quelques minutes). `wow_sim.lua` simule plusieurs joueurs (Brakka officier avec l'appli, Greta sans rien, Pikou connecté après coup) ; le 5/11, `/fr partage` chez deux joueurs confirmera en vrai. Un officier qui ne se reconnecte pas : l'inscription repart vers un autre officier au bout de 6 h (connexion suivante du joueur).
