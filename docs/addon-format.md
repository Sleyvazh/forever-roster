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
PR;<saison>;<rang>;<points>;<plafond>;<rang max>;<total du rang 1>,<total du rang 2>,…
PU;<saison>;<rang>:<atteint le>:<parties>,…
PB;<saison>;<quittées>;<carte>:<victoires>:<défaites>:<nuls>,…
PM;<carte>;<nom>
PG;<fin>;<saison>;<carte>;<w | l | d | q>;<durée>;<attente>;<points>;<honneur>;<coups fatals>;<morts>;<dégâts>;<soins>;<0 | 1>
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
| `V` | Inscription faite en jeu **par un autre joueur** et transmise par l'officier qui envoie ce bloc (addon 1.6.3, voir « Relais des inscriptions faites en jeu ») : identifiant du groupe, du raid, statut du jeu (`present`, `late`, `tentative`, `absent` ; `alt` et `bench` depuis 1.6.6 : un officier en 1.6.5 les refuse, l'inscription part alors avec l'export du joueur), prénom de celui qui s'est inscrit (1 à 40 caractères, donné par le jeu à l'officier), son GUID (`Player-<serveur>-<hex>`, vide si inconnu) et l'heure de son clic en secondes Unix (heure du serveur de jeu : `GetServerTime()`, sinon `time()`). Écrite par l'addon de l'officier (appli active, option « Transmettre au site les inscriptions et les duels de la guilde ») dans le bloc du perso connecté seulement, après les lignes `S` ; 60 au plus par bloc ; comptée par `END` et dans l'empreinte du perso (le bloc repart). Le site la traite comme décrit plus bas (7 contrôles) ; un site plus ancien l'ignore. Ligne `V` en double (même prénom, même raid) : la dernière l'emporte. |
| `K` | Lot G : consommables demandés par les raids chargés (lignes `C` du FRG), comptés dans les sacs et la banque (`GetItemCount`, banque incluse si elle a été ouverte) à la connexion, quand les sacs changent et à l'ouverture de la banque. Addon 1.7.9 : seulement pour un perso de la ligne `U` d'un groupe chargé. Le site les garde sur la fiche (onglet Préparation des raids) **seulement si** le perso est rangé dans une guilde où le suivi est allumé et où son joueur l'accepte ; sinon la ligne est ignorée (même venant d'un ancien addon). |
| `B` | Addon 1.6.6 : la touche de synchro rapide du joueur, telle que le jeu l'affiche (`GetBindingText`, ex. `F9`, `Maj-G`), sans codes de couleur ni d'icône ; absente si aucune touche n'est choisie. Hors empreinte (changer de touche ne fait pas repartir le perso) ; dans le bloc de chaque perso. Le site (`syncKey`, 1 à 20 caractères : lettres, chiffres, espace et `+-_.,'()[]`, sinon ignorée) la retient dans le navigateur (`localStorage`, clé `fr-sync-key`) et la montre à l'étape 1 du panneau Synchro et après une synchro réussie. Rien n'est enregistré côté serveur. |
| `PR`, `PU`, `PB`, `PM`, `PG` | Suivi JcJ (addon 1.14.0), écrites **seulement si l'onglet JcJ est allumé et que `PV` cite le perso**. `PR` (résumé) vient en premier, sans elle `PU`, `PB` et `PM` sont ignorées : saison, rang (0 : aucun), points, plafond de rang de la semaine, rang le plus haut, total de points de chaque rang. `PU` : rangs passés depuis le suivi, heure et parties jouées. `PB` : bilan par champ de bataille (numéro d'instance), parties quittées. `PM` : son nom dans la langue du client. `PG` : une partie, de la plus ancienne à la plus récente, 200 au plus par bloc (le site en lit 400) ; durée et attente en secondes, champs vides si le jeu ne les a pas donnés, dernier champ `1` : jouée au plafond de la semaine. Repérée par (perso, fin) : renvoyée, elle ne compte pas deux fois. Jamais le nom des joueurs du groupe. Une ligne invalide est ignorée sans erreur ; toutes sont comptées par `END`. Le site ne garde rien si le joueur n'a pas activé le suivi. |
| `DL` | Taverne (addon 1.10.0) : un duel de death roll en jetons, confirmé **par le perdant** (son compte, ou un officier qui l'a entendu du jeu et le relaie). `DL;<groupe>;<duel>;<perdant>;<guid perdant>;<gagnant>;<guid gagnant>;<l\|w>;<mise>;<départ>;<jets>;<fin>` : prénoms en jeu, GUID vides s'ils sont inconnus, `l` ou `w` pour qui a lancé le défi (le perdant ou le gagnant, qui jette en premier), mise en or (de 1 à 1 000 000 000 : un duel pour rien n'est pas une ligne `DL`), départ de 2 à 1 000 000, jets en base 36 séparés par `,` (chacun de 1 au départ au plus ; 200 jets au plus) ou `~<nombre>` (de 1 à 200) quand la ligne dépasserait 255 octets, fin en secondes Unix. Une ligne dont un champ est invalide (identifiant de duel hors `[A-Za-z0-9_-]{1,40}`, mise < 1 ou > 1 000 000 000, départ < 2 ou > 1 000 000, nom vide, `l\|w` autre, jets illisibles, plus grands que le départ ou plus de 200, `~0`, fin pas un entier positif) est **ignorée sans erreur** ; 50 duels au plus par bloc ; un seul par (groupe, duel) : **en double, la première ligne l'emporte** ; prénoms de 40 caractères au plus (au-delà, la ligne est ignorée) ; groupe et duel non vides. **Comptée par `END`** comme toutes les lignes d'un bloc `FRC` (le lecteur compare `END` au nombre de lignes entre l'en-tête et `END`, `S` et `V` comprises). Le site recalcule le reste (`checkDuelRolls`) et n'en compte un que sur cette confirmation du perdant, si la Taverne était allumée quand le duel a fini (coupée depuis : il compte encore) et qu'il a fini dans la saison en cours. Un refus est gardé pour l'accusé (`TC`), mais ne bloque jamais une confirmation valable du même duel arrivée ensuite : le duel passe compté (l'addon le montre alors « compté »). |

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
F;<raid>;<n° de fiche>;<rencontre>;<PNJ>,<PNJ>;<nom du boss>[;<version>]
T;<raid>;<n° de fiche>;<intitulé>;<persos>;<consigne>[;o]
D;<raid>;<n° de fiche>;<ligne du rappel de strat>
L;<raid>;<persos du conseil>
I;<raid>;<perso>;<Tank | Heal | DPS>;<melee | ranged | caster>
N;<période courte>;<période>;<perso>+<perso>:<nombre>,…
X;<sortie>;<heure>;<donjon>;<titre>;<niv min>;<niv max>;<créateur>;<places>;<tanks>;<heals>;<dps>;<attente>;<note>
Q;<demande>;<prénom du demandeur>;<objet>;<quantité>;<pending | prepared>;<préparée par>
H;<prénoms des banquiers>
Y;<raid>;<prénom>[?]:<statut>:<statut depuis>,<prénom>[?]:<statut>:<statut depuis>,…
W;<prénom>;<m | a>;<spé>;<emplacement>:<objet visé>:<objet porté>:<0 | 1>,…
V;<objet>;<type>;<carte>;<lieu>;<boss ou PNJ>;<métier>
U;<persos qui partagent leurs consommables>
PV;<prénom>:<activé le>,…
TB;<saison>;<début de saison>;<prochain versement>;<prénom>+<prénom>[?]:<solde>:<duels>,…
TC;<comptés>;<refusés>;<depuis>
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
| `F`, `T`, `D` (1.9.0) | Notes de strat : `F` finit par la version de la fiche (secondes Unix, posée par le serveur ; en jeu, la plus récente de la fiche et d'une retouche l'emporte) ; `T` finit par `o` quand ses persos sont dans l'ordre d'une rotation (prénoms alors dans cet ordre, pas triés) ; `D` : une ligne par ligne du rappel de strat (3 au plus, 100 caractères), après les `T` de sa fiche, hors du compte de END, `MAX_STRAT_BYTES` au plus pour le bloc (le raid le plus proche d'abord). Une fiche avec seulement un rappel est envoyée ; pour les raids de la soirée, les boss vides de l'instance aussi (ligne `F` seule, à remplir en jeu). Un addon plus ancien ignore ces champs et lignes. |
| `L` | Lot G : conseil du butin choisi pour ce raid (persos de ses membres) ; sans `L`, le conseil est celui de la ligne `O`. |
| `I` | Lot G : inscrits qui viennent (ou hésitent), avec le rôle et le type de DPS de leur spé, pour savoir quels consommables chacun doit avoir. Seulement pour les raids qui demandent des consommables. |
| `P` | Patron suivi : identifiant de l'objet « Patron / Plans / Recette » tel qu'il est dans les sacs, nom de la recette, prénoms des persos du groupe qui le **recherchent** puis qui le **connaissent**, séparés par des virgules. Comme l'onglet Artisans, seuls les métiers actuels des persos comptent. |
| `N` | Lot I : objets reçus (spé principale, exclusions et corrections des officiers comprises) sur la période du groupe : libellé court (`saison`, `30 j`, `5 raids`), libellé complet (`depuis le 05/11/2026`…), puis une entrée par joueur (ses persos du groupe joints par `+`, main d'abord, qui partagent le compte) ou par perso, selon le réglage du groupe. Colonne « Reçus » du conseil du butin. |
| `X` | Sortie donjon (addon 1.6.1) : une ligne par sortie **du jour ou de demain** (heure de Paris), non annulée, dont l'heure n'est pas passée depuis plus de 2 h ; une sortie « dès que complet » (heure `0`) reste jusqu'à la fin de son jour. Identifiant de la sortie (même forme que celui d'un raid), heure en secondes Unix (`0` : dès que complet), clé du donjon (`FOREVER_DUNGEONS` de game-data, ou `other` pour « Autre (quête de groupe, élite…) »), nom anglais du donjon ou titre libre, fourchette de niveaux (vide pour `other`), prénom du perso du créateur, places `T/H/D` (ex. `1/1/3` ; 5 en tout, ou 10 pour Upper Blackrock Spire et pour « Autre » au choix, ex. `2/2/6` : addon 1.12.2, un addon plus ancien plafonne chaque rôle à 5), inscrits de chaque rôle (prénoms séparés par `,`, dans l'ordre d'arrivée ; un inscrit Discord sans compte s'écrit `@<pseudo>`, sans espace), liste d'attente dans l'ordre (`rôle:prénom`, ex. `Heal:Kaelys,DPS:@vex`), note (80 caractères au plus). Rien de personnel : l'addon reconnaît ses persos dans les listes. Ligne signée comme le reste. |
| `Q` | Demande de retrait à la banque de la guilde (addon 1.6.4), **en cours seulement** (« en attente » ou « préparée » ; les remises, refusées et annulées n'y sont pas) : la plus ancienne d'abord (date de la demande, puis identifiant), **40 au plus** (les 40 plus anciennes). Identifiant de la demande, prénom du demandeur (le main du joueur dans la guilde, sinon son nom sur le site ; prénom seul, nom de famille de Forever retiré), identifiant de l'objet, quantité demandée, étape (`pending` ou `prepared`), prénom de celui qui l'a préparée (vide en attente). Aucun champ ne contient `;`, `|`, `,` ni retour à la ligne (retirés). Aucun champ personnel : la ligne est signée et le même texte sert tous les membres. Une demande sans objet, sans quantité ou sans nom n'est pas écrite. Un site sans banque, ou sans demande en cours, n'écrit pas de ligne `Q`. |
| `H` | Banquiers de la guilde (addon 1.6.4) : prénom du perso main de chaque banquier (« Nommer banquier » sur le site), séparés par `,`, triés, sans doublon ; un banquier sans perso dans la guilde est omis ; **ligne omise** quand il n'y a aucun banquier. Écrite même sans demande en cours (l'addon sait qui est banquier). Aucun champ personnel : signée, la même pour tous. |
| `Y` | Liste des inscrits d'un raid (addon 1.6.3) : une ligne `Y` par ligne `R`, même raid, même ordre, **même vide** (`Y;<raid>;`) : une ligne `Y` présente veut dire « liste connue » ; pas de `Y` (ancien site) : l'addon se comporte comme avant (« inscription inconnue »). Une entrée par inscrit **avec un compte du site** (les invités Discord sans compte n'y sont pas) : `<prénom>:<statut>:<statut depuis>`. Prénom : le perso de l'inscription (`gameName`) ; sans perso (absent), le main du joueur dans la guilde, sinon son premier perso de la guilde ; sans aucun perso : omis. Statut : `present`, `late`, `tentative`, `alt`, `bench` ou `absent`. Statut depuis : heure Unix du dernier **changement de statut** (`raid_signups.status_at`, qui ne bouge pas quand seule la spé ou le perso change). Un prénom porté par des persos de **deux joueurs différents** (tous les persos rangés dans la guilde, comme `M`, et le perso de chaque inscription, même retiré de la guilde depuis) s'écrit `Prénom?` : l'addon ne le prend jamais pour le sien. Ordre d'arrivée (`created_at`, départagé par l'identifiant de l'inscription : même liste à chaque appel). Aucun champ personnel : ligne signée, et le même texte pour tous. Les lignes `Y` d'un bloc font **16 000 octets au plus** en tout (UTF-8, sauts de ligne compris) : elles sont écrites dans l'ordre des raids, et dès que la suivante ferait dépasser, ce raid et les suivants n'ont pas de ligne `Y` (l'addon fait pour eux comme avant la liste), pour que le texte partagé reste sous la limite de 60 000 octets de l'addon. L'addon lit 60 inscrits au plus par raid ; un statut inconnu ou un prénom vide est sauté. |
| `W` | Liste BiS d'un perso joué dans la guilde (addon 1.7.8) : prénom (`gameName`), `m` si c'est le main de son joueur dans la guilde (sinon `a`), spé principale de la fiche, puis une entrée par emplacement qui a un **Objectif BiS** : index de l'emplacement de 0 à 16 dans l'ordre de `GEAR_SLOTS` (0 Tête … 3 Dos … 16 À distance / Relique ; l'addon le range en 1 à 17), objet visé, objet porté d'après le site (`0` : rien), `1` si « BiS obtenu ». Un perso sans objectif n'a pas de ligne. Signée, la même pour tous. |
| `V` | Provenance d'un objet visé par une ligne `W` (addon 1.7.8) : type (`drop`, `quest`, `craft`, `vendor`, `reputation`, `pvp`, `world`, `raid`, `other`), identifiant de carte de l'instance quand on le connaît (`instanceMapId` de game-data, `0` sinon : l'addon compare alors le nom du lieu), lieu (nom anglais), boss ou PNJ, métier. Ordre : correction d'un admin du site, puis table de départ par objet, puis par nom. Seulement pour les objets des lignes `W` écrites. |
| `U` | Suivi des consommables (addon 1.7.9, allègement du 08/12/2026) : prénoms (`gameName`, triés, sans doublon) des persos rangés dans la guilde dont le joueur **accepte** le suivi (Compte, ou l'Accueil). Écrite **seulement quand le suivi est allumé** dans la guilde (Administration › Addon), **même vide** (`U;`) ; sans ligne `U`, le suivi est coupé. Signée, la même pour tous. |
| `PV` | Suivi JcJ (addon 1.14.0) : persos rangés dans la guilde dont le joueur a activé le suivi (Taverne › JcJ), triés, avec l'heure de l'activation (secondes Unix). Écrite **seulement quand la Taverne est allumée et le JcJ ouvert**, **même vide** (`PV;`) ; hors du compte de `END`. L'heure change à chaque activation : l'addon renvoie alors toutes ses parties. Signée, la même pour tous. |
| `TB`, `TC` | Taverne (addon 1.10.0), écrites **seulement quand la Taverne est allumée** pour la guilde. `TB;<saison>;<début de saison>;<prochain versement>;<prénom>+<prénom>[?]:<solde>:<duels>,…` : un joueur par entrée, avec les prénoms de ses persos (`+`), `?` après un prénom que porte aussi un autre joueur de la guilde (pas de duel en jetons avec lui), solde en jetons, nombre de duels en jetons comptés dans la saison ; temps en secondes Unix (versement : mercredi 5 h, heure de Paris). Écrite même sans joueur (`TB;…;`) : sa présence veut dire « Taverne allumée ». `TC;<comptés>;<refusés>;<depuis>` : identifiants des duels (`DL`) que le site a comptés ou refusés, séparés par `,` (vides au besoin : `TC;;;<depuis>`), pour l'accusé. `<depuis>` (secondes Unix) : TC liste **tous** les duels enregistrés par le site depuis cet instant (14 jours, ou moins si la liste a dû être raccourcie à 3 000 octets : les plus anciens sont alors retirés et `<depuis>` avance). Un addon ne doit jamais ajouter à sa file un duel en attente qui a fini avant `<depuis>` + 600 s et qui est absent de TC (le site l'aurait listé : il l'a oublié ou ne l'a jamais reçu, il ne le recevra plus). Signées, avec `MAX_TAVERN_BYTES` (6 000 octets) au plus en tout, et seulement la place qui reste sous `MAX_SHARED_BYTES` une fois toutes les autres lignes écrites (plan des soins compris : allumer la Taverne ne retire rien au reste du bloc) : `TC` n'est jamais coupée, `TB` perd ses derniers joueurs plutôt que de dépasser ; si `TB` sans joueur et `TC` ne tiennent pas, aucune des deux (l'addon fait comme si la Taverne était coupée). Un addon n'ajoute au solde aucun duel fini avant `<début de saison>`. Jamais `J` ni `K`. |
| `J`, `K` | Quêtes de guilde (addon 1.7.8) : **plus envoyées** depuis l'allègement du 08/12/2026 (les quêtes de guilde sont retirées du site). Un addon 1.7.8 qui ne les reçoit plus n'affiche simplement aucune quête. |

Les lignes `S`, `O`, `C`, `F`, `T`, `L`, `I`, `N`, `X`, `Q`, `H`, `Y`, `W`, `V`, `U`, `TB` et `TC` viennent après les autres (dans cet ordre) et **ne sont pas comptées par `END`** : un addon plus ancien les ignore sans signaler de texte incomplet. `Q` et `H` viennent donc après `X` et avant `Y`, et `Y` avant `W` ; `W`, `V`, `U`, `TB` et `TC` avant `M`. Les lignes `W` et `V` font **24 000 octets au plus** en tout (`MAX_BIS_BYTES`) : les mains d'abord (par prénom), puis les alts ; dès qu'un perso (et les provenances de ses objets pas encore écrites) ne tient plus, la liste s'arrête. `M` (persos du groupe) et `Z` (signature du site) ferment le bloc, juste avant `END`, hors du compte aussi : voir « Partage entre joueurs (signature du site) ». Avec la soft reserve cachée, un membre ne reçoit que ses propres réservations (les officiers les reçoivent toutes) : ce bloc n'est pas signé, il ne se partage pas entre joueurs. L'addon garde le texte de chaque bloc signé (de l'en-tête à `END`) pour le partager ; `M` peut lister plus de 40 persos.

L'addon s'en sert pour :

- **s'inscrire en jeu** : statut choisi par perso, envoyé au site par la ligne `S` du prochain `/fr export` ;
- **les infobulles** : « Recherché par / Connu par » sur l'objet patron, partout (sacs, butin, hôtel des ventes, lien dans le chat) ;
- **les sacs** : liste des patrons suivis présents, avec un bouton **Annoncer** ;
- **le butin** : quand on ramasse un patron suivi ou un BiS recherché, une fenêtre indique qui le recherche, avec **Annoncer au groupe** (message dans le raid ou le groupe, avec le lien de l'objet) ;
- **les sorties donjon** (lignes `X`) : sorties du jour et de demain ; l'inscription se fait sur le site ou sur Discord (pas en jeu en v1) ;
- **mon inscription** (lignes `Y`, addon 1.6.3) : lue dans la liste du site, y compris dans un bloc reçu d'un autre joueur.
- **les demandes de retrait** (lignes `Q` et `H`, addon 1.6.4) : une petite fenêtre à côté de la banque de guilde, pour les officiers et les banquiers ; lecture seule ;
- **les consommables** (ligne `U`, addon 1.7.9) : sans ligne `U`, l'addon ne compte pas les consommables du joueur pour cette guilde et ne lance pas d'appel en raid. Avec elle, il ne compte que si le perso connecté y est, et l'appel en raid ne compte et ne nomme dans le chat que les persos de la liste : ceux qui ne partagent pas ne sont jamais nommés. Les lignes `C` partent toujours (la liste de ce qu'il faut apporter reste visible).

Exemple de lignes `X` (le même texte sert aux tests du site, `packages/game-data/src/outings.test.ts`, et de l'addon) :

```
X;0f6c1d2e-0000-4000-8000-000000000001;1792105200;gnomeregan;Gnomeregan;29;38;Pikou;1/1/3;Bramm;Kaelys;Pikou,Tiblou,@mirka;Heal:Brindille;Toutes les quêtes : prenez-les avant d'entrer.
X;0f6c1d2e-0000-4000-8000-000000000002;0;other;Élite de la Vallée;;;Torvin;1/1/3;Torvin;;;;
```

**Ce que l'addon fait des lignes `X` (sorties donjon, addon 1.6.1).** L'addon lit chaque ligne `X` d'un bloc (avant `END` seulement ; hors du compte de `END`, un addon plus ancien l'ignore). Elle fait partie du texte signé, sans champ personnel : un bloc reçu d'un autre joueur apporte les mêmes sorties. Rien n'est envoyé au site ni aux autres joueurs, et il n'y a pas d'inscription en jeu en v1 (site ou Discord) :

- **onglet Sorties** (`/fr sorties`) : sorties du jour et de demain des groupes chargés (heure locale du jeu), « dès que complet » en tête du jour, puis par heure ; places par rôle (« libre » pour une place vide), inscrits, liste d'attente, note, créateur. Une sortie passée depuis plus de 2 h disparaît ; une sortie « dès que complet » reste jusqu'à la fin du lendemain du jour où le bloc a été généré. Mes persos (celui connecté et ceux du compte déjà vus par l'addon) sont reconnus par leur prénom : « ta sortie », « tu viens en DPS », « tu es en attente ». Sans sortie : « Crée-en une ou inscris-toi sur le site ou sur Discord. » ;
- **bandeau**, une fois par sortie (fermé : plus jamais pour elle), 15 min avant l'heure et jusqu'à 1 h après, ou dès qu'elle est complète pour « dès que complet » ; jamais en combat ni pendant une rencontre (caché, il revient après). Chez le **créateur** (un de mes persos) : « Gnomeregan à 21:00, complet », les inscrits (en ligne ou non, d'après la liste de guilde du jeu ; déjà dans mon groupe) et **Inviter les N** : `C_PartyInfo.InviteUnit` pour les inscrits qui sont des persos, pas déjà dans le groupe ni hors ligne, hors combat, seul ou chef du groupe ; sortie à 5 : 5 au plus, jamais de passage en raid ; sortie à 10 (addon 1.12.2) : la file de la Compo (`Compo.InviteQueue`), 4 invitations, passage en raid dès que le groupe compte 2 joueurs (tout de suite s'il est déjà formé), puis le reste, la file s'éteignant au bout de 5 min ; un `@pseudo` est donné « à inviter à la main ». Le même bouton est dans l'onglet, le jour même. Chez un **inscrit** : **Chuchoter <créateur>** ouvre la saisie d'un chuchotement au créateur, vide (rien n'est envoyé tout seul).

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



# Bloc du Journal (FRJ), version 1 : Journal de raid, du site vers le jeu (addon 1.12.0)

Le bloc FRG est plein (59 000 octets) : ce qui est propre à la guilde ou qui bouge dans le Journal de raid (Barrow Deeps,
Hyjal Summit, Onyxia's Lair) part dans un **second bloc signé**, un par groupe qui a quelque chose à dire. Les données de
base (boss, butin, tactiques) sont dans l'addon (`JournalData.lua`), pas dans ce bloc.

```
FRJ;1;<groupe>;<généré le>;<nom du groupe>
P;<raid>;<n>;<clé du boss>;<version>
Q;<raid>;<n>;<marqueur 1-8>;<rôle t|m|r|h|a>;<x>;<y>;<nom de la position>;<prénom>,<prénom>
K;<clé du boss>;<feuille>;<x>;<y>;<cadre x>;<cadre y>;<cadre l>;<cadre h>
C;<clé du boss>;<kills>;<objet>:<n>,<objet>:<n>
E;<clé du boss>;<bloc>;<version>;<point>|<point>
M;<prénoms des persos du groupe>
Z;<keyId>;<signature base64>
END;<nombre de lignes P, Q, K, C et E>
```

- **Place dans le texte** : dans tout texte servi (`GET /api/groups/:id/addon-export`, `GET /api/addon/export`,
  `GET /api/sync/frg`), **tous les blocs FRJ d'abord, puis tous les blocs FRG**. `F.ParseFRG` (addon 1.11.0 et avant)
  n'écoute rien avant le premier en-tête `FRG` : le bloc est ignoré et les groupes se chargent comme avant (test
  « parseur actuel » de `addon/tests/format_test.lua`). Placé **après** un FRG, il casserait le compte du dernier bloc
  (« Texte incomplet ») : jamais.
- **Clé du boss** : clé du Journal (`ony:onyxia`, `bd:del lynar songwood` : espaces et `:`, jamais `;`).
- **P et Q** : un plan de salle par boss d'un raid (`<n>` : numéro du plan dans le raid, à partir de 1) et ses positions
  (8 au plus, nom de 24 caractères, 10 persos, prénoms en jeu). Coordonnées entières de 0 à 1000. `<version>` : secondes Unix.
- **K** : place du boss sur la carte du raid, posée par un administrateur du site (page « Cartes des raids ») : numéro de la
  feuille (à partir de 1, dans l'ordre de `raid.sheets`), x et y, puis le cadre de la salle (x, y, largeur, hauteur) ; tout
  en entiers de 0 à 1000, en millièmes de la FEUILLE (largeur et hauteur de la feuille), y vers le bas. Le point sert à la
  carte du raid ; le cadre sert à l'image de la salle derrière le plan (l'image est la feuille recadrée). Sans cadre, les
  quatre derniers champs sont vides (`K;ony:onyxia;1;500;400;;;;`) : le plan garde un fond uni. Un boss sans ligne K n'a
  pas de point sur la carte.
- **Feuilles de carte (`sheets`)** : elles ne passent pas par le bloc FRJ, elles sont dans l'addon (`JournalData.lua`, fichier
  généré depuis `JOURNAL_SHEETS` de `packages/game-data/src/journal-maps.ts`) : par raid, `sheets = { { name, w, h, tiles } }`,
  `w` et `h` en pixels de la feuille (nord en haut). Chaque tuile : `file` (numéro de fichier du jeu, lu par `SetTexture`),
  `x`, `y`, `w`, `h` (rectangle qu'elle occupe sur la feuille, coin haut gauche, y vers le bas) et `rot` (0, ou 90 : l'image du
  jeu est tournée d'un quart de tour dans le sens horaire pour tenir dans ce rectangle, `SetTexCoord` à huit arguments).
  Aujourd'hui seul `ony` a une feuille (11 tuiles) ; un raid sans feuille : « Pas de carte pour ce raid » et un fond uni
  sous le plan.
- **C** : chances de butin, comptées sur `<kills>` kills de toutes les guildes du site (les mêmes pour chaque groupe) ; objets par numéro, triés.
- **E** : retouche d'un bloc de la tactique (`tank`, `heal`, `melee`, `ranged`, `spells`) par la guilde, points séparés
  par `|` (le site retire `;` et `|` de chaque point : `sanitizeTacticBlock`). Seulement les boss des raids du Journal à
  venir que le bloc FRG liste déjà, le raid le plus proche d'abord ; aucun raid à venir dans ces instances : aucune ligne E.
- **M, Z** : comme pour le FRG (mêmes persos ; même règle de signature). La forme canonique est celle du FRG, sans champ
  personnel (pas de ligne `R`) : `canonicalGroupBlock(text, "FRJ")`, `Sh.Parse(text, "FRJ")` côté addon. Un groupe dont
  le FRG n'est pas signé (soft reserve cachée) n'a pas de FRJ signé non plus.
- **Rien à dire** (ni plan, ni retouche, ni place, ni chance) : pas de bloc.
- **Taille** : 59 000 octets au plus (UTF-8, signature et END compris : `MAX_JOURNAL_BYTES`). Bloc trop gros, dans cet
  ordre : plans du raid le plus proche (un plan entier, P et ses Q, ou rien), puis K, puis C, puis E, puis les plans des
  autres raids, du plus proche au plus lointain ; ce qui ne tient plus est laissé de côté, jamais coupé.
- **Générateur** : `journalAddonExport` (`packages/game-data/src/journal-export.ts`), données de l'API
  `journalExportData` (`apps/api/src/lib/journal.ts`). Le test du site écrit `addon/tests/sample.frj`, signé avec la clé
  de test (comme `sample.frg`), relu par les tests Lua.
- **ETag de `/api/sync/frg`** : la date de génération du FRJ et sa signature n'en font pas partie (`frgEtag`), comme
  pour le FRG.
- **Roster Companion** : le texte est écrit tel quel dans `ForeverRoster_Data`. La notification « nouveautés prêtes »
  (`frg::changes`) ignore, à partir de la version qui suit la 0.4.0, tout ce qui n'est pas dans un bloc FRG. **Une
  Roster Companion 0.4.0 déjà installée** range les lignes du FRJ sous un groupe sans nom : quand le contenu du Journal
  change vraiment, sa notification dit « groupe « ? » » (les notifications sont coupées par défaut). Le texte, lui,
  arrive intact à l'addon.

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

Le site ne garde l'appel que si le suivi des consommables est allumé dans la guilde du raid, et seulement les lignes `K` des persos dont le joueur l'accepte (les autres sont écartées, même venant d'un ancien addon) ; la présence et le butin du bilan restent entiers. Couper le suivi efface les appels déjà gardés ; un joueur qui retire son accord en efface ses lignes.

**Lot K1 (addon 1.3)** : 9e champ de l'en-tête, `1` si celui qui a relevé est le chef de raid (il a distribué du butin avec l'addon, ou menait le raid au moins la moitié des relevés), `0` sinon. Roster Companion n'envoie tout seul que le bilan du chef ; un envoi automatique d'un autre officier ne remplace pas ce bilan (réponse `kept`). Collé à la main, le dernier bilan remplace toujours le précédent.

**Suivi du butin (addon 1.11.0)** : la ligne `L` gagne trois champs facultatifs, écrits seulement si l'un d'eux est rempli (sinon la ligne reste celle d'avant, et un site ou un addon plus ancien lit les huit premiers champs comme avant).

```
L;<id de l'objet>;<reçu par>;<heure unix>;<boss>;<méthode>;<réponse>;<détail>;<état>;<prévu pour>;<remis par>
```

- `état` : `wait` (le maître du butin garde l'objet, sans gagnant : il ne compte pour personne) ou `hand` (gardé pour un gagnant, à lui remettre) ou vide. Pour `hand`, `méthode`, `réponse` et `détail` portent l'attribution prévue.
- `prévu pour` : prénom du gagnant d'un objet `hand`.
- `remis par` : prénom de celui qui a remis l'objet au receveur noté (échange repéré).

**Journal de raid (addon 1.12.0)** : une ligne par boss vaincu pendant le relevé, après les lignes `L`, hors du compte de `END` (un site plus ancien l'ignore ; un bilan sans ligne `B` se lit comme avant).

```
B;<boss, nom donné par le jeu>;<heure unix>;<essais, kill compris>
```

Une ligne illisible est ignorée sans refuser le bilan. Le site garde la liste dans `raid_logs.kills` (60 boss au plus) ; un nouveau collage la remplace.
- Heures du bilan (début, fin, présence, `L`) : heure du serveur de jeu (`GetServerTime`) depuis 1.11.0, la même sur tous les PC du raid (le site rapproche deux relevés d'un même objet à 2 s près) ; sans elle, celle du PC.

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
| `LG;<objet>;<gagnant>;<méthode>;<réponse>;<détail>;<0\|1>` | maître du butin → raid | Suivi du butin (1.11.0) : attribution faite avec l'addon (« Donner », « Garder, à remettre »), notée par chaque relevé comme celle du maître du butin (`R.Award`). Méthode (20 caractères au plus, obligatoire), réponse (20), détail (40) ; dernier champ `1` : objet gardé pour être remis au gagnant (l'objet en attente chez le maître du butin devient « à remettre », pendant les 2 h de la fenêtre d'échange), `0` : attribution ordinaire (jointe à l'objet du gagnant dans les 10 min). Crue seulement du maître du butin du moment (méthode de butin du jeu) ; méthode illisible : du chef de raid ou d'un assistant (en groupe : du chef du groupe). Une attribution reçue ne fait pas du relevé celui du chef. Ses propres messages `LG`, `LM` et `LT` renvoyés par le jeu sont ignorés. Raid d'essai : rien ne part. |
| `LM;<objet>` | maître du butin → raid | « Pour moi » (1.11.0) : l'objet en attente le plus ancien de ce numéro chez l'expéditeur est à lui (méthode `ml`, détail « pour lui »). Cru comme `LG`. |
| `LT;<objet>;<donneur>;<receveur>;<n>` | donneur ou receveur → raid, sinon guilde | Échange fini (1.11.0, `TradeWatch.lua`) : `n` exemplaires (1 à 20) passent du donneur au receveur dans chaque relevé (le relevé en cours, sinon le dernier bilan fini depuis moins de 3 h). Envoyé au raid si l'on est en raid, sinon à la guilde (échange après le raid) ; ni l'un ni l'autre : pas envoyé. Cru seulement si l'expéditeur est le donneur ou le receveur, et si les deux sont dans la présence de ce relevé (vus dans le groupe pendant le raid, même partis depuis), par le raid comme par la guilde. Les deux joueurs peuvent l'envoyer : par clé objet + donneur + receveur, les exemplaires déjà déplacés dans les 60 s (par un message ou par mon propre échange) ne le sont pas deux fois. Limite connue : deux vrais échanges identiques (même objet, même donneur, même receveur) dans les 60 s ne comptent qu'une fois ; un officier corrige avec « Changer le receveur ». |
| `PR`, `PB`, `PQ` | chef ou assistant → raid ; tous (`PQ`) | Plan de salle du Journal (1.12.0) : retouche des joueurs d'une position, plan montré, rattrapage de qui arrive en cours de soirée. Voir « Plan de salle du Journal » sous « Plan des soins ». |
| `SHV`, `SHQ`, `SHD` | guilde, raid, chuchoté | Partage des données du site entre joueurs (1.6) : voir « Partage entre joueurs (signature du site) ». |
| `SHW` | guilde | Demande à la connexion « qui a les données du site ? » (1.6.3) : même section. |
| `SUP`, `SUA`, `RLY` | guilde, chuchoté | Relais des inscriptions faites en jeu (1.6.3) : voir « Relais des inscriptions faites en jeu ». |
| `TVI` … `TVX`, `TVD`, `TVL`, `TVK` | chuchoté, guilde | Taverne, death roll (1.10.0) : voir « Taverne : messages entre addons ». |

Les jets (soft reserve, MS / OS, jet libre) passent par `/roll` : l'addon du maître du butin lit le message du jeu (`RANDOM_ROLL_RESULT`, dans la langue du client), ne compte que le premier jet de chacun et le bon dé (100, ou 99 en OS), ajoute le bonus SR+ ; en cas d'égalité, seuls les ex æquo relancent.


# Taverne : messages entre addons (addon 1.10.0)

Death roll entre deux joueurs (`TavernCore.lua` : le duel et le solde, sans API du jeu ; `Tavern.lua` : branchement au jeu ;
spec : `docs/superpowers/specs/2026-12-14-taverne-design.md`). Préfixe `FRoster`, champs séparés par « ; », 255 octets au
plus (un message plus long n'est pas envoyé), jamais traduits. Les chuchotements passent par la file prioritaire du raid
(`RA.Send` : nouvel essai si le jeu refuse pour la limite ou une rencontre de boss), au nom complet de l'autre joueur
(`RA.WhisperName`, ou le nom brut donné par le jeu pour répondre) ; `TVD` et `TVL` par la file de fond (`RA.SendLow`, jamais
en combat), sur la guilde ; `TVK` aussi par la file de fond. Un message de duel n'est pris que de l'adversaire de ce duel
(prénom de l'expéditeur donné par le jeu) et sur son canal (chuchoté, ou guilde pour `TVD` et `TVL`) ; les messages de
guilde que le jeu renvoie à leur expéditeur sont ignorés. **Aucun jet ne vient d'un message** : seulement du chat
(`RANDOM_ROLL_RESULT`, « Prénom Nom », « Prénom-Royaume » ou le prénom : rapporté au prénom).

| Message | Canal, qui l'envoie | Contenu |
|---|---|---|
| `TVI;<duel>;<départ>;<enjeu>;<mise>` | chuchoté, lanceur → adversaire | Défi. Enjeu `j` (jetons), `o` (or, mise en pièces d'or) ou `r` (pour rien, mise `0`) ; départ de 2 à 1 000 000 ; mise de 1 à 1 000 000 000. Défi qui tombe au bout de 60 s des deux côtés. |
| `TVA;<duel>;<0\|1>` | chuchoté, adversaire → lanceur | `0` : défi reçu, l'addon est là (réponse automatique tout de suite ; sans elle, l'adversaire est « sans l'addon » au bout de 2 s : jetons impossibles, or et pour rien suivis au chat seul) ; `1` : accepté. |
| `TVR;<duel>;<raison>` | chuchoté, adversaire → lanceur | Refus : `refused` (le joueur), ou tout seul : `busy` (déjà en duel), `balance` (mise au-dessus de son solde), `notokens` (pas de jetons entre nous : Taverne coupée, absent de `TB`, prénom en double `?`), `invalid`, `timeout`, `reload`, `combat`, `boss`, `chat` (le jeu cache le chat), `off` (option « Recevoir les défis » coupée). |
| `TVJ;<duel>;<n°>;<valeur>;<max>` | chuchoté, joueur → l'autre | Mon jet n° n, vu dans mon chat. Jamais compté : sert seulement à voir qu'un jet n'a pas été vu (alerte à 10 s, duel annulé sans perte à 60 s). |
| `TVF;<duel>;<empreinte>` | chuchoté, joueur → l'autre | Ma fin (le 1 vu dans mon chat) : empreinte de la suite des jets (`<nombre en base 36>.<somme>.<somme>`). Égales : réglé ; différentes : contesté, rien ne compte. |
| `TVQ;<duel>` | chuchoté, joueur → l'autre | Où en es-tu ? Reprise après un /reload (suites égales : le duel reprend ; sinon, ou sans réponse en 60 s : annulé sans perte) ; 5 et 15 s après le 1 si l'empreinte de l'autre n'est pas arrivée. |
| `TVS;<duel>;<jets vus>;<empreinte>` | chuchoté, joueur → l'autre | Réponse à `TVQ` ; aussi la réponse à un `TVF` arrivé avant que j'aie vu la fin. |
| `TVX;<duel>;<raison>` | chuchoté, joueur → l'autre | Arrêt : annulé (`boss`, `unseen`, `idle`, `reload`, `timeout`, `cancel`…), `contested` (suites différentes), `noaddon` (ferme un défi arrivé après les 2 s), `gone` (duel inconnu). |
| `TVD;<duel>;<a>;<b>;<enjeu>;<mise>;<départ>` | guilde, lanceur | Début d'un duel (aussi « sans l'addon ») : les membres de la guilde avec l'addon qui voient les jets dans leur chat le suivent en spectateurs. |
| `TVL;<duel>;<gagnant>;<l\|w>;<mise>;<départ>;<jets>;<fin>` | guilde, **le perdant seulement** | Perte en jetons confirmée par le perdant (après l'accord des empreintes, ou seul au bout de 30 s sans réponse de l'autre addon). `l`/`w`, jets (base 36, ou `~n` au-delà de 255 octets) et fin (secondes Unix) comme la ligne FRC `DL`. Le perdant l'envoie à la fin ; sans l'appli, de nouveau à la connexion (40 à 60 s après, si elle n'est pas confiée ou l'est depuis plus de 6 h) et à l'annonce d'un relais (`RLY` couvrant son groupe : 2 à 6 s après, au plus une fois par minute, celles pas encore confiées), 10 au plus d'un coup, tant que l'accusé du site (`TC`) ne la liste pas. Chez les autres : gardée une fois par duel (soldes du classement, « gagné » chez le gagnant) seulement si l'expéditeur, donné par le jeu, est un des deux joueurs annoncés (`TVD`, ou le duel qu'on a joué), si le gagnant n'est pas l'expéditeur et si la suite des jets est cohérente (comme `checkDuelRolls`). |
| `TVK;<duel>` | chuchoté, officier → perdant | « Ta perte est gardée, je la transmets au site. » Pris seulement d'un officier du groupe du duel (ligne `O`) : « confié à <officier> » chez le perdant (le premier ; une perte confiée depuis plus de 6 h prend le suivant). |

**Identifiant d'un duel** : lettres ASCII du prénom du lanceur (accents retirés, 12 au plus, `x` sinon), heure du serveur en
base 36, compteur en base 36 (ex. `Vespert0z8kg1`), `[A-Za-z0-9]`, 21 caractères au plus. Un duel par perso à la fois
(défi reçu en duel : `TVR;…;busy`).

**Remontée au site.** La perte en jetons reste dans la sauvegarde du perdant (`ForeverRosterDB.tavern`, commune au compte)
jusqu'à l'accusé du site (`TC` liste le duel, compté ou refusé) ou 14 jours (« pas confirmé ») : une ligne `DL` dans le bloc
FRC du **perso connecté** (comptée dans son empreinte ; ni le Ctrl+C ni l'accusé de l'appli ne l'oublient ; l'accusé `TC`
la retire sans faire repartir le perso), et `TVL` sur la guilde. Un **officier avec l'appli** (option « Transmettre au site
les inscriptions et les duels de la guilde », `Relay.Eligible`) qui entend un `TVL` le garde
(`ForeverRosterDB.tavern.relayed[<duel>] = { group, line, name, from, got }`, 100 au plus) et l'écrit en ligne `DL` dans le
bloc de son perso connecté, puis répond `TVK`, si : le moteur a gardé le `TVL` (contrôles ci-dessus), il est officier
(ligne `O`) d'un groupe à Taverne allumée (`TB`) dont le perdant et le gagnant sont membres (ligne `M`), aucun des deux
n'est un de ses persos (un officier gagnant ne relaie pas sa propre victoire), et le perdant n'est pas l'homonyme d'un
membre de la liste de guilde relevée : `TVL` ne porte pas de GUID, l'addon compare le **nom complet de l'expéditeur** donné
par le jeu (« Greta-Martel ») à celui des membres de ce prénom ; le membre de ce nom → son GUID ; des membres de ce prénom,
tous d'un autre nom de famille → refusé (un homonyme pas encore dans la liste ne fait pas compter sa perte sous le GUID d'un
autre) ; expéditeur sans nom de famille (ou liste sans nom de famille) : le GUID du seul membre à ce prénom, sinon vide.
GUID du gagnant : toujours vide (le `TVL` ne donne que son prénom ; jamais deviné : le site retrouve le perso à ce prénom
dans la guilde et refuse un prénom porté par deux joueurs). Dans mes propres lignes `DL`, GUID de l'adversaire : le membre
de la liste au nom complet donné au défi ou par le jeu (vide si la liste n'a qu'un homonyme), sinon le seul membre à ce
prénom, sinon vide (jamais le GUID d'un de mes persos). Sinon : ignoré,
raison au journal de `/fr partage`. Redit : `TVK` de nouveau, une seule ligne. Oubliée à l'accusé `TC` de ce groupe ou au
bout de 14 jours. Le réglage « relais » du site (`users.game_relay`) ne s'applique pas aux duels (jouer en jetons, c'est
accepter).

**Pas de duel** en combat, pendant une rencontre de boss (`ENCOUNTER_START` annule sans perte un duel en cours :
`TVX;…;boss`) ni quand le jeu cache le chat (message système illisible : 60 s). L'or ne passe jamais par l'addon : « Payer »
ouvre l'échange avec ce joueur (cible, ou membre du groupe) et pose la somme si le jeu le permet ; la dette est réglée quand
un échange avec lui se termine avec au moins la somme. « Ce joueur » : même prénom, et même nom de famille quand on connaît
les deux (nom donné au défi ou nom brut de l'expéditeur ; `UnitName`) : un homonyme n'est ni la cible ni payé. Le solde en
jeu ne compte que les duels du groupe à Taverne du perso connecté (registre commun au compte).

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

# Roster : l'addon pour WoW Retail (retiré)

L'addon Roster (WoW Retail, lots R3 et R4) et ses formats `RRG`, `RRR` et `RRB` ont été retirés le 08/12/2026 avec
l'adresse roster.sleyvazh.fr (allègement du site). Leur description et leur code sont dans l'archive gardée par Flo
(`forever-roster-avant-allegement-dab3cb1.zip`), point de départ du futur addon de conseil du butin pour Retail.

# Partage entre joueurs (signature du site)

Décidé avec Flo le 12/10. Avant : chaque joueur cliquait « Copier pour le jeu » et collait dans l'addon avant chaque raid. Maintenant **un** joueur colle (ou reçoit par Roster Companion) et l'addon partage les données de chaque groupe avec les joueurs de la guilde connectés et ceux du raid (pour ceux hors de la guilde) qui ont l'addon. Le **site signe** chaque bloc (RSA 2048, PKCS#1 v1.5, SHA-256) ; chaque addon vérifie avec la clé publique compilée dans l'addon. Signé, plus récent que le mien et d'un groupe dont je suis membre : appliqué tout seul, d'où qu'il vienne. Le reste est ignoré, jamais appliqué. Un bloc non signé (ancien site, pas de clé sur le serveur) n'est jamais partagé. Les deux addons (Forever Roster et Roster), mêmes règles.

## Plan des soins (lignes G et A, FRG, addon 1.8.0)

Hors du compte de END (un addon plus ancien les ignore), après les lignes du lot G (C, F, T, L, I), avant M et Z ;
signées avec le reste du bloc (aucun champ personnel).

```
G;<raidId>;<n>;<boss>;<encounterId>;<npcIds>;<version>
A;<raidId>;<n>;<prénom>;<tanks>;<groupes>;<dissipations>;<d>;<consigne>
```

- `n` : 0 = plan de base (boss vide), 1 et plus = plan propre au boss nommé ; `encounterId` et `npcIds` (« , ») comme
  la ligne F, vides si inconnus. `version` : heure (secondes Unix) de la dernière modification de CE plan sur le site ;
  l'addon la compare aux retouches faites en jeu (`GetServerTime()`) : la plus récente l'emporte, plan par plan.
- `A` : une ligne par joueur du plan. Prénom en jeu (perso du groupe, ou nom d'inscription d'un invité Discord) ;
  tanks en prénoms séparés par « , » ; groupes « 1,3 » ; dissipations en lettres dans l'ordre `m` (magie), `c`
  (malédiction), `p` (poison), `d` (maladie) ; `d` dans le champ suivant = « dissipations seulement » ; consigne ≤ 120
  caractères, sans « ; » ni « | ».
- Seulement pour les raids dont l'heure est dans [maintenant − 12 h, maintenant + 24 h], au plus 12 000 octets de
  lignes G et A par bloc (`MAX_HEAL_BYTES`), et seulement la place qui reste pour que le bloc entier tienne sous
  59 000 octets avant la signature (`MAX_SHARED_BYTES` : un bloc de plus de 60 000 octets ne se partage plus) : raids
  par heure, base puis plans propres ; le premier plan qui ne tient plus arrête la liste.
- Retouches en jeu (messages du raid, préfixe `FRoster`, Heals.lua) : `HR;<8 premiers caractères de l'id du raid>;<version>;<i>;<k>;<morceau>`
  (k morceaux d'un texte de lignes `G;<n>;<boss>;<encounterId>;<npcIds>` et `A;<n>;<prénom>;…` comme ci-dessus sans
  l'id du raid), `HB;<raid>;<b|p|>;<boss>` (plan affiché chez tous : b base, p plan du boss, vide : boss ciblé),
  `HQ;<raid>;<version>` (arrivée en cours de soirée : le chef, sinon un assistant, renvoie au raid toutes les retouches
  plus récentes). Acceptées seulement d'un chef ou d'un assistant ; un plan est repéré par son boss (le numéro n'est
  qu'un ordre) ; la plus récente l'emporte, plan par plan, contre la version du site.
- Bornes : 31 plans par raid (base + 30), 24 lignes par plan, 6 tanks par ligne.
- Notes de strat (addon 1.9.0, Strat.lua, même mécanisme commun : RaidDocs.lua) : `NR;<raid>;<version>;<i>;<k>;<morceau>`
  (k morceaux d'un texte de lignes `F;<n>;<rencontre>;<PNJ>;<nom>`, `T;<n>;<intitulé>;<persos>;<consigne>;<o>` et
  `D;<n>;<rappel>`, comme les lignes F, T et D du bloc sans l'id du raid), `NB;<raid>;<p|>;<boss>` (fiche montrée à tout
  le raid), `NQ;<raid>;<version>` (arrivée en cours de soirée). Mêmes règles que les soins (chef ou assistant, la plus
  récente l'emporte, fiche par fiche, contre la version du site de la ligne `F`) ; sauvegarde `stratEdits`, effacée 12 h
  après l'heure du raid. Bornes : 12 lignes par fiche, 10 persos par ligne, 3 lignes de rappel.
- Plan de salle du Journal (addon 1.12.0, Plans.lua, même mécanisme commun : RaidDocs.lua) : `PR;<raid>;<version>;<i>;<k>;<morceau>`
  (k morceaux, 40 au plus, d'un texte de lignes `P;<n>;<clé du boss>;<version>` puis, une par position,
  `Q;<n>;<marqueur>;<rôle>;<x>;<y>;<nom>;<prénoms,>` : les lignes P et Q du bloc `FRJ` sans le champ du raid ; `<version>` =
  heure du serveur de jeu à l'envoi), `PB;<raid>;<p|>;<boss>` (plan montré à tout le raid : `p` plan du boss, vide : boss ciblé),
  `PQ;<raid>;<version>` (arrivée en cours de soirée : le chef, sinon un assistant, renvoie au raid les retouches plus
  récentes que la version donnée). `<raid>` : les 8 premiers caractères de l'id du raid. Envoi : « Envoyer au raid » de
  l'onglet **Journal** › **Plan**, chef ou assistant seulement ; pendant un combat de boss, l'envoi attend la fin du combat.
  Acceptés seulement d'un chef ou d'un assistant, pour le raid en cours ; la retouche la plus récente l'emporte, plan par
  plan (repéré par la clé du boss, le numéro n'est qu'un ordre), contre la version du site. Sauvegarde `planEdits`,
  effacée 12 h après l'heure du raid.
  - **En jeu, seuls les joueurs d'une position changent** : marqueur, nom, rôle et coordonnées viennent toujours du site. Dans
    une retouche reçue, les positions sont reliées à celles du site par leur marqueur et seuls leurs prénoms sont repris ;
    une position que la retouche n'a pas garde ses joueurs du site ; un boss sans plan du site est ignoré. Un joueur est dans
    une seule position à la fois.
  - **Bornes** : 8 positions par plan (un marqueur une seule fois), 10 joueurs par position, nom de position de 24
    caractères, prénoms de 40 ; ni `;`, ni `|`, ni `,` dans un champ (remplacés par une espace).
  - **`PB`** : la lecture existe (même code que `HB` et `NB`), mais en 1.12.0 aucun bouton du volet Plan ne l'envoie ; le
    plan affiché suit la rencontre, sinon le boss ciblé ou choisi dans le Journal.
  - **Annonce** : « Annoncer » écrit une ligne par position dans le chat du raid (`{rt1} Tank : Gorrak, Brakka`), sans message
    d'addon ; elle ne part pas pendant une rencontre. (`Plans.lua` sait aussi chuchoter leur place aux joueurs sans l'addon,
    `P.Whisper` ; aucun bouton ne l'appelle en 1.12.0.)

## Lignes M et Z (FRG)

```
M;<persos du groupe, séparés par des virgules>
Z;<keyId>;<signature base64>
```

- Après toutes les autres lignes du bloc, **juste avant `END`**, et **pas comptées par `END`** : un ancien addon les ignore.
- `M` : tous les persos rangés dans le groupe sur le site (mains et alts des membres actuels), écrits comme la ligne `O` du format : prénom seul (`Greta`) ; sans doublon, triés. **Toujours là**, même vide (`M;`) et même sans signature. L'addon qui reçoit le bloc d'un autre joueur ne le garde que si l'un de ses persos y est. `M` fait partie du texte signé.
- `Z` : seulement si le serveur a une clé (`SYNC_SIGNING_KEY`, voir docs/operations.md). Dernière ligne avant `END`.
- Exception : un bloc FRG avec un raid en soft reserve **cachée** n'est pas signé (chacun y reçoit des réservations différentes, qui ne doivent pas passer à d'autres) : ce groupe n'est pas partagé, chacun colle le sien comme avant.
- Exemple signé avec la clé de test : `addon/tests/sample.frg` (deux groupes, écrit par `packages/game-data/src/share.test.ts`) ; déterministes (signature PKCS#1 v1.5).

## Forme canonique (ce qui est signé)

Lignes du bloc de l'en-tête (`FRG;…`) à la dernière avant `Z`, sans `Z` ni `END` :

- chaque ligne sans `\r`, espaces et tabulations retirés au début et à la fin (lignes vides omises) ;
- **champs personnels vidés** dans les lignes `R` (champ 1 = `R`) : champs 5 et 6 (mon statut, mon perso) ; les séparateurs restent (`R;<raid>;<date>;<nom>;;;journal` en FRG). Seuls les champs présents sont vidés (le site écrit toujours tous les champs) ;
- lignes jointes par `\n`, sans `\n` final, en octets UTF-8.
- (FRG, 1.6.3) les lignes `Y` (liste des inscrits) font partie du texte signé sans autre traitement : elles ne contiennent aucun champ personnel.
- (FRG, 1.6.4) les lignes `Q` (demandes de retrait en cours) et `H` (banquiers) aussi : elles ne contiennent aucun champ personnel, le même texte sert tous les membres.

Ainsi le bloc d'un joueur vaut pour tous les membres : deux joueurs du même groupe, au même moment, ont la même forme canonique et la même signature. Un bloc dont les champs personnels sont déjà vides est sa propre forme canonique. Code : `canonicalGroupBlock(text, kind)` et `splitGroupBlocks(text, kind)` dans `packages/game-data/src/share.ts` (partagés par l'API et les tests).

## Signature et keyId

- Signature : RSASSA-PKCS1-v1_5 avec SHA-256 sur les octets de la forme canonique, en base64 standard avec `=` (344 caractères pour une clé de 2048 bits).
- `keyId` : 8 premiers caractères hexadécimaux (minuscules) du SHA-256 du module RSA (octets big-endian, sans zéro de tête).
- Clé de **test** (tests seulement, jamais dans un zip) : `addon/tests/fixtures/site-test-key.pem` (privée, PKCS#8), `site-test-key.pub.pem`, `SiteKeyTest.lua` ; keyId `a3de5db8`. Les tests de l'API et les tests de bout en bout (`e2e/start.mjs`) signent avec elle.
- Clés publiques dans les addons : `addon/shared/SiteKey.lua` (chargé par le `.toc`, avant `Share.lua`) : `ns.SITE_KEYS["<keyId>"] = { n = "<module hexadécimal>", e = 65537 }`, écrit par `node scripts/site-key.mjs <clé publique.pem> --write` (plusieurs clés possibles lors d'un changement de clé). Vide tant que la clé de production n'y est pas : l'addon n'annonce rien et n'accepte rien.
- `GET /api/sync/key` (sans connexion) : `{ keyId, publicKey }` (PEM de la clé publique) ; 404 si le serveur n'a pas de clé.
- `GET /api/sync/frg` (Roster Companion) : blocs signés comme « Copier pour le jeu » ; l'`ETag` ignore la date de génération et la signature (qui change avec elle) mais garde le keyId.

## Messages entre addons (SHV, SHQ, SHD, SHW)

**Empreinte des données (Forever Roster 1.7.5)** : l'annonce devient `SHV;<kind>;<groupe>;<at>;<len>;<e>`, où `<e>` est l'empreinte des données sans leur date : les 8 premiers caractères hexadécimaux du SHA-256 du texte canonique (champs personnels vidés, sans les lignes `Z` et `END`) dont la date de l'en-tête est vidée (`FRG;1;<groupe>;;<nom>`). `<at>` est l'heure où le joueur a pris le bloc sur le site : deux joueurs qui chargent les mêmes données à quelques secondes d'écart ont deux dates, et la même empreinte. À la réception, si l'empreinte annoncée est celle de mon bloc signé : annonce plus récente, je ne demande rien (une ligne au journal) ; annonce plus ancienne, je ne réponds pas par la mienne. Sans empreinte, ou mal formée (pas 8 caractères hexadécimaux) : comme avant. Une ancienne version ignore le champ en plus. Une diffusion qui passe sur le canal (demandée par un autre) est toujours prise si elle est plus récente. La date des blocs ne change pas : elle sert aussi à l'addon pour savoir si le site a vu une inscription faite en jeu.

**Format compressé (Forever Roster 1.7.4, `addon/ForeverRoster/Share.lua`)** :

| Message | Sens | Contenu |
|---|---|---|
| `SHQ;<groupe>;<at>;<canal>;z` | chuchoté à celui qui annonce | Le `z` final : « je lis le format compressé ». Une ancienne version l'ignore et répond en clair. |
| `SHZ;<groupe>;<at>;<i>;<n>;<morceau>` | diffusion, GUILD ou RAID, préfixes `FRosterS1` à `FRosterS3` | Morceau `i` sur `n` du texte partagé compressé : `deflate` brut (LibDeflate, niveau 5), puis encodé pour le canal des addons (`EncodeForWoWAddonChannel` : aucun octet nul). Le morceau est le reste du message, octets quelconques. |

- **Choix du format** : la diffusion part 0,5 à 3 s après la première demande ; compressée si toutes les demandes entendues d'ici là portent `z`, en clair (`SHD`) sinon. Une diffusion compressée récente n'empêche pas une diffusion en clair demandée par une ancienne version ; une diffusion en clair récente (moins de 60 s) vaut pour tous.
- **Réception** : morceaux dans n'importe quel ordre, mêmes limites que `SHD` (400 morceaux, 60 000 octets, 2 textes par expéditeur, 120 s), puis décodage et décompression par `Inflate.lua`, qui s'arrête à 60 000 octets de sortie. Le texte obtenu suit ensuite le même chemin que `SHD` (plus récent, membre, signature du site). Illisible, ou signature fausse : l'ancien format est redemandé à l'expéditeur (`SHQ` sans `z`), une fois par version. Après 20 versions illisibles dans la session (`Sh.Z_FAILS` : un joueur qui en fabrique, ou une compression fautive), le format compressé est coupé jusqu'à la fin de la session : demandes sans `z`, `SHZ` ignorés ; les diffusions de ce joueur, elles, ne changent pas. Sans la bibliothèque (`zOn` de l'adaptateur) : tout en clair, et pas de `z` dans les demandes.
- **Envoi** (`Raid.lua`, `RA.SendBulk`) : chaque préfixe a son allocation (10 d'affilée, puis 1 par seconde) ; débit total plafonné comme ChatThrottleLib (4 000 octets d'affilée, puis 800 par seconde, 40 octets comptés en plus par message) ; rien en combat, après les messages du raid, attente si le jeu bloque, 10 min au plus. Les messages `SHV`, `SHQ`, `SHW` et `SHD` restent sur `FRoster`.
- **Mesures** (jeu simulé) : 4 200 octets, 7 à 10 morceaux partis d'un coup au lieu de 22 en 18 s ; 20 000 octets, 29 à 47 morceaux en 6 à 13 s au lieu de 104 en 100 s.

Préfixe de l'addon (`FRoster`) et sa file d'envoi ; chaque message ≤ 255 octets.

| Message | Sens | Contenu |
|---|---|---|
| `SHV;<kind>;<groupe>;<at>;<len>` | annonce, GUILD ou RAID | « J'ai le groupe `<groupe>` généré à `<at>` » (`kind` : `FRG` ; `len` : taille en octets). Seulement pour un bloc **signé**. Envoyé sur GUILD 20 à 40 s (au hasard) après la connexion et juste après un collage ou de nouvelles données ; sur RAID en rejoignant ou en formant un raid. |
| `SHQ;<groupe>;<at>` | chuchoté à celui qui annonce | « Envoie, j'ai `<at>` » (0 : rien). Seulement si le `<at>` annoncé est plus récent que le mien ; sans données pour ce groupe, une fois par groupe et par session au plus. |
| `SHW;<kind>` | demande, GUILD | « Qui a les données du site ? » (1.6.3) : envoyée **25 à 45 s** (au hasard) après la connexion, une fois par session, en guilde seulement, partage activé ou non (on reçoit toujours). Forever Roster seulement (`Share.Want`) ; Roster (Retail) comprend `SHW` mais n'en envoie pas. Qui l'entend (même `kind`), a le partage activé et détient au moins un bloc signé répond par `Share.Announce("GUILD", true)` **1 à 5 s** plus tard : un groupe annoncé sur GUILD par n'importe qui depuis moins de 60 s est réannoncé à la fin de ce délai (le demandeur vient de se connecter, il a pu manquer l'annonce) ; en pratique un seul joueur répond. Un même expéditeur de `SHW` n'est écouté qu'une fois par 300 s (`Share.WANT_GAP`). Ensuite le chemin d'avant : `SHV`, `SHQ`, `SHD`. |
| `SHD;<groupe>;<at>;<i>;<n>;<morceau>` | diffusé sur le canal de l'annonce | Morceau `i` sur `n` du texte partagé (forme canonique, puis la ligne `Z`, puis `END`). Une seule diffusion, sur le canal où l'`SHV` demandé a été annoncé, après 0,5 à 3 s au hasard, annulée si quelqu'un d'autre diffuse déjà cette version ou une plus récente ; une diffusion d'une même version par canal et par 60 s au plus. |

À la réception : morceaux réassemblés (abandon après 120 s), signature vérifiée (`keyId` connu de `ns.SITE_KEYS`, signature valable sur la forme canonique), `at` plus récent que le mien, et l'un de mes persos dans `M` ; alors l'addon applique les données en gardant **mes** champs personnels (mon statut et mon perso pour chaque raid, d'après mes données précédentes). Les données appliquées restent signées et peuvent être relayées à leur tour.

**Bloc du Journal (`FRJ`, Forever Roster 1.12.0, seconde instance `ns.ShareJ` de `Share.lua`)** : le bloc signé du Journal de raid se partage comme celui de la guilde (annonce, demande, diffusion, vérification, `M`, option « Partager les données du site… » : la même). Il a ses propres codes pour ne rien faire de plus qu'ignorer chez une version publiée (le groupe du Journal a le même identifiant que celui de la guilde : un message sans sorte serait lu par l'autre instance) :

| Message | Sens | Contenu |
|---|---|---|
| `SHV;FRJ;<groupe>;<at>;<len>;<e>` | annonce, GUILD ou RAID | Comme `SHV` de la guilde, avec `kind` = `FRJ` ; les versions publiées reviennent sur le `kind` et ne font rien. Un bloc sans ligne `Z` n'est jamais annoncé. |
| `SJQ;<groupe>;<at>;<canal>[;z]` | chuchoté à celui qui annonce | Comme `SHQ`. |
| `SJD;<groupe>;<at>;<i>;<n>;<morceau>` | diffusion, GUILD ou RAID, préfixe `FRoster` | Comme `SHD`. |
| `SJZ;<groupe>;<at>;<i>;<n>;<morceau>` | diffusion, GUILD ou RAID, préfixes `FRosterS1` à `FRosterS3` | Comme `SHZ`. |

- **Versions publiées (1.7.3, 1.11.0)** : leur `Raid.lua` n'a de gestionnaire que pour `SHV`, `SHQ`, `SHD` et `SHW` sur `FRoster`, et ne remet à `Share.lua` que les `SHZ;` des préfixes réservés : un `SJQ`, `SJD` ou `SJZ` est jeté sans rien lire ni rien envoyer (rien en mémoire, rien au journal, aucun échec de décompression compté). Leurs échanges du bloc de la guilde ne changent pas (testé avec les `Share.lua` publiés : `addon/tests/fixtures/Share-1.7.3.lua` et `Share-1.11.0.lua`).
- **Réception** : le bloc reçu et vérifié (signature du site, un de mes persos dans `M`) passe par `Journal.Load(texte, "partage", expéditeur)` : plus récent (`at` strictement) que le mien, sinon refusé. `origin.from` garde le prénom de l'expéditeur. Relais sur l'autre canal 2 à 6 s après, comme pour la guilde.
- **`SHW`** : il n'y a pas de `SHW;FRJ` envoyé ; qui répond à un `SHW;FRG` (1 à 5 s plus tard) annonce aussi son bloc du Journal.
- **Un transfert à la fois par joueur** : le Journal n'est demandé à un joueur qu'une fois fini le transfert du bloc de la guilde avec lui (`Share.Busy` ; nouvel essai toutes les 5 s, 2 min au plus, puis la demande part quand même). Les deux instances ont chacune leurs limites (60 000 octets, 400 morceaux, 2 textes par expéditeur) et le même débit de la file de fond.

Option de l'addon (onglet Options) : « Partager les données du site avec la guilde et le raid », activée d'office ; désactivée, l'addon n'annonce et n'envoie plus rien (il reçoit toujours). L'onglet Synchro indique, pour chaque groupe, d'où viennent les données (« collées », « reçues de X ») et quand.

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

- **Éligible** si : appli active, option « Transmettre au site les inscriptions et les duels de la guilde » activée (`ForeverRosterDB.relaying ~= false`), en guilde (`Relay.Eligible`) ; et, pour un groupe donné, un de mes persos dans sa ligne `O` (officiers, ligne signée du FRG : `Relay.Officer`). Le site revérifie le rôle.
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
