# Butin des nouveaux raids : plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** (1) Le module BiS (et les listes BiS envoyées à l'addon) connaît le butin de Barrow Deeps,
Hyjal Summit et du nouvel Onyxia : « raid · boss » pour chaque objet relevé, le jeton et son boss pour les pièces du
Tier 1, ce que les bilans de nos raids ont appris pour le reste, et en secours les stats lues sur un site externe
(« à confirmer ») ; les icônes manquantes se téléchargent de façon fiable. Les salons par raid et la nouvelle annonce (anciennes
tâches 8 à 12) sont partis dans le patch Discord (11/12, choix de Flo) : plan `docs/superpowers/plans/2026-12-11-discord-salons.md`.

**Architecture :** butin : les données relevées vivent dans game-data (`raid-loot.ts`, `raid-items-web.ts`, écrites à la
main depuis le relevé, avec la référence de chaque page). L'API résout la provenance d'un objet à un seul endroit
(`lib/bis-sources.ts`), utilisé par le module BiS et par la ligne V du FRG : correction d'admin, puis tables relevées
(graines, noms, raids, Tier 1), puis catalogue appris par nos bilans, puis données du jeu.

**Tech Stack :** TypeScript (game-data, Fastify + Drizzle, React, discord.js), Vitest, Playwright, bash (serveur).

**Spec :** `docs/superpowers/specs/2026-12-10-butin-raids-design.md` (copie de `claude/butin-raids-design.md`) ; maquette
validée `maquette-a-confirmer.png` (Task 7).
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
- Numéros : Nouveauté **n°91** (le patch Discord a pris n°90 et la migration 0056 ; ce patch n'a pas de migration) ;
  prochains libres ensuite : n°92, addon 1.7.10, migration 0057.
- Textes : français correct, anglais traduit (`node scripts/i18n-check.mjs`), y compris ceux du bot.
- Machines : commandes de Flo sur le **PC (PowerShell, `C:\Dev\forever-roster`)** ou le **serveur (bash, `~/forever-roster`)**, toujours dites.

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

- [ ] **Step 1 :** réserver les numéros (au partage en deux patchs : n°91 pour ce patch, sans migration) dans `claude/patchs-en-attente.md` (relire,
  ajouter la ligne du patch « butin des raids », réécrire).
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

### Task 5 : export du serveur, Nouveauté n°91, documentation, tâche du lundi

**Files :**
- Create : `scripts/export-endgame-items.sh`.
- Modify : `apps/web/src/news.ts`, `apps/web/src/i18n/en.json`, `docs/operations.md`, `packages/game-data/src/bis-sources.ts` (en-tête : renvoi vers `raid-loot.ts`).

**Interfaces :**
- Produces : `scripts/export-endgame-items.sh` (serveur) écrit `~/butin-raids-export.csv` (objets de niveau d'objet 60
  et plus ou numéro ≥ 270000 : id, name, quality, item_level, req_level, inventory_type, kind, set (`details->'set'->>'id'`),
  vu) et `~/butin-raids-catalogue.csv` (`loot_catalog` hors raids de Classic : instance, boss, item_id, seen, last_seen_at).

- [ ] **Step 1 :** script (même forme que la commande donnée à Flo le 10/12 : `sudo docker compose exec -T db sh -c 'psql … \copy … to stdout with csv header'`) ; `bash -n` vert.
- [ ] **Step 2 :** Nouveauté n°91 (site, date du jour) « Le butin des nouveaux raids dans le module BiS » : Barrow Deeps,
  Hyjal Summit et Onyxia ; « raid · boss » ; pièces du Tier 1 avec leur jeton ; ce que vos bilans apprennent complète ;
  les druides peuvent viser les armes d'hast ; traduction anglaise ; `node scripts/i18n-check.mjs` vert.
- [ ] **Step 3 :** `docs/operations.md` : partie « Butin des nouveaux raids » (tables relevées, ordre des provenances,
  export, icônes à relancer).
- [ ] **Step 4 :** tâche planifiée « Provenances BiS Forever Roster » (lundi) : `list_triggers`, puis `update_trigger`
  avec son prompt actuel plus une étape : relever les tables de butin des trois raids (pages du rapport), recouper avec
  l'export si Flo l'a envoyé, mettre à jour `raid-loot.ts` (références) et `claude/butin-raids-rapport.md` ; un objet
  relevé absent de l'export (aucune base ne l'a) entre dans `raid-items-web.ts` (Task 6) avec les stats de sa page et sa
  référence, et sort de la table quand un export le montre dans la base.
- [ ] **Step 5 :** commit « Butin des raids : export du serveur, Nouveauté n°91, documentation ».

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

### Task 8 : vérification et livraison

- [ ] **Step 1 :** `npm run typecheck`, `npm test`, tests Lua, `npm run build`, build du Companion, e2e complets
  (`forever_e2e` recréée) ; chiffres notés.
- [ ] **Step 2 :** patch `butin-raids.patch` (`git format-patch --binary --stdout discord-salons`, à appliquer après
  `discord-salons.patch`), vérifié par `git am` sur `discord-salons` (arbre identique) ; ou push de `claude/butin-raids`
  si le dépôt est dans les sources de la session.
- [ ] **Step 3 :** livraison (conversation et Claude outputs : patch et captures), registre `claude/patchs-en-attente.md`
  (livré, entrée en attente du parcours), rapport `claude/butin-raids-rapport.md` (« Ce qu'il reste à faire » à jour),
  commandes pour Flo : PC (PowerShell, `C:\Dev\forever-roster`) `git am` puis `git push` ; serveur (bash,
  `~/forever-roster`) `bash scripts/deploy.sh`, puis `bash scripts/fetch-item-icons.sh`.
