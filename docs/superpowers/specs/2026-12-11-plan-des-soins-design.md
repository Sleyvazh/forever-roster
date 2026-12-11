# Plan des soins — conception

**Statut** : conception validée par Flo le 12/12/2026 (après relecture « constructeur »).
Maquettes validées par Flo : site v4 (`maquette-soins-site-v4.png`),
jeu v3 (`maquette-soins-jeu-v3.png` : cadre, contenus, retouche) et v4 (`maquette-soins-jeu-v4.png` : apparence), dans
`C:\Users\audre\Pictures\WoWicons\Claude outputs`. Approche choisie par Flo : **A · dans la préparation du raid**.

## Pourquoi

Aujourd'hui, à Kill Brill, la répartition des soins (Flo a coché les quatre) :

- est **annoncée à l'oral ou au chat, puis oubliée** ;
- **n'existe pas du tout** certains soirs ;
- **change à chaque boss** ;
- **prend du temps à préparer**.

Le but : un plan préparé vite sur le site, que chaque joueur retrouve en jeu sans rien demander, que le chef corrige en
jeu en quelques clics quand un soigneur manque. Flo : « j'ai besoin que ça soit bien fait ». Plus tard, le même système
servira à des **notes de strat préchargées** (demande de Flo du 11/12) : les briques communes doivent rester séparables.

## Ce qui existe

- **Préparation du raid** (lot G, `packages/game-data/src/prep.ts`, colonne `raids.prep`) : consommables et **fiches de
  boss** (`BossSheet` : nom, `encounterId`, `npcIds`, lignes libellé / persos / texte). Reprise toute seule du dernier
  raid du groupe qui porte le même nom (`inheritPrep`, `apps/api/src/lib/prep.ts`). Routes `GET/PUT
  /groups/:id/raids/:raidId/prep` (`routes/prep.ts`) : lecture pour les membres, écriture pour les officiers
  (`requireRole(..., "officer")`). Onglet « Préparation » de la page du raid (`RaidPrep.tsx`).
- **Boss connus** : `RAID_INSTANCES` (Hyjal Summit : 13 boss, sans identifiants pour l'instant ; l'addon apprend leurs PNJ
  au premier combat).
- **Compo** : `raids.slots` (`RaidSlot` : groupe, place, perso ou inscription) ; rôle déduit de la spé de l'inscription
  (`specDef(cls, spec).role`).
- **Site → jeu** : bloc FRG du groupe (`groupExport`, `routes/addon.ts` ; texte dans `groupAddonExport`,
  `packages/game-data/src/addon.ts`), lu par `Format.lua`. Il arrive par Roster Companion, la synchro ou le
  copier-coller, puis **se partage entre joueurs du raid et de la guilde avec la signature du site** (lignes M et Z,
  `Share.lua`). Les lignes nouvelles se placent hors du compte de END : un ancien addon les ignore.
- **En jeu** (`Raid.lua`) : `RA.Current()` (raid du site en cours), fiches de boss affichées en ciblant le boss avant le
  pull (`RA.SheetFor`, PNJ appris au premier combat), annonce au chat (`RA.Say`, découpage `RA.Chunks`), messages entre
  addons du raid (préfixe `FRoster`, file d'envoi qui **attend la fin d'une rencontre de boss** : le jeu bloque les
  messages d'addon pendant le combat), qui a l'addon (`VQ` / `VR`, `RA.versions`), chef ou assistant (`isLeader`).
  Raid d'essai (`Test.lua`, `RA.test`). Onglets de la fenêtre (`UI.lua`, `TABS`), dont « En raid » et « Compo » en
  sous-onglets, et « Options ».
- **Client de Forever** : client moderne ; en instance, certaines valeurs sont « secrètes » (GUID, nom du PNJ ciblé) ;
  `ns.secret` les repère.

## Objectifs

1. **Site, onglet « Soins »** de la page du raid : un **plan de base** pour tous les boss et des **plans propres** aux
   boss qui en ont besoin. Grille joueurs × (tanks, groupes, dissipations) + consigne. Prêt en une minute grâce à la
   reprise du dernier raid, aux modèles et au remplissage d'après la compo.
2. **En jeu, un cadre « Plan des soins »** masqué par défaut, que chacun active : sa consigne s'il est soigneur ou
   chargé d'une dissipation, sinon qui le soigne ; ou le plan entier. Apparence entièrement réglable.
3. **Retouche en jeu** par le chef du raid et ses assistants : un absent remplacé, une case cochée, « Envoyer au raid » ;
   le cadre de chacun se met à jour.
4. **Joueurs sans l'addon** : « Annoncer au raid » (chat du raid) et « Chuchoter à ceux sans l'addon ».

## Non-objectifs (pour l'instant)

- Le plan dans le salon Discord du raid (choix de Flo : « pas pour l'instant »).
- Les notes de strat préchargées (plus tard, sur les mêmes briques).
- Mieux reconnaître les boss de Hyjal Summit et de Barrow Deeps (identifiants de rencontre et de PNJ) : plus tard.
- Modifier la consigne en jeu (la retouche coche, décoche et remplace ; la consigne se change sur le site).
- L'addon Roster (Retail).
- Mesurer les soins ou noter les soigneurs.

## Anti-objectifs (ce qui en ferait un échec, même si ça marche)

- Un cadre qui s'impose : personne ne voit un nouveau cadre sans l'avoir activé.
- Une retouche que n'importe qui peut envoyer : seuls le chef et ses assistants.
- Une préparation plus longue que l'annonce à l'oral qu'elle remplace.
- Un plan qui contredit celui d'un autre joueur du même raid sans qu'on sache lequel est le bon (règle du plus récent,
  plus bas).

## Contraintes

- Français correct et anglais partout : site (`apps/web/src/i18n/en.json`, `node scripts/i18n-check.mjs`), addon
  (`L[...]` / `N(...)`, `Locale_en.lua`, `addon/tests/locale_check.lua`).
- Sécurité : rien de nouveau à signer ou à garder secret ; la clé de signature reste sur le serveur. Les lignes nouvelles
  sont couvertes par la signature existante du bloc FRG.
- Messages d'addon : 255 caractères, limite par préfixe (10 d'affilée puis 1 par seconde), bloqués pendant une rencontre
  de boss. Tout passe par la file existante du raid.
- Un seul patch (site, API, bot non touché, addon), livré en `.patch` comme d'habitude. Numéros réservés au registre :
  **migration 0057**, **Nouveauté n°93**, **addon 1.8.0** (choix de Flo, 12/12).
- Entrée « parcours des patchs » à ajouter à la liste d'attente du registre.

## Approches

- **A · Dans la préparation du raid (choisie par Flo)** : le plan vit à côté des consommables et des fiches de boss,
  repris tout seul du dernier raid du même nom, avec des modèles nommés pour le groupe ; il passe en jeu par le bloc FRG
  signé et le partage existants, et réutilise la reconnaissance du boss des fiches. Moins de travail, rien de nouveau à
  synchroniser ; le plan d'un soir se corrige sans toucher au modèle.
- **B · Bibliothèque de plans par guilde**, référencés par les raids : on modifie une fois, tous les raids suivent ; mais
  un absent un soir oblige à une copie propre au raid (deux niveaux), une page de gestion en plus et un format de synchro
  à part. Plus gros pour un gain faible.
- Écartées : les fiches de boss seules (ni grille, ni compte « Assignés », ni cadre « Ma consigne ») ; un plan fait
  seulement en jeu, à la PallyPower (Flo a choisi « site + retouche en jeu »).

## Conception

### Données (game-data, `packages/game-data/src/heals.ts`)

```ts
export const DISPELS = ["magic", "curse", "poison", "disease"] as const;
export type Dispel = (typeof DISPELS)[number];

export interface HealLine {
  characterId: string | null; // perso du groupe…
  guest: string | null;       // …ou invité Discord sans compte : son nom d'inscription (choix de Flo, 12/12)
  cls: string;                // classe (pour les dissipations possibles ; celle de l'inscription pour un invité)
  tanks: string[];         // tanks qu'il soigne : id de perso, ou « guest:<nom> » pour un tank invité
  groups: number[];        // groupes du raid (1 à 8)
  dispels: Dispel[];
  note: string;            // consigne, 120 caractères au plus
  dispelOnly: boolean;     // ligne « Autres joueurs · dissipations seulement »
}
export interface HealPlan {
  lines: HealLine[];
  version: number;         // secondes, posée par le serveur quand le contenu de CE plan change
}
export interface RaidHeals {
  base: HealPlan;                                  // plan de base : tous les boss sans plan propre
  bosses: { name: string; plan: HealPlan }[];      // plans propres, par nom de boss
  updatedAt: string | null;                        // ISO : version de l'ensemble (conflits entre officiers)
}
// La règle du plus récent se joue plan par plan : corriger Bandalar sur le site n'efface pas la retouche d'Ancient of
// Decay.
export const EMPTY_HEALS: RaidHeals = { base: { lines: [], version: 0 }, bosses: [], updatedAt: null };
```

- **Invités Discord** (inscrits sans compte, `RaidSlot.signupId` sans perso) : ils ont leur ligne comme les autres,
  sous leur nom d'inscription, et apparaissent dans « Remplir d'après la compo » et le compte « Assignés ». Dans un
  modèle, ils sont retrouvés par ce nom d'un raid à l'autre. En jeu, ils sont reconnus si ce nom est leur prénom en jeu
  (sinon, le chef les remplace en jeu).
- **Dissipations par classe** (`DISPELS_BY_CLASS`, règles de Classic, à corriger si Forever diffère) : Prêtre magie et
  maladie ; Paladin magie, poison et maladie ; Druide malédiction et poison ; Chaman poison et maladie ; Mage
  malédiction. Une case impossible pour la classe est hachurée et ne se coche pas.
- **Bornes** (`HEAL_LIMITS`) : 30 plans propres (comme `PREP_LIMITS.bosses`), 24 lignes par plan, 6 tanks par plan,
  consigne de 120 caractères, groupes 1 à 8.
- Fonctions pures, testées : `canDispel(cls, d)`, `planFor(heals, bossName)` (plan propre, sinon base), `coverage(plan,
  present)` (compte « Assignés » par colonne, en ne comptant que les présents), `fillFromCompo(roster, groups)`
  (proposition, plus bas), `absentCells(plan, present)`.

### Base de données et API

- Migration **0057** : colonne `raids.heals jsonb not null default` (plan vide), à part de `raids.prep` pour que les deux
  onglets ne s'écrasent pas l'un l'autre. Table `heal_templates` (id, `group_id`, `name` unique dans le groupe, `heals`
  jsonb, `updated_by`, `updated_at`), 20 modèles au plus par groupe.
- `inheritPrep` reprend aussi `heals` du raid source ; un raid qui n'a qu'un plan des soins compte comme source.
- **Qui modifie** : les officiers et le **créateur du raid** (« chef du raid et officiers », légende de la maquette ; le
  créateur a déjà ce droit sur le bilan, `raid-summaries.ts`). Modèles : enregistrer et supprimer réservés aux officiers ;
  appliquer, à qui peut modifier le plan.
- `GET /groups/:id/raids/:raidId/heals` (membres) : `heals`, `canEdit`, la **compo**
  (persos placés : nom, classe, spé, rôle, groupe), les **tanks** (persos de rôle Tank de la compo, dans l'ordre de la
  compo : « tank principal », « 2e tank »…), le **nombre de groupes** (format du raid : 10 → 2, 20 → 4, 40 → 8), les
  **boss** (ceux de l'instance de la préparation, plus les boss ajoutés à la main dans les fiches), les modèles du groupe
  (nom, date). Sans compo, les inscrits qui viennent (présent, en retard, peut-être) tiennent lieu de compo, sans groupe.
- `PUT /groups/:id/raids/:raidId/heals` (officiers, créateur du raid) : corps `{ heals, base }` où `base` est le
  `updatedAt` lu ; s'il a changé entre-temps, **409** « Un autre officier a modifié le plan : recharge ». Persos hors du
  groupe écartés (un invité est gardé s'il est inscrit à ce raid ou figure déjà dans le plan), bornes appliquées,
  `updatedAt` et versions des plans changés posés par le serveur, `bus.group({ t: "raid", ... })` comme la préparation.
- Modèles : `GET /groups/:id/heal-templates/:tid` (le plan), `POST` (enregistrer le plan du raid sous un nom ; même nom
  = remplacer, après confirmation côté site), `DELETE`. Appliquer un modèle se fait dans l'éditeur (on charge le modèle,
  l'officier corrige, puis « Enregistrer le plan »).

### Site, onglet « Soins » (maquette site v4)

- Onglet « Soins » juste après « Compo », pour tous les membres qui voient le raid ; ceux qui ne peuvent pas le modifier
  voient la grille en lecture seule (comme les fiches de boss).
- **Colonne de gauche** : « Plan de base · tous les boss », puis les boss de l'instance, marqués « plan propre » ou « de
  base ». Sur un boss « de base », la grille montre le plan de base et le premier changement crée son plan propre (copie
  du plan de base). « Revenir au plan de base » supprime le plan propre.
- **Grille** : une ligne par soigneur de la compo (rôle Heal), puis la partie « Autres joueurs · dissipations seulement »
  (bouton « + Ajouter un joueur pour les dissipations » : joueurs de la compo, hors soigneurs, dont la classe dissipe
  quelque chose). Colonnes : Tanks, Groupes, Dissipations (pastilles de couleur : magie #3c8cff, malédiction #a64dff,
  poison #2fb344, maladie #b8862e), Consigne du boss. Un clic coche ou décoche.
- **Absents** : un joueur du plan (repris ou modèle) absent de la compo garde sa ligne grisée, « ne vient pas ce soir » (le site ne connaît pas le genre) ;
  ses cases cochées sont marquées « ! » à réassigner. Carte d'alerte avec ce qu'il avait, ce qui est déjà couvert par
  d'autres, et « Réassigner ses cases » (choisir un joueur : ses cases passent à lui). Un tank du plan absent de la
  compo : sa colonne reste, marquée absente, jusqu'à ce que ses cases soient réassignées.
- **Ligne « Assignés »** : compte des présents par colonne ; ⚠ quand une colonne n'a personne ou dépend d'un absent.
  Carte verte quand chaque tank, chaque groupe et chaque type de dissipation a quelqu'un.
- **Barre d'outils** : « Remplir d'après la compo » (proposition : prêtres et paladins sur les tanks, deux par tank si
  possible ; druides et chamans répartis sur les groupes ; chaque type de dissipation donné aux soigneurs qui le peuvent,
  au moins un par type ; elle remplace la grille du plan affiché après confirmation), « Modèles ▾ » (appliquer,
  enregistrer sous un nom, supprimer), « Copier vers… » (vers d'autres boss, ou vers le plan de base).
- Pied : « Enregistrer le plan », et la phrase « chargé dans l'addon à l'entrée en raid · retouchable en jeu par le chef
  du raid et ses assistants ». Quitter avec des changements non enregistrés : confirmation.

### Format FRG (deux lignes nouvelles, hors du compte de END, signées avec le reste)

Proposition (le constructeur fixe le détail et le documente dans `docs/addon-format.md`) :

- `G;<raidId>;<n° du plan>;<boss>;<encounterId>;<npcIds>;<version>` : en-tête d'un plan ; n° 0 = plan de base (boss
  vide) ; `version` = `updatedAt` en secondes.
- `A;<raidId>;<n° du plan>;<prénom>;<tanks>;<groupes>;<dissipations>;<d>;<consigne>` : une ligne par joueur ; tanks en
  prénoms séparés par « , », groupes « 1,3 », dissipations en lettres (`m`, `c`, `p`, `d`), `d` = dissipations seulement.

Les lettres A et G sont libres dans le FRG (J et K, retirées, ne sont pas reprises). `Format.lua` range le tout dans
`heals[raidId] = { plans = { [n] = { boss, encounterId, npcIds, version, lines } } }` ; `Group.RaidData` l'expose.

**Taille (décision de Claude)** : le texte partagé entre joueurs est plafonné à 60 000 octets (`Share.MAX_LEN`) et un
bloc trop gros n'est plus partagé du tout. Le plan des soins n'est donc exporté que pour les raids qui commencent dans
les 24 h ou ont commencé il y a moins de 12 h, avec un budget de 12 000 octets de lignes G et A par bloc ; au-delà, les
plans des raids les plus lointains sont retirés en premier. Un test vérifie le pire cas (raid de 40, 13 plans propres
pleins) contre ce budget.

### Addon : modules

- `Heals.lua` : plan courant, boss affiché, vue « moi », retouches, messages. Ne dépend pas de l'interface.
- `NoteFrame.lua` : un cadre de note générique (titre, lignes, apparence, déplacement, opacité en et hors combat), avec
  ses réglages d'apparence. Il est écrit pour servir aussi aux futures notes de strat ; le plan des soins lui donne ses
  lignes.
- `HealsUI.lua` : sous-onglet « Soins » (retouche), section « Plan des soins » des Options.

### Addon : quel plan, quel boss

- Plan du raid en cours (`RA.Current()`), avec les retouches reçues (plus bas).
- Boss affiché, réglage « Boss ciblé, sinon choix du chef » (défaut) : en ciblant un boss hors combat (même
  reconnaissance que les fiches : PNJ, PNJ appris, nom), son plan propre, sinon le plan de base. Au début d'une rencontre
  (`ENCOUNTER_START`), le plan de la rencontre si on la reconnaît. En combat, le changement de cible ne change rien. Sans
  boss ciblé : le boss choisi par le chef (« Affiché chez tous », message aux addons du raid), sinon le plan de base.
  Réglage « Toujours le plan de base » : jamais de changement.
- **Hyjal Summit et Barrow Deeps** : leurs boss n'ont pas encore d'identifiants (`RAID_INSTANCES`), et `RA.SheetFor` ne
  se sert des PNJ appris que pour un boss qui a un `encounterId` : le boss ciblé n'y est reconnu que par son nom, qui
  peut être caché en instance ou écrit dans la langue du client. **Choix de Flo (12/12) : le choix du chef suffit** pour
  ces raids ; la reconnaissance n'est pas touchée dans ce patch.
- Pas de plan pour ce raid : le cadre reste caché.

### Addon : le cadre (maquettes jeu v3 et v4)

- **Masqué par défaut.** Options › Plan des soins : « Afficher le cadre » ; Contenu : **Automatique** (défaut : « Ma
  consigne » si je figure dans le plan, sinon « Qui me soigne »), Ma consigne, Qui me soigne, Plan du raid ; Boss
  affiché ; À montrer : consigne du boss, couleurs de classe, titre ; Seulement en raid ; Remettre au centre.
- **Ma consigne** : « Tu soignes » (tanks), « Ton groupe » (numéros), « Tu dissipes » (pastilles), consigne. Pour un
  joueur « dissipations seulement » : la ligne « Tu dissipes » et la consigne. Pas de barre de vie.
- **Qui me soigne** : mes soigneurs (tank : ceux qui me soignent ; autres : ceux de mon groupe **réel** dans le raid),
  puis qui dissipe chaque type.
- **Plan du raid** : le plan entier en lignes courtes (tanks, groupes, dissipations), mon nom surligné.
- Titre « Soins · <boss> » et sa source (« boss ciblé », « choisi par le chef »).
- **Apparence** (toutes validées sur la maquette v4) : thème de départ (Forever (site), Épuré, EllesmereUI s'il est
  installé, Personnalisé) ; fond (couleur, opacité, opacité hors combat) ; bordure (aucune, fine, cadre doré, ombre ;
  couleur, épaisseur, coins carrés, légèrement arrondis ou arrondis) ; texte (police, taille, contour, couleur du titre,
  couleur du texte, noms en couleur de classe ou du texte) ; échelle, espacement, largeur, titre affiché ou masqué,
  position verrouillée ou déplaçable ; aperçu en direct dans les Options ; « Réinitialiser l'apparence ». Clic droit sur
  le cadre : ouvre ces options. **Commune à tous les persos**, comme les autres réglages de l'addon (choix de Flo,
  12/12) : le bouton « Copier depuis un autre perso » de la maquette v4 disparaît.
- Le cadre n'est pas un cadre protégé : il s'affiche et se met à jour en combat.

### Addon : retouche en jeu (sous-onglet « Soins », chef et assistants)

- La même grille qu'en ligne, en plus petit, pour le plan choisi (« Plan : Bandalar ▾ ») ; « Affiché chez tous : Boss
  ciblé ▾ ». Cocher, décocher ; un joueur du plan absent du raid est signalé, avec « remplacer par ▾ » (membres du raid).
  Contour vert : changé, pas encore envoyé ; « N changements » ; « Envoyer au raid » ; « x soigneurs sur y ont l'addon
  (Elwen ne l'a pas) ».
- **Portée d'une retouche (décisions de Claude)** : cocher et décocher touchent le plan affiché ; sur un boss sans plan
  propre, le premier changement crée son plan propre (copie du plan de base), comme sur le site. « Remplacer par » un
  absent vaut pour **tous les plans** où il figure (il est absent pour la soirée) : chaque plan changé est envoyé. Un tank
  absent se remplace de la même façon. « + Ajouter un joueur du raid » ajoute une ligne au plan affiché (soigneur arrivé
  en retard).
- **Envoi** : le plan retouché **entier** de ce boss (pas une différence), avec le raid, le n° du plan et une version
  `GetServerTime()`, par la file du raid (en rencontre de boss, il part à la fin). Le constructeur choisit le codage
  (compressé au besoin, découpé sous 255 caractères).
- **Réception** : appliqué seulement si l'expéditeur est **chef ou assistant** du raid au moment de la réception, si le
  raid est le mien et si la version est plus récente que celle que j'ai pour ce plan.
- **Règle du plus récent, plan par plan** : la retouche d'un plan et ce même plan sur le site se comparent par leur heure
  (version du plan du site en secondes contre `GetServerTime()`) ; un plan modifié sur le site après la retouche la
  remplace, une retouche plus récente que le site l'emporte ; les autres plans ne bougent pas. Les retouches sont gardées dans la sauvegarde, par raid, et s'effacent avec le raid (12 h après son
  heure, comme la compo) : un /reload ou une déconnexion ne les perd pas.
- **Arrivée en cours de soirée** : en entrant dans le raid (ou au chargement), l'addon demande les retouches ; seuls le
  chef et les assistants qui en ont de plus récentes répondent (un seul répond : petit délai, et on se tait si un autre
  vient de répondre, comme l'annonce du partage).

### Addon : joueurs sans l'addon (chef et assistants)

- **« Annoncer au raid »** : le plan affiché en quelques lignes dans le chat du raid (`RA.Say` : « Soins · Bandalar ·
  Brakka : Lysia, Elwen · Groupe 1 : Lysia · Magie : Lysia, Sarn · … »), consignes comprises.
- **« Chuchoter à ceux sans l'addon »** : demande des versions, puis à chaque joueur du plan sans l'addon, un chuchotement
  avec sa consigne (« Soins · Bandalar : tu soignes Brakka · groupe 1 · tu dissipes la magie · Bouclier sur Brakka avant
  le pull »), au nom complet (`RA.WhisperName`). Hors rencontre de boss.

### Raid d'essai

Le raid d'essai (`Test.lua`) a un plan des soins d'exemple (base + un plan propre) : Flo peut essayer le cadre, ses
contenus, l'apparence et la retouche seul.

## Ce qui est laissé au constructeur

- Lettres et champs exacts des lignes FRG, codes et codage des messages (préfixe `FRoster`, compression), découpage.
- Polices proposées (celles du jeu, plus celles de LibSharedMedia si elle est chargée), textures des coins arrondis
  (dans `Media`), mise en page fine de la mini-grille.
- Détail de « Remplir d'après la compo » dans les règles ci-dessus ; textes des cartes d'alerte.
- Tests : game-data (fonctions pures, lignes FRG), API (droits, 409, bornes, modèles, reprise), site (e2e : remplir,
  cocher, enregistrer, absent), Lua (`Format` : lecture des lignes ; `wow_sim` : plan courant, boss affiché, retouche
  acceptée ou refusée selon le rang et la version, règle du plus récent, contenus du cadre).

## Livraison

Branche `plan-des-soins` (ou `claude/plan-des-soins`), un `.patch` pour `git am`. Nouveauté n°93 (site et addon), entrée
CHANGELOG de l'addon (anglais puis français), registre `claude/patchs-en-attente.md` et entrée « parcours des patchs ».
