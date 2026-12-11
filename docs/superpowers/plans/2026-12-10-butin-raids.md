# Butin des nouveaux raids et salons par raid : plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** un seul patch. (1) Le module BiS (et les listes BiS envoyées à l'addon) connaît le butin de Barrow Deeps,
Hyjal Summit et du nouvel Onyxia : « raid · boss » pour chaque objet relevé, le jeton et son boss pour les pièces du
Tier 1, ce que les bilans de nos raids ont appris pour le reste, et en secours les stats lues sur un site externe
(« à confirmer ») ; les icônes manquantes se téléchargent de façon fiable. (2) Le bot crée un salon Discord pour chaque
raid (réglage de la guilde), le renomme, le supprime 24 h après ; le salon à part des raids récurrents est retiré.
(3) L'annonce du raid sur Discord prend la piste B « façon Raid-Helper » (colonnes par classe, 5 boutons).

**Architecture :** butin : les données relevées vivent dans game-data (`raid-loot.ts`, `raid-items-web.ts`, écrites à la
main depuis le relevé, avec la référence de chaque page). L'API résout la provenance d'un objet à un seul endroit
(`lib/bis-sources.ts`), utilisé par le module BiS et par la ligne V du FRG : correction d'admin, puis tables relevées
(graines, noms, raids, Tier 1), puis catalogue appris par nos bilans, puis données du jeu. Salons : le site garde une
ligne par salon créé (`raid_channels`) ; le bot relève le travail (à créer, à renommer, à supprimer) comme il relève les
annonces, agit sur Discord et rapporte ; le salon effectif d'un raid devient « son salon, sinon #raids ».

**Tech Stack :** TypeScript (game-data, Fastify + Drizzle, React, discord.js), Vitest, Playwright, bash (serveur).

**Spec :** `docs/superpowers/specs/2026-12-10-butin-raids-design.md` (copie de `claude/butin-raids-design.md`),
`docs/superpowers/specs/2026-12-11-annonce-raid-design.md` (Task 12) et
`docs/superpowers/specs/2026-12-11-salons-par-raid-design.md` (copie de `claude/salons-par-raid-design.md`), maquette
validée `maquette-salons-par-raid.png` (source : `/tmp/claude-0/s/405414735112/scratchpad/maq2/salons.html`).
Données du relevé : `claude/butin-raids-rapport.md` et `.superpowers/butin-raids-recoupement-2026-12-10.csv`
(groupes `releve`, `tier1`, `jeton_ou_fragment`).

## Global Constraints

- Tout ce qui vient d'un site externe porte sa référence (`ref`, page https) ; rien d'inventé : un objet sans numéro n'entre pas.
- La base du jeu l'emporte toujours sur une donnée relevée ; une correction d'admin l'emporte sur tout.
- Ordre des provenances : admin > tables relevées par numéro (graine, raid, Tier 1) > table par nom > catalogue de nos raids > données du jeu (`auto`).
- Butin : pas de nouvel écran ni d'addon (choix de Flo : « Dans le module BiS ») ; la seule touche d'interface est
  l'étiquette « à confirmer », **maquette validée par Flo avant de coder** (Task 7).
- Stats externes : la base du jeu l'emporte toujours ; un objet de `raid-items-web.ts` n'apparaît que si `game_items` ne
  l'a pas (choix de Flo du 11/12 : « Maintenant »). La table part vide (le cache de Flo a tout apporté) ; la tâche du
  lundi la remplit quand un objet relevé n'est dans aucune base.
- Salons : réglage **coupé par défaut** ; salon nommé `<raid>-<jour>-<jj-mm>` (langue de la guilde, minuscules, sans
  accents, 90 caractères au plus ; sans date : `<raid>`) ; supprimé **24 h après l'heure du raid** ou avec le raid ;
  nouvel essai **toutes les heures** après un refus ; le bot ne supprime **que** les salons dont il a rapporté la création.
- Numéros : Nouveautés **n°90** (butin) et **n°91** (salons), **migration 0056** (à réserver ensemble dans
  `claude/patchs-en-attente.md` avant de coder) ; prochains libres ensuite : n°92, addon 1.7.10, migration 0057.
- Textes : français correct, anglais traduit (`node scripts/i18n-check.mjs`), y compris ceux du bot.
- Machines : commandes de Flo sur le **PC (PowerShell, `C:\Dev\forever-roster`)** ou le **serveur (bash, `~/forever-roster`)**, toujours dites.
- Sécurité : la clé du bot ne quitte pas le bot (approche B des salons écartée) ; le site n'expose que les noms des salons,
  jamais leurs identifiants.

## Review Focus

1. **Nom du raid en jeu différent du nôtre** (« Mount Hyjal » chez AtlasLoot, « Hyjal Summit » dans les sources) : le lieu
   d'une provenance doit être le nom que le jeu donne (l'addon compare les noms quand la carte est inconnue), et tous les
   noms connus doivent retrouver le raid. Test : Task 1 (`instanceOf`, `raidInstanceName`).
2. **Homonymes Tier 1 de raid / Tier 1 d'artisan** (« Grovekeeper Kilt » : pièce du set 2115 à 65, et pièce de Travail du
   cuir 300 de `bis-sources-web.ts` à 61) : chacune garde sa provenance ; la table par nom ne doit pas coller « Travail du
   cuir » sur la pièce de raid. Test : Task 3.
3. **Même objet sous deux boss** dans la table relevée : une seule provenance, jamais de doublon silencieux. Test : Task 2.
4. **Pièce de torse en robe** (InventoryType 20) contre plastron (5) : même jeton de torse. Test : Task 2.
5. **Objet appris sous plusieurs boss ou en trash** (boss vide) par le catalogue : le boss nommé le plus vu l'emporte sur
   le trash. Test : Task 3.

Salons par raid :

6. **Salon créé sur Discord, rapport au site perdu** (API redémarrée) : au tour suivant le bot rapporte le même salon,
   il n'en crée jamais un second, et aucun salon ne reste inconnu du site. Test : Task 10.
7. **Raid supprimé (ou réglage coupé) pendant la création** : le site garde quand même la ligne, sans raid, et le bot
   supprime le salon au tour suivant. Test : Task 9.
8. **Commande tapée dans le salon d'un raid** (`/raid`, `/sondage`, `/dispos`) : la guilde est trouvée ; un sondage est
   posé dans #raids, pas dans ce salon qui va disparaître. Test : Task 9.
9. **#raids délié ou changé** alors que des raids ont leur salon : leurs salons et leurs lignes sont supprimés, les
   annonces suivent #raids (ou s'arrêtent), rien n'est créé sans #raids. Test : Task 9.
10. **Annonce déjà publiée dans #raids quand le salon arrive** (réglage activé après coup, ou nouvel essai après un
    refus) : elle est effacée de #raids, jamais en double. Test : Task 9.

---

### Task 1 : Barrow Deeps et Hyjal Summit, raids connus du site

**Files :**
- Create : `docs/superpowers/specs/2026-12-10-butin-raids-design.md` (fait avec ce plan).
- Modify : `packages/game-data/src/prep.ts` (`RAID_INSTANCES`), `packages/game-data/src/instances.ts` (`INSTANCE_MAP_IDS`, seulement les identifiants connus).
- Test : `packages/game-data/src/prep.test.ts`.

**Interfaces :**
- Produces : clés `"bd"` (Barrow Deeps) et `"hyjal"` dans `RAID_INSTANCES` ; `raidInstanceName(key: string): string`
  exporté de `prep.ts` (clé de catalogue `instanceKey(...)` ou alias → `name` de l'instance connue ; sinon le texte en
  majuscules initiales).

- [ ] **Step 1 :** réserver Nouveautés n°90 et n°91 et la migration 0056 dans `claude/patchs-en-attente.md` (relire,
  ajouter la ligne du patch « butin des raids et salons par raid », réécrire).
- [ ] **Step 2 :** nom exact des deux raids en jeu : demander à Flo (AskUserQuestion) le nom affiché par le jeu à
  l'entrée (ou `/run print(GetInstanceInfo())` dans le raid ; la 8e valeur est l'identifiant de carte). Sans réponse :
  « Hyjal Summit » et « Barrow Deeps » (sources), alias « mount hyjal » gardé.
- [ ] **Step 3 : tests (échouent)** dans `prep.test.ts` :
  ```ts
  expect(instanceOf("Hyjal jeudi")).toBe("hyjal");
  expect(instanceOf("HS 20")).toBe("hyjal");
  expect(instanceOf("Mount Hyjal")).toBe("hyjal");
  expect(instanceOf("Barrow 10")).toBe("bd");
  expect(knownBosses("bd").map(b => b.name)).toEqual(["Chillhowl", "Elder Tangleclaw", "Khalith the Dreadspinner", "Well of Sorrow", "Amethrax", "Del'lynar Songwood", "Ravus and Darlissa", "Sonya Darkhallow"]);
  expect(knownBosses("hyjal")).toHaveLength(13);
  expect(knownBosses("hyjal")[0].name).toBe("Bandalar");
  expect(raidInstanceName("mount hyjal")).toBe(/* nom confirmé au step 2 */ "Hyjal Summit");
  expect(raidInstanceName("barrow deeps")).toBe("Barrow Deeps");
  expect(raidInstanceName("some new raid")).toBe("Some New Raid");
  ```
- [ ] **Step 4 :** ajouter les deux instances (ordre officiel du rapport, hauts faits « Conqueror of the Deeps / of the
  Wilds ») ; alias `["bd", "barrow", "barrow deeps"]` et `["hyjal", "hs", "hyjal summit", "mount hyjal", "mont hyjal", "sommet d hyjal"]`.
  Identifiants de rencontre et de PNJ : pages Warcraft Logs des deux zones ou Wowhead (agent web-fetch) ; inconnu :
  `b("Nom", 0)` (l'addon compare le nom et apprend le PNJ au premier combat). Carte : seulement si Flo l'a donnée.
  Mettre à jour le commentaire de `RAID_INSTANCES` (« Les nouveaux raids de Forever se saisissent à la main »).
- [ ] **Step 5 :** `cd packages/game-data && npx vitest run` vert ; `npm run typecheck` vert (le schéma `instance` de la
  Préparation suit `RAID_INSTANCES`).
- [ ] **Step 6 :** commit « Butin des raids : Barrow Deeps et Hyjal Summit, raids connus du site ».

### Task 2 : tables relevées du butin et des pièces du Tier 1 (game-data)

**Files :**
- Create : `packages/game-data/src/raid-loot.ts`, `packages/game-data/src/raid-loot.test.ts`.
- Modify : `packages/game-data/src/bis.ts` (`BisSource.token`, `from: "catalog"`, `sourceLabel`), `packages/game-data/src/index.ts` (export).

**Interfaces :**
- Consumes : `BisSource` (bis.ts).
- Produces :
  - `RAID_LOOT: { instance: string; boss: string; items: number[]; ref: string }[]` (boss `""` : trash) ;
  - `RAID_TOKENS: Record<number, { name: string; family: TokenFamily; slot: TokenSlot; instance?: string; boss?: string; ref?: string }>` ;
  - `TIER1_SETS: { id: number; name: string; family: TokenFamily; items: number[] }[]` ;
  - `type TokenFamily = "Warden" | "Sentinel" | "Harbinger"`, `type TokenSlot = "Head" | "Shoulder" | "Chest" | "Hands" | "Legs" | "Feet"` ;
  - `raidSource(itemId: number): BisSource | null` → `{ kind: "raid", where, npc?, ref }` (pas de `npc` pour le trash) ;
  - `tierSource(itemId: number, inventoryType: number): BisSource | null` → `{ kind: "raid", where?, npc?, token, ref }` ;
  - `BisSource.token?: string` ; `BisSource.from` accepte `"catalog"` ;
  - `sourceLabel` : `token` ajouté en dernier, « jeton X » (fr) / « token X » (en).

Données (depuis le CSV de recoupement et le rapport) :
- `RAID_LOOT` : groupe `releve` sauf les jetons ; une entrée par boss ; `ref` = page CoachCarry du raid
  (`https://coachcarry.com/blog/wow-forever-barrow-deeps-loot`, `…-hyjal-summit-loot`, `…-onyxia-lair-loot`). Les objets
  « une source » y sont aussi (le rapport garde la marque). Sans numéro (Prism of Duality, Yjn'raathma, Rootbound
  Girdle) : absents.
- `RAID_TOKENS` : tête 279031–279033 (Onyxia's Lair · Onyxia), épaules 279028–279030 (Hyjal · Kathris the Haunted),
  pieds 279040–279042 (Hyjal · Tracker Stillwind) ; torse 279024–279026, mains 279034–279036, jambes 279037–279039 sans
  lieu ni boss. Famille : Warden (druide, chasseur, mage), Sentinel (paladin, prêtre, voleur), Harbinger (chaman,
  démoniste, guerrier). `ref` : page « raid loot tables » de CoachCarry.
- `TIER1_SETS` : les 18 sets 2098–2115 du groupe `tier1` (Manaflare → Warden ; Grimstitch → Sentinel ; Demonheart →
  Harbinger ; Wildstalker → Warden ; Glory ×2 → Harbinger ; Conviction ×2 → Sentinel ; Justice ×3 → Sentinel ;
  Spiritcaller ×3 → Harbinger ; Grovekeeper ×4 → Warden).
- Emplacement d'une pièce d'après InventoryType : 1 Head, 3 Shoulder, 5 et 20 Chest, 10 Hands, 7 Legs, 8 Feet.

- [ ] **Step 1 : tests (échouent)** dans `raid-loot.test.ts` :
  ```ts
  expect(raidSource(278202)).toEqual({ kind: "raid", where: "Hyjal Summit", npc: "Bandalar", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" });
  expect(raidSource(278992)).toEqual({ kind: "raid", where: "Barrow Deeps", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot" }); // trash
  expect(raidSource(17064)?.npc).toBe("Onyxia");
  expect(raidSource(1)).toBeNull();
  expect(tierSource(280455, 1)).toMatchObject({ kind: "raid", where: "Onyxia's Lair", npc: "Onyxia", token: "Corrupted Helm of the Warden" });
  expect(tierSource(280450, 20)?.token).toBe("Corrupted Chestguard of the Warden"); // robe
  expect(tierSource(280450, 5)?.token).toBe("Corrupted Chestguard of the Warden");
  expect(tierSource(280450, 20)?.where).toBeUndefined(); // boss du jeton de torse inconnu
  expect(tierSource(278202, 1)).toBeNull(); // pas une pièce de set
  // Review Focus 3 : aucun objet sous deux boss, aucun jeton ni pièce de set dans RAID_LOOT
  const all = RAID_LOOT.flatMap(e => e.items);
  expect(new Set(all).size).toBe(all.length);
  expect(all.filter(id => RAID_TOKENS[id] || TIER1_SETS.some(s => s.items.includes(id)))).toEqual([]);
  expect(RAID_LOOT.every(e => e.ref.startsWith("https://"))).toBe(true);
  expect(TIER1_SETS).toHaveLength(18);
  expect(sourceLabel(tierSource(280455, 1)!)).toBe("Onyxia's Lair · Onyxia · jeton Corrupted Helm of the Warden");
  expect(sourceLabel(tierSource(280455, 1)!, "en")).toBe("Onyxia's Lair · Onyxia · token Corrupted Helm of the Warden");
  ```
- [ ] **Step 2 :** `npx vitest run src/raid-loot.test.ts` → échec (module absent).
- [ ] **Step 3 :** écrire `raid-loot.ts` (en-tête : date du relevé, sources, règle « rien sans référence », mise à jour par
  la tâche du lundi) ; `token` et `"catalog"` dans `BisSource` ; `sourceLabel` ; export dans `index.ts`.
- [ ] **Step 4 :** game-data vert ; `npm run typecheck` vert.
- [ ] **Step 5 :** commit « Butin des raids : tables relevées (boss, jetons, Tier 1) ».

### Task 3 : une seule résolution des provenances (module BiS et ligne V), catalogue de nos raids

**Files :**
- Create : `apps/api/src/lib/bis-sources.ts`.
- Modify : `apps/api/src/routes/bis.ts` (route `/:profile/items`, schéma `sourceSchema` : `token` facultatif),
  `apps/api/src/routes/addon.ts` (`bisSourcesFor`).
- Test : `apps/api/test/bis.test.ts`, `apps/api/test/addon-bis.test.ts`.

**Interfaces :**
- Consumes : `BIS_SOURCE_SEED`, `BIS_SOURCE_BY_NAME`, `raidSource`, `tierSource`, `raidInstanceName` (game-data).
- Produces :
  - `staticSource(item: { id: number; name: string; inventoryType: number }, nameWinner: boolean): BisSource | undefined`
    — graine par numéro, puis `raidSource`, puis `tierSource`, puis par nom (si `nameWinner`) ;
  - `hasNumberedSource(id: number, inventoryType: number): boolean` — graine, raid ou Tier 1 par numéro : un tel objet
    ne concourt pas pour la provenance par nom (le gagnant par nom est choisi parmi les autres homonymes) ;
  - `catalogSources(db: Db, itemIds: number[]): Promise<Map<number, BisSource>>` — `loot_catalog` : par objet, le boss
    non vide le plus vu (`seen`), sinon le trash ; `{ kind: "raid", where: raidInstanceName(instance), npc?: boss, from: "catalog" }`.
  - Résolution (les deux routes) : admin (`from: "admin"`) > `staticSource` (`from: "seed"`) > `catalogSources` > `autoSource`.
  - `bisSourcesFor` garde son type de sortie (`GroupExportSource`) ; `mapId` via `instanceMapId(where)`.

- [ ] **Step 1 : tests (échouent)**, nouvelle partie « butin des nouveaux raids » de `bis.test.ts` (objets insérés dans
  `game_items` comme les autres du fichier) :
  - Dreampiercer 278202 (arme d'hast, Hyjal) : `source` = `{ kind: "raid", where: "Hyjal Summit", npc: "Bandalar", from: "seed" }` (plus `ref`).
  - Grovekeeper Antlers 280992 (tête du set 2115, cuir, InventoryType 1, quality 4) : `source.token` = « Corrupted Helm of the Warden ».
  - Review Focus 2 : « Grovekeeper Kilt » deux fois, 280995 (set 2115, InventoryType 7, niveau 65, vu) et 273910 (niveau 61,
    vu) : 280995 → `token` « Corrupted Leggings of the Warden » ; 273910 → `{ kind: "craft", profession: "Leatherworking", skill: 300 }`.
  - Objet absent des tables, appris par un bilan (`loot_catalog` : `("hyjal summit", "Ancient of Decay", id, seen 3)` et
    `("hyjal summit", "", id, seen 5)`) : `source` = `{ kind: "raid", where: "Hyjal Summit", npc: "Ancient of Decay", from: "catalog" }` (Review Focus 5).
  - Même objet avec une correction d'admin : l'admin l'emporte ; objet de la table relevée aussi dans le catalogue sous un
    autre boss : la table l'emporte.
  - `addon-bis.test.ts` : la ligne V d'un objet de Hyjal visé par une liste W est `V;278202;raid;0;Hyjal Summit;Bandalar;`.
- [ ] **Step 2 :** lancer ces tests → échec pour les bonnes raisons.
- [ ] **Step 3 :** `lib/bis-sources.ts` ; `routes/bis.ts` et `routes/addon.ts` passent par lui (le calcul du gagnant par nom
  reste dans la route du module BiS et saute les objets où `hasNumberedSource` est vrai ; `bisSourcesFor` garde
  `nameWinner = true`, après les sources par numéro) ; `token` accepté par la correction d'admin.
- [ ] **Step 4 :** tests de l'API verts (`DATABASE_URL_TEST=… npx vitest run`), typecheck vert.
- [ ] **Step 5 :** commit « Butin des raids : provenance raid · boss dans le module BiS et la ligne V ».

### Task 4 : téléchargement des icônes fiable

**Files :**
- Modify : `apps/api/src/gamedata/blp.ts` (`fetchBlp`), `apps/api/src/gamedata/blp-cli.ts`.
- Test : `apps/api/test/blp.test.ts`.

**Interfaces :**
- Produces : `class BlpRefused extends Error` ; `fetchBlp(fid: number, branches: string[], fetchImpl: typeof fetch = fetch,
  wait: (ms: number) => Promise<void> = sleep): Promise<Buffer | null>` — `null` : toutes les branches répondent 404 (ou
  un autre 4xx) ; `BlpRefused` : une branche a refusé (429, 5xx, erreur réseau ou délai dépassé) 3 fois de suite et
  aucune autre n'a le fichier. Pause entre deux essais : `Retry-After` (secondes, au plus 30) sinon 2 s puis 4 s.

- [ ] **Step 1 : tests (échouent)** avec un `fetchImpl` simulé et `wait` qui note les pauses :
  - 429 puis 200 « BLP2… » → le fichier, une pause de 2000 ms ;
  - `Retry-After: 7` puis 200 → une pause de 7000 ms ;
  - 404 sur les 4 branches → `null`, aucune pause ;
  - 503 trois fois sur `wowf` puis 404 ailleurs → `BlpRefused` ;
  - 404 sur `wowf`, 200 sur `wow_classic` → le fichier.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** implémenter ; `blp-cli.ts` : 2 téléchargements en parallèle (au lieu de 4) et un bilan en deux parties :
  « Fichiers du jeu : X icônes converties, Y absentes de wago.tools (ex. …), Z refusées par wago.tools : relancer
  `bash scripts/fetch-item-icons.sh` plus tard (ex. …). »
- [ ] **Step 4 :** tests de l'API verts.
- [ ] **Step 5 :** commit « Icônes : nouvel essai quand wago.tools refuse, absentes et refusées distinguées ».

### Task 5 : export du serveur, Nouveauté n°90, documentation, tâche du lundi

**Files :**
- Create : `scripts/export-endgame-items.sh`.
- Modify : `apps/web/src/news.ts`, `apps/web/src/i18n/en.json`, `docs/operations.md`, `packages/game-data/src/bis-sources.ts` (en-tête : renvoi vers `raid-loot.ts`).

**Interfaces :**
- Produces : `scripts/export-endgame-items.sh` (serveur) écrit `~/butin-raids-export.csv` (objets de niveau d'objet 60
  et plus ou numéro ≥ 270000 : id, name, quality, item_level, req_level, inventory_type, kind, set (`details->'set'->>'id'`),
  vu) et `~/butin-raids-catalogue.csv` (`loot_catalog` hors raids de Classic : instance, boss, item_id, seen, last_seen_at).

- [ ] **Step 1 :** script (même forme que la commande donnée à Flo le 10/12 : `sudo docker compose exec -T db sh -c 'psql … \copy … to stdout with csv header'`) ; `bash -n` vert.
- [ ] **Step 2 :** Nouveauté n°90 (site, date du jour) « Le butin des nouveaux raids dans le module BiS » : Barrow Deeps,
  Hyjal Summit et Onyxia ; « raid · boss » ; pièces du Tier 1 avec leur jeton ; ce que vos bilans apprennent complète ;
  les druides peuvent viser les armes d'hast ; traduction anglaise ; `node scripts/i18n-check.mjs` vert.
- [ ] **Step 3 :** `docs/operations.md` : partie « Butin des nouveaux raids » (tables relevées, ordre des provenances,
  export, icônes à relancer).
- [ ] **Step 4 :** tâche planifiée « Provenances BiS Forever Roster » (lundi) : `list_triggers`, puis `update_trigger`
  avec son prompt actuel plus une étape : relever les tables de butin des trois raids (pages du rapport), recouper avec
  l'export si Flo l'a envoyé, mettre à jour `raid-loot.ts` (références) et `claude/butin-raids-rapport.md` ; un objet
  relevé absent de l'export (aucune base ne l'a) entre dans `raid-items-web.ts` (Task 6) avec les stats de sa page et sa
  référence, et sort de la table quand un export le montre dans la base.
- [ ] **Step 5 :** commit « Butin des raids : export du serveur, Nouveauté n°90, documentation ».

### Task 6 : stats externes « à confirmer » (game-data et API)

**Files :**
- Create : `packages/game-data/src/raid-items-web.ts`.
- Modify : `packages/game-data/src/bis.ts` (`BisItem.web`), `packages/game-data/src/index.ts`,
  `apps/api/src/lib/bis-sources.ts`, `apps/api/src/routes/bis.ts` (route `/:profile/items`, schéma de réponse s'il y en a un).
- Test : `apps/api/test/bis.test.ts`.

**Interfaces :**
- Consumes : `staticSource` (Task 3), `itemFaction`, `BisProfile`, `BIS_PROFILES` (game-data).
- Produces :
  - `interface RaidItemWeb { id: number; name: string; quality: number; itemLevel: number; reqLevel: number; kind?: string; classId: number; subclassId: number; inventoryType: number; details: ItemDetails; site: string; ref: string }` ;
  - `RAID_ITEMS_WEB: RaidItemWeb[]` : **vide aujourd'hui** ; en-tête : « stats lues sur un site externe, en secours,
    pour un objet relevé qu'aucune base n'a ; la base du jeu l'emporte ; mise à jour par la tâche du lundi » ;
  - `BisItem.web?: { site: string; ref: string }` (présent : stats et provenance « à confirmer ») ;
  - `profileMatches(p: BisProfile, it: Pick<BisItem, "classId" | "subclassId" | "inventoryType" | "quality" | "reqLevel" | "itemLevel">): boolean`
    (lib/bis-sources.ts) : la règle du filtre SQL de la route (armure hors relique, relique, armes du profil, qualité ≥ 2,
    niveau requis 40 à 60, ou 0 avec niveau d'objet ≥ 50) ; la route garde son SQL ;
  - `webItemsFor(p: BisProfile, inBase: Set<number>, list: RaidItemWeb[] = RAID_ITEMS_WEB): BisItem[]` : objets de
    `list` absents de `inBase` et conformes au profil ; `seen: false`, `faction: itemFaction(name, details.races)`,
    `source` = `staticSource(it, false)` en `from: "seed"`, sinon `null` ; `web: { site, ref }`. Pas de correction d'admin sur
    ces objets (ils ne sont pas dans la base) ;
  - route : `inBase` = numéros de `RAID_ITEMS_WEB` présents dans `game_items` (une requête, sautée si la liste est vide),
    puis `items.push(...webItemsFor(p, inBase))`.

- [ ] **Step 1 : tests (échouent)**, partie « stats externes à confirmer » de `bis.test.ts` (fonctions pures, `p` = profil
  `druid-feral-cat` de `BIS_PROFILES`, objets de test écrits dans le test) :
  ```ts
  const helm = { id: 990001, name: "Test Helm", quality: 4, itemLevel: 70, reqLevel: 60, classId: 4, subclassId: 2, inventoryType: 1, details: {}, site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" };
  expect(webItemsFor(p, new Set(), [helm])).toMatchObject([{ id: 990001, seen: false, web: { site: "CoachCarry", ref: helm.ref } }]);
  expect(webItemsFor(p, new Set([990001]), [helm])).toEqual([]); // la base l'emporte
  expect(webItemsFor(p, new Set(), [{ ...helm, subclassId: 4 }])).toEqual([]); // plaque : pas pour un druide
  expect(webItemsFor(p, new Set(), [{ ...helm, id: 278202, classId: 2, subclassId: 6, inventoryType: 17 }])[0]?.source)
    .toMatchObject({ kind: "raid", where: "Hyjal Summit", npc: "Bandalar", from: "seed" });
  expect(RAID_ITEMS_WEB.every(i => i.site && i.ref.startsWith("https://"))).toBe(true);
  ```
  et, par la route : `/api/bis/druid-feral-cat/items` ne renvoie aucun objet avec `web` (table vide, rien ne change).
- [ ] **Step 2 :** échec constaté (fonctions absentes).
- [ ] **Step 3 :** implémenter (game-data puis API) ; export dans `index.ts`.
- [ ] **Step 4 :** game-data et API verts, typecheck vert.
- [ ] **Step 5 :** commit « Butin des raids : stats externes « à confirmer » en secours ».

### Task 7 : étiquette « à confirmer » dans le module BiS (maquette, puis web)

**Files :**
- Modify : `apps/web/src/components/Bis.tsx` (ligne de l'objectif `BisSlotText` et liste de la fenêtre de choix),
  la feuille de style du module BiS, `apps/web/src/i18n/en.json`.
- Test : `e2e/bis.spec.ts`.

**Interfaces :**
- Consumes : `BisItem.web` (Task 6).
- Produces : `webTag(it: BisItem): ReactNode | null` dans `Bis.tsx` : pastille `bis-ch web t-warn` « à confirmer »,
  infobulle (`title`) « Stats et provenance lues sur {site}, pas encore vues en jeu » ; anglais « to be confirmed »,
  « Stats and source read on {site}, not yet seen in game ».

- [ ] **Step 1 : maquette** (règle de Flo : maquette avant toute interface) : page HTML avec la copie de `site.css`
  (thème sombre, comme `maq2/salons.html`), deux vues : la ligne d'un emplacement de l'Objectif BiS avec la pastille de
  provenance et la pastille « à confirmer » (infobulle dessinée ouverte) ; la même chose dans la fenêtre de choix. PNG
  `maquette-a-confirmer.png` → `/mnt/user-data/outputs` (SendUserFile) et Claude outputs (`device_commit_files`).
- [ ] **Step 2 :** AskUserQuestion « L'étiquette « à confirmer » te va ? » (Oui, validée / Je veux des changements).
  Aucune ligne de code web avant « Oui » ; un changement demandé refait la maquette.
- [ ] **Step 3 : test e2e (échoue)** dans `bis.spec.ts`, « objet à confirmer : étiquette et infobulle » : réponse de
  `**/api/bis/druid-feral-cat/items` interceptée (`page.route`, réponse réelle + un casque en cuir de test aux stats
  fortes, `web: { site: "CoachCarry", ref: … }`, `source: { kind: "raid", where: "Hyjal Summit", npc: "Bandalar", from: "seed" }`) ;
  après « Proposer la BiS » et validation, l'emplacement Tête montre « à confirmer » avec l'infobulle
  « Stats et provenance lues sur CoachCarry, pas encore vues en jeu ».
- [ ] **Step 4 :** implémenter selon la maquette validée ; textes FR/EN ; `node scripts/i18n-check.mjs` vert.
- [ ] **Step 5 :** e2e `bis` vert (build api + web, `forever_e2e` recréée) ; captures `SHOTS_DIR` pour la livraison.
- [ ] **Step 6 :** commit « Module BiS : étiquette « à confirmer » ».

### Task 8 : retrait du salon à part des raids récurrents

**Files :**
- Create : `apps/api/drizzle/0056_salons_par_raid.sql` (+ `meta/0056_snapshot.json`, `_journal.json`) par
  `npm run db:generate -- --name salons_par_raid` (dans `apps/api`), tête écrite à la main (ci-dessous) ;
  `apps/web/src/components/raidTemplates.ts` (`useRaidTemplates` et `RaidTemplate`, sans `discord`, déplacés).
- Delete : `apps/web/src/components/TemplateChannel.tsx`.
- Modify : `apps/api/src/db/schema.ts` (colonnes `discord_*` et index `raid_templates_discord_channel_uq` de
  `raid_templates` retirés), `apps/api/src/lib/channels.ts`, `apps/api/src/lib/signups.ts`, `apps/api/src/routes/reach.ts`,
  `apps/api/src/routes/templates.ts`, `apps/api/src/internal.ts`, `apps/bot/src/api.ts`, `apps/bot/src/channels.ts`,
  `apps/bot/src/main.ts`, `apps/bot/src/i18n/en.json`, `apps/web/src/components/GroupRaids.tsx`,
  `apps/web/src/components/AdminSections.tsx`, `apps/web/src/i18n/en.json`, `docs/operations.md` (point 12).
- Test : `apps/api/test/salons.test.ts`, `apps/bot/test/channels.test.ts`.

**Interfaces :**
- Produces :
  - `EFFECTIVE_CHANNEL` = salon des raids du groupe (Task 9 y ajoute le salon du raid) ; `TEMPLATE_OF_RAID`,
    `retirePastTemplateAnnouncements`, `channelNames` supprimés ; `LINKED_KINDS = ["group", "orders", "outings", "polls"]` ;
  - routes supprimées : `POST/DELETE /api/groups/:id/raid-templates/:templateId/discord(/code)`,
    `GET /internal/discord/channel-names`, `POST /internal/discord/templates/:id/channel` ; plus de branche « raid
    récurrent » dans `/internal/discord/bind`, `groupForChannel`, `linked-channels`, `channel-name` ;
    `refuseTemplateChannel` supprimé (ses 4 appels) ; un raid récurrent n'a plus de champ `discord` ;
  - bot : `createLinkedNames(api, fetchChannel, log)` (ex-`createChannelNamer`, seulement les noms des salons liés),
    `templateLinkedReply`, `channelNames`, `channelReport` supprimés ; boucle toutes les 5 minutes gardée ;
  - types d'audit `template_discord_linked` / `template_discord_unlinked` et leurs libellés web **gardés** (journal passé).
- Tête de la migration (avant les `ALTER` générés) :
  ```sql
  -- Salon à part des raids récurrents retiré (11/12/2026) : leurs annonces sont effacées (file discord_deletions) puis
  -- republiées par la relève ; les salons eux-mêmes restent sur Discord (Flo les supprime à la main).
  INSERT INTO "discord_deletions" ("channel_id", "message_id") SELECT r."discord_channel_id", r."discord_message_id" FROM "raids" r JOIN "raid_templates" t ON t."id" = r."template_id" WHERE r."discord_message_id" IS NOT NULL AND r."discord_channel_id" = t."discord_channel_id";--> statement-breakpoint
  UPDATE "raids" r SET "discord_channel_id" = NULL, "discord_message_id" = NULL, "discord_synced_at" = NULL FROM "raid_templates" t WHERE t."id" = r."template_id" AND r."discord_channel_id" = t."discord_channel_id";--> statement-breakpoint
  ```

- [ ] **Step 1 : tests (échouent)**, `salons.test.ts` : la partie « salon à part pour un raid récurrent » et son
  `scene` sont retirés (Task 9 réécrit la partie salons) ; nouvelle partie « salon à part retiré » :
  - un raid récurrent n'a plus de `discord` (`GET …/raid-templates`) ;
  - `POST /api/groups/:id/raid-templates/:tid/discord/code` → 404 ; `GET /internal/discord/channel-names` → 404 ;
  - un raid généré par un raid récurrent est dans l'outbox avec `channelId` = salon du groupe ;
  - `GET /internal/discord/linked-channels` : aucun `kind` hors `group`, `orders`, `outings`, `polls`.
  Partie « nom des salons liés » gardée, sans raid récurrent. `channels.test.ts` (bot) : tests de renommage et de
  `templateLinkedReply` retirés, tests des noms liés gardés sur `createLinkedNames`.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** implémenter (API, schéma, migration générée + tête ; bot ; web : `raidTemplates.ts`, `GroupRaids` sans
  la ligne « Salon Discord », `AdminSections` sans `TemplateChannels` ni la phrase « Un raid récurrent peut aussi avoir
  son propre salon… ») ; textes inutilisés retirés (`i18n_prune.py`) ; `docs/operations.md` point 12 : « retiré le
  11/12/2026 (migration 0056) : voir le point 19 » et les lignes 566 et 651 qui en parlaient.
- [ ] **Step 4 : migration vérifiée à la main** : base `forever_mig` migrée jusqu'à 0055 depuis un worktree de
  `origin/main`, un raid récurrent lié (`discord_channel_id` = `C1`) et un de ses raids publié dans `C1`, puis migration
  de la branche : une ligne `C1/<message>` dans `discord_deletions`, le raid sans salon ni message.
- [ ] **Step 5 :** API, bot, game-data verts ; typecheck ; e2e qui citaient le salon à part ajustés (`rg "récurrent" e2e`).
- [ ] **Step 6 :** commit « Discord : salon à part des raids récurrents retiré ».

### Task 9 : un salon par raid, côté site (API)

**Files :**
- Create : `packages/game-data/src/raid-channels.ts` (+ `raid-channels.test.ts`), `apps/api/src/lib/raid-channels.ts`,
  `apps/api/src/routes/raid-channels.ts`.
- Modify : `apps/api/src/db/schema.ts`, migration 0056 **régénérée** (supprimer `0056_*.sql`, `meta/0056_snapshot.json`
  et l'entrée 56 du `_journal.json`, `npm run db:generate -- --name salons_par_raid`, remettre la tête de la Task 8),
  `apps/api/src/lib/channels.ts`, `apps/api/src/lib/signups.ts`, `apps/api/src/routes/reach.ts`, `apps/api/src/internal.ts`,
  `apps/api/src/internal-polls.ts`, `apps/api/src/routes/groups.ts`, `apps/api/src/app.ts`, `apps/api/src/lib/audit.ts`,
  `packages/game-data/src/index.ts`.
- Test : `apps/api/test/salons.test.ts`.

**Interfaces :**
- Consumes : `channelNameFor`, `GAME_TIMEZONE` (game-data), `retireAnnouncements`, `KEEP_AFTER_MS`.
- Produces :
  - game-data : `RAID_CHANNEL_ERRORS = ["permission", "full", "missing", "other"] as const`, `type RaidChannelError`,
    `RAID_CHANNEL_KEEP_MS = 24 * 3600e3`, `raidChannelName(raidName: string, date: Date | null, timeZone = GAME_TIMEZONE, lang: "fr" | "en" = "fr"): string`
    (apostrophes retirées, accents retirés, `œ`/`æ` → `oe`/`ae`, le reste hors `[a-z0-9]` → `-`, tirets fusionnés et
    rognés, nom vide → `raid` ; puis `-` + `channelNameFor(date, …)` ; partie du nom raccourcie pour 90 caractères au plus) ;
  - schéma : table `raid_channels` (`id` bigserial, `raid_id` uuid → raids `on delete set null`, `guild_id`, `channel_id`,
    `name` non nuls, `notice_channel_id`, `notice_message_id`, `created_at` ; uniques : `raid_id` non nul, `channel_id`) ;
    `groups.one_channel_per_raid` (booléen, défaut `false`), `groups.raid_channel_error` (texte, `RAID_CHANNEL_ERRORS` ou
    nul, contrainte), `groups.raid_channel_retry_at` ;
  - `lib/channels.ts` : `CHANNEL_OF_RAID = eq(raidChannels.raidId, raids.id)` (jointure gauche) ;
    `EFFECTIVE_CHANNEL = coalesce(raid_channels.channel_id, groups.discord_channel_id)` ; tous ses usages joignent
    `raid_channels` par `CHANNEL_OF_RAID` (outbox, rappels, relances, demandes, `loadRaid`, `retireAnnouncements`, reach) ;
  - `lib/raid-channels.ts` :
    - `releaseRaidChannels(db: Db, opts: { groupId?: string; now?: Date }): Promise<number>` : avec `groupId`, tous les
      salons des raids du groupe ; sans, ceux des raids passés depuis plus de 24 h, et ceux des groupes au réglage coupé
      ou sans #raids. `raid_id` → null (la ligne devient « à supprimer ») ; les champs Discord des raids dont l'annonce
      était dans ces salons sont vidés (le message part avec le salon ; un raid à venir est republié dans #raids) ;
    - `awaitingChannel(now: Date): SQL` : réglage activé, #raids lié, pas d'erreur en cours (`raid_channel_retry_at` nul
      ou passé), pas de ligne `raid_channels` pour ce raid. L'outbox **exclut** ces raids (pas de passage par #raids) ;
    - `raidChannelWork(db: Db, now: Date): Promise<RaidChannelWork>` : `releaseRaidChannels(db, { now })` d'abord ;
      `create` (au plus 10) : raids qui attendent leur salon, sans date ou après « maintenant − 12 h » ; `rename` : salons
      dont `name` ≠ `raidChannelName(raid.name, raid.scheduledAt, GAME_TIMEZONE, group.lang)` ; `remove` (au plus 20) :
      lignes sans raid ;
    - `type RaidChannelWork = { create: { raidId: string; groupId: string; guildId: string; modelChannelId: string; name: string; raidName: string; scheduledAt: string | null; lang: "fr" | "en" }[];
      rename: { id: number; channelId: string; name: string; raidName: string; scheduledAt: string | null; lang: "fr" | "en"; notice: { channelId: string; messageId: string } | null }[];
      remove: { id: number; channelId: string; notice: { channelId: string; messageId: string } | null }[] }` ;
    - `recordRaidChannel(db: Db, b: { raidId: string; guildId: string; channelId: string; name: string; noticeChannelId: string | null; noticeMessageId: string | null }, now: Date): Promise<{ kept: boolean }>` :
      gardée sur le raid s'il existe toujours, réglage activé, #raids lié et sans autre salon (l'erreur en cours n'empêche
      pas : un salon créé avant un refus reste) ; alors erreur de la guilde effacée, `retireAnnouncements`,
      `bus.group({ t: "raids" })` ; sinon ligne sans raid, supprimée au tour suivant ;
    - `raidChannelSettings(db: Db, groupId: string): Promise<{ each: boolean; error: RaidChannelError | null; retryAt: string | null; open: string[] }>`
      (`open` : noms des salons des raids du groupe, par date ; jamais d'identifiant) ;
    - `groupOfRaidChannel(db: Db, guildId: string, channelId: string): Promise<GroupRow | null>` ;
  - routes internes : `GET /internal/discord/raid-channels` → `RaidChannelWork` ; `POST /internal/discord/raid-channels`
    (corps de `recordRaidChannel`) → `{ kept }` ; `POST /internal/discord/raid-channels/:id/renamed` `{ name }` ;
    `DELETE /internal/discord/raid-channels/:id` ; `POST /internal/discord/groups/:groupId/raid-channel-error`
    `{ error: RaidChannelError }` → erreur notée, `raid_channel_retry_at` = maintenant + 1 h, `bus.group({ t: "group" })` ;
  - routes du site (`routes/raid-channels.ts`, préfixe `/api/groups`) : `GET /:id/raid-channels` (membre) →
    `{ settings }` ; `PUT /:id/raid-channels` (officier) `{ each: boolean }` : coupé → `releaseRaidChannels(db, { groupId })` ;
    erreur effacée dans les deux sens ; audit `group_raid_channels` `{ each }` ; `bus.group` `group` et `raids` ;
  - `groupForChannel` trouve aussi le groupe par le salon d'un raid ; `internal-polls.ts` : un sondage tapé dans le
    salon d'un raid a pour salon de repli `g.discordChannelId` ;
  - #raids délié (`routes/groups.ts`) ou changé (`/internal/discord/bind`, branche du groupe) :
    `releaseRaidChannels(db, { groupId })` avant `retireAnnouncements`.

- [ ] **Step 1 : tests game-data (échouent)** :
  ```ts
  const thu = new Date("2026-12-10T20:00:00Z"), sat = new Date("2026-12-12T19:30:00Z");
  expect(raidChannelName("Hyjal", thu, "Europe/Paris", "fr")).toBe("hyjal-jeudi-10-12");
  expect(raidChannelName("Onyxia's Lair", sat, "Europe/Paris", "en")).toBe("onyxias-lair-saturday-12-12");
  expect(raidChannelName("Cœur du Magma — 2e soir", null)).toBe("coeur-du-magma-2e-soir");
  expect(raidChannelName("!!!", null)).toBe("raid");
  expect(raidChannelName("x".repeat(200), thu).length).toBeLessThanOrEqual(90);
  expect(raidChannelName("x".repeat(200), thu).endsWith("-jeudi-10-12")).toBe(true);
  ```
- [ ] **Step 2 : tests API (échouent)**, `salons.test.ts`, partie « un salon par raid » (une scène : groupe lié à #raids,
  officier et membre Discord liés, un raid ponctuel à J+2 ; `work()` = `GET /internal/discord/raid-channels`,
  `created(raidId, channelId)` = `POST /internal/discord/raid-channels` avec une ligne `notice`) :
  1. coupé par défaut : `work().create` vide ; le raid est dans l'outbox, salon = #raids ;
  2. activé (`PUT …/raid-channels { each: true }`) : le raid n'est plus dans l'outbox ; `work().create` le contient avec
     `modelChannelId` = #raids et `name` = `raidChannelName(…)` ; après `created` : `{ kept: true }`, l'outbox le donne
     avec `channelId` = son salon, `GET …/raid-channels` → `open: [name]`, aucun identifiant dans la réponse ;
  3. (Review Focus 10) annonce déjà publiée dans #raids avant l'activation : après `created`, la file des suppressions
     contient `#raids/<message>` ; l'outbox republie dans le salon du raid, une seule fois ;
  4. nom ou date changés (`PATCH` du raid) : `work().rename` = `[{ id, name: nouveau nom, notice }]` ; après `renamed`,
     vide ;
  5. raid passé depuis 25 h (date mise en base) : `work().remove` le contient (avec sa `notice`) ; supprimé du site :
     pareil ; raid sans date : jamais dans `remove` ; après `DELETE …/raid-channels/:id`, la ligne n'existe plus ;
  6. refus (`raid-channel-error { error: "permission" }`) : `settings.error` = `"permission"` ; `work().create` vide ;
     le raid est dans l'outbox (#raids) ; `raid_channel_retry_at` passé (mis en base) : à nouveau dans `create` ;
     `created` efface l'erreur ;
  7. couper le réglage : `work().remove` contient tous les salons du groupe ; les raids à venir reviennent dans l'outbox,
     salon = #raids ;
  8. (Review Focus 7) `created` pour un raid supprimé entre-temps → `{ kept: false }`, et le salon est dans `remove` ;
  9. (Review Focus 8) `/raid` tapé dans le salon d'un raid crée le raid dans la guilde ; un sondage créé depuis ce salon
     (route interne des sondages) a pour salon #raids ;
  10. (Review Focus 9) délier #raids, ou lier un autre salon des raids : tous les salons des raids du groupe dans
      `remove` ; `work().create` vide tant que #raids n'est pas lié ;
  11. un membre ne peut pas changer le réglage (403) ; le journal de la guilde note `group_raid_channels`.
- [ ] **Step 3 :** échec constaté.
- [ ] **Step 4 :** implémenter : game-data, schéma, migration régénérée (+ tête), `lib/raid-channels.ts`, routes,
  `EFFECTIVE_CHANNEL` et ses jointures, outbox (`awaitingChannel` exclu), `groupForChannel`, sondages, délier / changer
  #raids, audit (`group_raid_channels`).
- [ ] **Step 5 :** game-data et API verts ; typecheck vert ; migration appliquée sur `forever_test` neuve.
- [ ] **Step 6 :** commit « Discord : un salon par raid (site) ».

### Task 10 : un salon par raid, côté bot

**Files :**
- Create : `apps/bot/src/raid-channels.ts`, `apps/bot/test/raid-channels.test.ts`.
- Modify : `apps/bot/src/api.ts`, `apps/bot/src/main.ts`, `apps/bot/src/i18n/en.json`.

**Interfaces :**
- Consumes : les routes internes de la Task 9 (mêmes formes) ; `RaidChannelError` (game-data).
- Produces :
  - `api.ts` : types `RaidChannelWork` (même forme que la Task 9) ; `raidChannels(): Promise<RaidChannelWork>`,
    `raidChannelCreated(b): Promise<{ kept: boolean }>`, `raidChannelRenamed(id: number, name: string)`,
    `raidChannelRemoved(id: number)`, `raidChannelFailed(groupId: string, error: RaidChannelError)` ;
  - `raid-channels.ts` :
    - `interface RaidChannelDiscord { create(c: { guildId: string; modelChannelId: string; name: string }): Promise<string>; send(channelId: string, text: string): Promise<string>; edit(channelId: string, messageId: string, text: string): Promise<void>; rename(channelId: string, name: string): Promise<void>; removeChannel(channelId: string): Promise<void>; removeMessage(channelId: string, messageId: string): Promise<void> }`
      (les deux `remove…` ne lèvent rien pour un salon ou un message déjà supprimé) ;
    - `class MissingModel extends Error` : levée par `create` quand le salon modèle (#raids) est introuvable ou n'est pas
      un salon textuel de serveur ;
    - `raidChannelError(e: unknown): RaidChannelError` : 50013 ou 50001 → `permission` ; 30013, ou 50035 dont l'erreur
      brute contient `MAX_CHANNELS` → `full` ; 10003 ou `MissingModel` → `missing` ; le reste → `other` ;
    - `noticeText(v: { channelId: string; raidName: string; scheduledAt: string | null; lang: Lang }): string` :
      « 📅 Nouveau raid : <#id> · {raid}, <t:unix:F> » (sans date : sans la virgule ni l'heure), anglais « 📅 New raid:
      <#id> · {raid}, <t:unix:F> » ; la date en horodatage Discord, comme les annonces (chacun la lit dans sa langue et
      son fuseau) ;
    - `createRaidChannels(api, discord: RaidChannelDiscord, log: Logger, now = () => Date.now()): { tick(): Promise<void> }` :
      un tour à la fois ; **créer** : salon, puis ligne dans le salon modèle (refus de la ligne : salon rapporté sans
      ligne), puis rapport ; salon créé mais rapport en échec : gardé en mémoire et **rapporté au tour suivant sans en
      créer un autre** ; refus de création : `raidChannelFailed` une fois par guilde et par tour, les autres raids de
      cette guilde attendent ; **renommer** : salon puis ligne (texte refait), puis rapport ; en erreur, pas de nouvel
      essai avant 1 h ; **supprimer** : ligne, puis salon, puis rapport ; en erreur, pas avant 1 h ;
  - `main.ts` : `create` = salon textuel dans la catégorie du salon modèle (`parent` = celle de #raids, ou aucune),
    droits = ceux de #raids recopiés (`permissionOverwrites`) plus, pour le bot lui-même, Voir le salon, Envoyer des
    messages, Intégrer des liens, Voir les anciens messages et Gérer les salons (fusionnés avec une permission déjà
    présente pour lui), motif « Roster : salon du raid » ; relève `setInterval(cfg.pollMs)` comme les annonces.

- [ ] **Step 1 : tests (échouent)**, `raid-channels.test.ts`, avec une fausse API et un faux Discord (comme `channels.test.ts`) :
  1. crée le salon, pose la ligne dans #raids, rapporte `{ raidId, channelId, name, noticeChannelId: modèle, noticeMessageId }` ;
  2. ligne refusée : salon rapporté avec `noticeChannelId: null, noticeMessageId: null` ;
  3. (Review Focus 6) `raidChannelCreated` lève au 1er tour : au 2e tour (même raid dans `create`), `create` du faux
     Discord appelé **une seule fois** en tout, rapport du même salon ;
  4. refus 50013 → `raidChannelFailed(groupId, "permission")` une fois, le 2e raid de la même guilde n'est pas tenté ;
     30013 → `full` ; 50035 « CHANNEL_PARENT_MAX_CHANNELS » → `full` ; `MissingModel` → `missing` ; autre → `other` ;
  5. renomme, refait la ligne (`edit` avec `noticeText`), rapporte ; renommage refusé : pas de nouvel essai avant 1 h
     (horloge simulée), puis nouvel essai ;
  6. supprime la ligne puis le salon, rapporte ; salon déjà supprimé : rapporté quand même ;
  7. `noticeText` : `{ channelId: "1", raidName: "Hyjal Summit", scheduledAt: "2026-12-10T20:00:00.000Z", lang: "fr" }`
     → `"📅 Nouveau raid : <#1> · Hyjal Summit, <t:1796932800:F>"` ; même chose en `en` → `"📅 New raid: <#1> · Hyjal Summit, <t:1796932800:F>"` ;
     sans date → `"📅 Nouveau raid : <#1> · Hyjal Summit"`.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** implémenter `raid-channels.ts`, `api.ts`, branchement dans `main.ts` ; anglais du bot (`en.json`).
- [ ] **Step 4 :** bot vert, typecheck vert, `node scripts/i18n-check.mjs` vert.
- [ ] **Step 5 :** commit « Discord : un salon par raid (bot) ».

### Task 11 : réglage « Où vont les raids », Nouveauté n°91, documentation

**Files :**
- Create : `e2e/salons.spec.ts`.
- Modify : `apps/web/src/components/AdminSections.tsx` (`RaidChannelsSetting` dans `DiscordChannel`, entre les boutons
  et `NudgeSettings` ; libellé d'audit `group_raid_channels` du journal de la guilde),
  `apps/web/src/news.ts`, `apps/web/src/i18n/en.json`, `docs/operations.md`.

**Interfaces :**
- Consumes : `GET/PUT /api/groups/:id/raid-channels` (Task 9).
- Produces : `RaidChannelsSetting({ groupId, channelName, guard })`, affiché seulement quand #raids est lié, d'après la
  maquette validée : titre « Où vont les raids », deux choix « Un salon pour chaque raid » (« Le bot crée le salon du
  raid à côté de #raids (même catégorie, mêmes droits), y pose l'annonce et le signale d'une ligne dans #raids. Il le
  supprime 24 h après le raid, ou dès que le raid est supprimé. ») et « Tous dans #raids » (« Comme avant : une annonce
  par raid dans ce salon. ») ; « Salons ouverts : #… · #… » ; encadré d'erreur selon le code (`permission` : « Le bot
  n'a pas le droit de créer le salon du raid : donne-lui « Gérer les salons » sur la catégorie de #raids. Les raids sont
  publiés dans #raids en attendant ; il réessaie toutes les heures. » ; `full` : catégorie pleine (50 salons) ;
  `missing` : #raids introuvable ; `other` : nouvel essai dans une heure) ; aide « Le bot a besoin de « Gérer les
  salons » sur la catégorie de #raids. Plus de salon à part par raid récurrent : chaque raid a le sien. » ; le nom
  réel de #raids remplace « #raids ».

- [ ] **Step 1 : e2e (échoue)**, `salons.spec.ts` (groupe créé en base avec #raids lié, comme `sondages.spec.ts`, un raid
  à venir avec sa ligne `raid_channels`, erreur `permission` posée en base) : Administration › Discord montre « Où vont
  les raids », « Tous dans #raids » coché ; cocher « Un salon pour chaque raid », recharger : coché ; « Salons ouverts »
  montre le nom ; l'encadré d'erreur est visible ; capture `SHOTS_DIR`.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** composant, styles (classes de la maquette : `ann`, `ann-prev`), textes FR/EN, libellé d'audit.
- [ ] **Step 4 :** Nouveauté n°91 (site, date du jour) « Un salon Discord pour chaque raid » : le réglage, le nom des
  salons, la ligne dans #raids, la suppression 24 h après, le droit « Gérer les salons » sur la catégorie ; le salon à
  part des raids récurrents est retiré (et avec lui l'erreur « Code invalide ou expiré » de sa liaison) ; anglais.
- [ ] **Step 5 :** `docs/operations.md` point 19 « Un salon par raid » (réglage, droits à donner sur la catégorie, noms,
  ligne, suppression, refus et nouvel essai, routes internes, migration 0056, anciens salons à supprimer à la main) ;
  ligne de l'invitation : « Gérer les salons » toujours hors du lien, à donner sur la catégorie de #raids.
- [ ] **Step 6 :** e2e `salons` vert ; `node scripts/i18n-check.mjs` vert.
- [ ] **Step 7 :** commit « Discord : réglage « Où vont les raids », Nouveauté n°91 ».

### Task 12 : nouvelle annonce du raid sur Discord (piste B)

**Spec :** `docs/superpowers/specs/2026-12-11-annonce-raid-design.md` (validée par Flo le 11/12), maquette
`maquette-annonce-raid-B.png` (source : `/tmp/claude-0/s/405414735112/scratchpad/maq3/annonce-b.html`).

**Files :**
- Modify : `apps/bot/src/render.ts`, `apps/bot/src/ids.ts`, `apps/bot/src/main.ts`, `apps/bot/src/api.ts`,
  `apps/bot/src/i18n/en.json`, `apps/api/src/internal.ts` (vue du raid), `apps/web/src/news.ts` et
  `apps/web/src/i18n/en.json` (Nouveauté n°91).
- Test : `apps/bot/test/bot.test.ts` (partie « annonce »), `apps/bot/test/anglais.test.ts`, `apps/bot/test/reach.test.ts`,
  `apps/api/test/phase3.test.ts` (vue du raid).

**Interfaces :**
- Consumes : `EmojiLookup` (`emoji(cls)` : icône de classe ; `emoji(cls, spec)` : icône de spé), `lootModeLabel`,
  `classesOf`, `SIGNUP_LABEL`.
- Produces :
  - vue du raid (API et `RaidView.raid` du bot) : `leader: string | null` (nom affiché du créateur du raid) et
    `lootMode: LootMode` ; les inscrits restent dans l'ordre d'arrivée (`listSignups`) ;
  - `renderEmbed(v, emoji)` : `title` = nom du raid (`url` du raid) ; `description` = « {guilde} · {mode de butin} »,
    puis « 👑 **{leader}**  📅 **<t:X:D>**  🕘 **<t:X:t>**  ⏳ <t:X:R> » (sans date : seulement 👑), puis
    « 👥 **{viennent} / {taille}**  {🛡️} **n**  {✚} **n**  {⚔️} **n** » (icônes de rôle du bot si elles existent) ;
    champs : une colonne `inline` par classe ayant des inscrits qui viennent, dans l'ordre de `classesOf`, nom
    « {icône de classe} {Pluriel} ({n}) », lignes « `{rang}` {icône de spé} **{nom}** » (+ « ⏰ » en retard ; sans icône :
    « · {spé} » après le nom ; `rang` = position dans `v.signups`, à partir de 1), coupées par `fitLines` ; inscrits sans
    classe : colonne « Sans classe » ; compo validée : les colonnes sont celles d'aujourd'hui (groupes, puis
    « Inscrits non placés ») sous le même en-tête ; `footer.text` = « 🤔 Peut-être (n) noms · 🔁 Reroll (n) noms ·
    🪑 Banc (n) noms · ❌ Absents (n) » (parties vides omises ; rien : pas de pied) ; plus de `timestamp` ;
  - `renderButtons(v)` : une rangée : « ✅ Je viens » (`st`/`present`, vert), « 🤔 Peut-être » (`st`/`tentative`),
    « Absent » (`st`/`absent`, rouge), « Autre… » (`more`), « Voir le raid » (lien) ;
  - `ids.ts` : action `{ a: "more"; raidId: string }` (`fr|more|<id>`) ; `renderMore(v): MessagePayload` : réponse
    visible du seul cliqueur, boutons « ⏰ En retard », « 🔁 Reroll », « 🪑 Banc » (`st`) et « Me désinscrire » (`off`) ;
  - libellés pluriels des classes FR/EN dans `render.ts` (`Guerriers`/`Warriors`, `Paladins`, `Chasseurs`/`Hunters`,
    `Voleurs`/`Rogues`, `Prêtres`/`Priests`, `Chamans`/`Shamans`, `Mages`, `Démonistes`/`Warlocks`, `Druides`/`Druids`).

- [ ] **Step 1 : tests (échouent)**, `bot.test.ts` partie « annonce » réécrite (vue de test avec `leader: "Tournicoti"`,
  `lootMode: "softres"`, `size: 20`, date `2026-12-10T20:00:00.000Z`) :
  ```ts
  const e = renderAnnouncement(view()).embeds[0]!;
  expect(e.description).toContain("· Soft reserve");
  expect(e.description).toContain("👑 **Tournicoti**  📅 **<t:1796932800:D>**  🕘 **<t:1796932800:t>**  ⏳ <t:1796932800:R>");
  expect(e.description).toMatch(/👥 \*\*\d+ \/ 20\*\*/);
  expect(e.fields!.every(f => f.inline)).toBe(true);           // une colonne par classe
  expect(e.fields![0]!.name).toBe("Guerriers (3)");             // sans émojis : le pluriel et le nombre
  expect(e.fields![0]!.value.split("\n")[0]).toBe("`1` **Brakka** · Protection");
  expect(e.footer!.text).toBe("🤔 Peut-être (2) Kaelith, Vorn · 🪑 Banc (1) Sarn · ❌ Absents (3)");
  expect(e.timestamp).toBeUndefined();
  const row = renderAnnouncement(view()).components;
  expect(row).toHaveLength(1);
  expect(row[0]!.components.map(c => ("label" in c ? c.label : ""))).toEqual(["✅ Je viens", "🤔 Peut-être", "Absent", "Autre…", "Voir le raid"]);
  expect(decodeId(encodeId({ a: "more", raidId: RAID }))).toEqual({ a: "more", raidId: RAID });
  expect(renderMore(view()).components[0]!.components.map(c => ("label" in c ? c.label : ""))).toEqual(["⏰ En retard", "🔁 Reroll", "🪑 Banc", "Me désinscrire"]);
  ```
  plus : avec émojis, l'en-tête de colonne commence par l'icône de classe et la ligne par l'icône de spé ; un retardataire
  finit par « ⏰ » ; 40 DPS d'une classe : la colonne finit par « … et N autres » ; compo publiée : colonnes « Groupe n »
  sous le même en-tête (`reach.test.ts` adapté) ; `anglais.test.ts` : « Warriors (3) », « ✅ I'm in », « Maybe »,
  « Other… », « View raid », pied « 🤔 Maybe (2) … » (libellés anglais existants des statuts) ; rappel de la veille : même
  rangée de boutons. API (`phase3.test.ts`) : la vue du raid donne `leader` (nom du créateur) et `lootMode`.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** implémenter (API : `leader`, `lootMode` dans `layout`/`view` ; bot : `render.ts`, `ids.ts`, gestion de
  `more` dans `main.ts` : `reply` éphémère avec `renderMore`) ; textes anglais du bot ; anciens textes inutilisés retirés.
- [ ] **Step 4 :** bot et API verts, typecheck vert, `node scripts/i18n-check.mjs` vert.
- [ ] **Step 5 :** Nouveauté n°91 : une phrase sur la nouvelle annonce (colonnes par classe, numéros d'arrivée, 5 boutons
  dont « Autre… ») ; anglais ; i18n-check vert.
- [ ] **Step 6 :** commit « Discord : nouvelle annonce du raid ».

### Task 13 : vérification et livraison

- [ ] **Step 1 :** `npm run typecheck`, `npm test`, tests Lua, `npm run build`, build du Companion, e2e complets
  (`forever_e2e` recréée) ; chiffres notés.
- [ ] **Step 2 :** patch `butin-raids.patch` (`git format-patch --binary --stdout origin/main`), vérifié par `git am` sur
  `origin/main` (arbre identique) ; ou push de `claude/butin-raids` si le dépôt est dans les sources de la session.
- [ ] **Step 3 :** livraison (conversation et Claude outputs : patch et captures), registre `claude/patchs-en-attente.md`
  (livré, entrée en attente du parcours), rapport `claude/butin-raids-rapport.md` (« Ce qu'il reste à faire » à jour),
  commandes pour Flo : PC (PowerShell, `C:\Dev\forever-roster`) `git am` puis `git push` ; serveur (bash,
  `~/forever-roster`) `bash scripts/deploy.sh`, puis `bash scripts/fetch-item-icons.sh` ; sur Discord : donner « Gérer les
  salons » au bot sur la catégorie de #raids, activer « Un salon pour chaque raid », supprimer à la main les anciens
  salons des raids récurrents.
