# Notes de strat — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** les fiches de boss deviennent des notes de strat : rotation dans l'ordre et rappel de strat sur le site, cadre
« Strat » en jeu affiché pendant le combat, retouche par le chef et ses assistants envoyée au raid.

**Architecture :** le site et l'API ajoutent trois champs aux fiches (`ordered`, `strat`, `version`) sans migration ; le
bloc FRG les porte (champ de plus sur `F` et `T`, lignes `D`). Dans l'addon, le mécanisme de retouche des soins sort de
`Heals.lua` dans un module commun `RaidDocs.lua` ; `Strat.lua` (données, retouche, annonce) et `StratUI.lua` (cadre,
Options, sous-onglet) s'en servent, et `RA.Sheets()` rend les fiches retouchées à tout l'addon.

**Tech Stack :** TypeScript (game-data, Fastify + Drizzle, React), Vitest, Playwright ; Lua 5.1 (client WoW), tests
`addon/tests/*.lua`.

**Spec :** `docs/superpowers/specs/2026-12-14-notes-de-strat-design.md` (maquettes `maquette-strat-site.png` et
`maquette-strat-jeu.png`, validées).

## Global Constraints

- Addon **1.9.0**, Nouveauté **n°96**, **pas de migration** (champs nouveaux dans le jsonb `raids.prep`).
- Français correct et anglais partout : site (`apps/web/src/i18n/en.json`, `node scripts/i18n-check.mjs`), addon (`L[...]`,
  `N(...)`, `Locale_en.lua`, `lua5.1 addon/tests/locale_check.lua`, `LOCALE_AUDIT` de `wow_sim.lua`).
- Limites : rappel de strat **3 lignes de 100 caractères** au plus par fiche ; lignes de tâche, intitulés, consignes,
  persos : limites actuelles (`PREP_LIMITS`).
- Compatibilité : un addon plus ancien ignore les champs et lignes nouveaux ; les soins gardent **exactement** leurs
  messages `HR` / `HB` / `HQ` et leur sauvegarde `ForeverRosterDB.healEdits`.
- Messages de la strat : codes **`NR`** (retouche), **`NB`** (fiche montrée à tout le raid), **`NQ`** (demande des
  retouches) — vérifiés libres le 14/12 (codes pris : BC, CQ, CR, HB, HQ, HR, LA, LC, LK, LO, LV, RLY, SHD, SHQ, SHV, SHW,
  SHZ, SUA, SUP, VQ, VR). Sauvegarde des retouches de strat : `ForeverRosterDB.stratEdits`.
- Retouches en jeu : pour la soirée seulement (12 h après l'heure du raid), jamais renvoyées au site.
- Commits au nom de Sleyvazh (adresse noreply) avec les lignes Co-Authored-By / Claude-Session ; livraison en `.patch`
  sur le dernier `origin/main`.

## Review Focus

1. **Soins après la sortie des briques** : un addon 1.8.1 et un addon 1.9.0 dans le même raid s'échangent les retouches
   des soins comme avant → test « messages HR identiques à 1.8.1 » (Task 5).
2. **Fiche d'un boss sans identifiants** (Hyjal Summit, boss saisi à la main) : le cadre suit le choix du chef ou le nom
   ciblé, sans erreur → test dans Task 6.
3. **Texte tapé en jeu avec « ; », « | » ou un retour à la ligne** : nettoyé avant l'envoi, la fiche reçue reste lisible
   → test dans Task 6.
4. **Fiche qui n'a que le rappel** (aucune ligne de tâche) : gardée par l'API, exportée, lue par l'addon, montrée par le
   cadre → tests dans Tasks 1, 2, 4 et 7.
5. **Soirée chargée** (plusieurs raids dans la fenêtre, 30 fiches, rappels pleins) : le bloc reste sous
   `MAX_SHARED_BYTES` → test dans Task 1.

---

### Task 1 : game-data — fiches, versions, lignes du bloc FRG

**Files :**
- Modify : `packages/game-data/src/prep.ts`, `packages/game-data/src/addon.ts`, `docs/addon-format.md`
- Test : `packages/game-data/src/prep.test.ts`, `packages/game-data/src/addon-strat.test.ts` (nouveau),
  `packages/game-data/src/share.test.ts` (régénère `addon/tests/sample.frg`)

**Interfaces :**
- Produces :
  - `BossRow.ordered?: boolean` ; `BossSheet.strat?: string[]` ; `BossSheet.version?: number` ;
    `PREP_LIMITS.strat = 3`, `PREP_LIMITS.stratText = 100`.
  - `stampSheetVersions(prev: BossSheet[], next: BossSheet[], now: number): BossSheet[]` : fiches rapprochées par
    `bossKey(name)` ; contenu identique (lignes avec `ordered`, rappel) → version de `prev` gardée (absente reste absente) ;
    nouvelle ou changée → `now`.
  - `sheetHasContent(b: { rows: unknown[]; strat?: string[] }): boolean` : au moins une ligne ou une ligne de rappel.
  - `GroupExportRaid.bosses[]` : `{ name, encounterId, npcIds, version?, strat?, rows: { label, names, text, ordered? }[] }`
    et `GroupExportRaid.keepEmptySheets?: boolean`.
  - Lignes : `F;<raid>;<idx>;<rencontre>;<PNJ>;<nom>[;<version>]` (version ajoutée si > 0) ;
    `T;<raid>;<idx>;<intitulé>;<persos>;<consigne>[;o]` (`;o` si `ordered`) ; `D;<raid>;<idx>;<texte>` (une par ligne de
    rappel, après les `T` de sa fiche, hors du compte de END). Une fiche part si `sheetHasContent`, ou toujours (ligne
    `F` seule) quand `keepEmptySheets`.

- [x] **Step 1 : tests qui échouent**
  - `prep.test.ts` : `stampSheetVersions` garde la version d'une fiche identique, prend `now` pour une fiche dont une
    case `ordered` ou une ligne de rappel change, et pour une fiche nouvelle ; ignore la casse et les accents du nom.
  - `addon-strat.test.ts` :
    - « rotation et rappel » : une fiche `{ version: 1765000000, rows: [{ label: "Kick", names: ["Gorrak","Vesper"], text: "", ordered: true }], strat: ["Fils à la submersion"] }` donne `F;r1;1;672;11502;Ragnaros;1765000000`, `T;r1;1;Kick;Gorrak,Vesper;;o`, `D;r1;1;Fils à la submersion`, dans cet ordre ;
    - « rappel seul » : une fiche sans lignes avec un rappel part (`F` puis `D`) ;
    - « boss vides » : `keepEmptySheets: true` envoie la ligne `F` d'une fiche vide ; sans, rien ;
    - « ancien format » : une fiche sans `version` ni `ordered` donne exactement les lignes d'aujourd'hui (`F;r1;1;672;11502;Ragnaros`, `T;r1;1;Tank principal;Grumdal;`) ;
    - « soirée chargée » (Review Focus 5) : 3 raids × 30 fiches × 12 lignes pleines × 3 rappels de 100 caractères → le bloc
      entier (avec un plan des soins) fait au plus `MAX_SHARED_BYTES` octets avant la signature.
- [x] **Step 2 :** `cd packages/game-data && npx vitest run src/prep.test.ts src/addon-strat.test.ts` → échecs attendus
  (fonctions absentes, lignes différentes).
- [x] **Step 3 :** implémenter dans `prep.ts` et `addon.ts` ; texte nettoyé avec `clean` et coupé à 100 caractères pour
  `D`. Si la soirée chargée dépasse : les lignes `D` les plus éloignées de maintenant partent en dernier et s'arrêtent à
  un plafond `MAX_STRAT_BYTES = 8_000` (exporté), comme `MAX_HEAL_BYTES`.
- [x] **Step 4 :** `npx vitest run` (game-data) vert ; `share.test.ts` régénère `addon/tests/sample.frg` (une fiche avec
  rotation et rappel s'y trouve) ; `docs/addon-format.md` décrit `D`, le champ version de `F` et `o` de `T`.
- [x] **Step 5 :** commit « Notes de strat : rotation, rappel et version des fiches (game-data, format) ».

### Task 2 : API — enregistrer et exporter

**Files :**
- Modify : `apps/api/src/routes/prep.ts`, `apps/api/src/routes/addon.ts`
- Test : `apps/api/test/g.test.ts`

**Interfaces :**
- Consumes : Task 1 (`stampSheetVersions`, `sheetHasContent`, `PREP_LIMITS`, `keepEmptySheets`).
- Produces : `PUT /groups/:id/raids/:raidId/prep` accepte `rows[].ordered` (booléen, facultatif), `strat` (≤ 3 chaînes
  ≤ 100 après `trim`, facultatif) et ignore `version` envoyé ; renvoie les fiches avec leur `version`. L'export
  (`/groups/:id/addon-export`) envoie, pour les raids de la fenêtre `HEAL_EXPORT_BEFORE_MS` / `HEAL_EXPORT_AFTER_MS`
  (`lib/heals.ts`), les fiches avec rappel et les boss vides de l'instance (`knownBosses`, fusionnés par `bossKey`,
  `keepEmptySheets: true`) ; hors fenêtre, comme aujourd'hui (sans rappel ni boss vides), `ordered` et `version` compris.

- [x] **Step 1 : tests qui échouent** (dans `g.test.ts`, nouveau `it("notes de strat : rotation, rappel, version, export de la soirée")`) :
  - un officier enregistre Ragnaros avec une ligne `ordered` et deux lignes de rappel (dont une vide, retirée) → la
    réponse a `strat` d'une ligne et une `version` > 0 ; un second `PUT` identique garde la version ; une ligne de rappel
    changée la change ;
  - une fiche de boss connu **sans lignes mais avec un rappel** est gardée (aujourd'hui retirée) ;
  - plus de 3 lignes de rappel, ou une de 101 caractères → 400 ;
  - un membre ne peut pas enregistrer (403, comme aujourd'hui) ;
  - export pour un raid dans 2 h : `F;<r>;1;672;11502;Ragnaros;<version>`, `T;…;o`, `D;<r>;1;…`, et une ligne `F` pour
    chaque autre boss de Molten Core ; pour un raid dans 3 jours : pas de `D` ni de boss vides ;
  - le raid suivant du même nom reprend la fiche avec son rappel et sa version (`inheritPrep`).
  - Mettre à jour l'attendu existant `F;${r};1;672;11502;Ragnaros` du test « conseil du butin… » (la fiche a maintenant
    une version : comparer le début de ligne).
- [x] **Step 2 :** `cd apps/api && DATABASE_URL_TEST=postgres://forever:forever@localhost:5432/forever_test npx vitest run test/g.test.ts` → échecs attendus.
- [x] **Step 3 :** implémenter (schéma zod, filtre de `PUT` : garder une fiche si lignes, rappel ou boss non connu ;
  `stampSheetVersions(r.prep.bosses, next, Math.floor(Date.now() / 1000))` ; export).
- [x] **Step 4 :** suite de l'API verte (`npx vitest run`).
- [x] **Step 5 :** commit « Notes de strat : l'API garde rotation, rappel et version, et les exporte pour la soirée ».

### Task 3 : site — éditeur de fiche (maquette `maquette-strat-site.png`)

**Files :**
- Modify : `apps/web/src/components/RaidPrep.tsx`, `apps/web/src/styles.css`, `apps/web/src/i18n/en.json`
- Test : `e2e/consommables.spec.ts` (nouveau test « fiche de boss : rotation et rappel de strat ») 

**Interfaces :**
- Consumes : Task 2 (champs de la réponse de `/prep`).

- [x] **Step 1 : test e2e qui échoue** : l'officier ouvre Préparation › Ragnaros, ajoute deux persos à une ligne
  « Kick », coche « Dans l'ordre (rotation) » → les puces montrent 1 et 2 ; « › » sur la première les inverse ; il
  remplit « Rappel de strat » (ligne 1) ; après rechargement, l'ordre et le rappel sont là ; la liste des boss affiche
  « 1 ligne · strat » ; l'aperçu dit « … verra en ciblant Ragnaros, et pendant le combat : « Kick : 1er » » (pour le perso
  mis en tête) ; un membre voit la rotation numérotée et le rappel en lecture seule.
- [x] **Step 2 :** construire (`npm run build`) puis lancer ce test → échec attendu.
- [x] **Step 3 :** implémenter comme la maquette : case « Dans l'ordre (rotation) » visible dès qu'une ligne a un perso ;
  puces numérotées et boutons ‹ › (libellés accessibles « Avancer {name} » / « Reculer {name} ») quand elle est cochée ;
  bloc « Rappel de strat » (3 champs, 100 caractères, aide « 3 lignes de 100 caractères au plus · vu par tout le raid ») ;
  `tn` du compteur de la liste suivi de « · strat » quand le rappel est rempli ; aperçu avec la place dans la rotation
  (1er / 2e … en français, 1st / 2nd … en anglais). Textes en anglais dans `en.json`.
- [x] **Step 4 :** `node scripts/i18n-check.mjs` sans manque ; `npm run typecheck` ; le test e2e passe.
- [x] **Step 5 :** commit « Notes de strat : rotation et rappel dans la fiche de boss du site ».

### Task 4 : addon — lecture du bloc FRG

**Files :**
- Modify : `addon/ForeverRoster/Format.lua`, `addon/ForeverRoster/Raid.lua` (`RA.Sheets`, provisoire : rend aussi les
  fiches qui n'ont qu'un rappel)
- Test : `addon/tests/format_test.lua`

**Interfaces :**
- Produces : fiche lue `{ name, encounterId, npcIds, version (0 par défaut), rows = { { label, names, text, ordered } }, strat = { … } }` ;
  `ns.Format.TaskRow(f: table, i: number) -> row|nil` (champs à partir de `i` : intitulé, persos, consigne, `o`), servant
  au bloc FRG et aux retouches de la Task 6.

- [x] **Step 1 : tests qui échouent** dans `format_test.lua` : le bloc de la ligne 69 enrichi (`F;…;Ragnaros;1765000000`,
  `T;r1;1;Kick;Gorrak,Vesper;;o`, `D;r1;1;Fils à la submersion`, `D;r1;1;Recul`) → `version == 1765000000`,
  `rows[…].ordered == true`, `strat` de 2 lignes ; une 4e ligne `D` ignorée ; un texte de 150 caractères coupé à 100 ;
  une fiche `F` sans `T` mais avec `D` gardée ; l'ancien bloc (sans version ni `o`) lu comme avant (`ordered == false`,
  `version == 0`, `strat` vide).
- [x] **Step 2 :** `lua5.1 addon/tests/format_test.lua` → échec attendu.
- [x] **Step 3 :** implémenter.
- [x] **Step 4 :** les 5 tests Lua verts (`format_test`, `crypto_test`, `inflate_test`, `wow_sim`, `locale_check`) et
  `luac5.1 -p` sur les fichiers changés.
- [x] **Step 5 :** commit « Notes de strat : l'addon lit rotation, rappel et version des fiches ».

### Task 5 : addon — briques communes (`RaidDocs.lua`), soins inchangés

**Files :**
- Create : `addon/ForeverRoster/RaidDocs.lua` (dans le `.toc`, avant `Heals.lua`)
- Modify : `addon/ForeverRoster/Heals.lua`, `addon/ForeverRoster/ForeverRoster.toc`
- Test : `addon/tests/wow_sim.lua`

**Interfaces :**
- Produces : `ns.RaidDocs.New(spec) -> D`, avec
  `spec = { label, codes = { edit, pick, ask }, store, site = fn() -> raidId, docs, raidTime, keyOf = fn(doc) -> key,
  bossOf = fn(n, doc) -> { name, encounterId, npcIds }|nil, fallback = fn(docs) -> n|nil, encode = fn(docs) -> text,
  decode = fn(text) -> docs, tooLong = texte }` (docs : `{ [n] = doc }`, clé `""` réservée au plan de base des soins) ;
  `D.Docs() -> raidId, docs, raidTime, byKey`, `D.Shown() -> n|nil, source` (« encounter », « target », « leader »,
  sinon `spec.fallback`), `D.Work() -> work, docs` (`work = { raid, docs, original, created }`), `D.Working(n)`,
  `D.WorkDocs()`, `D.Discard()`, `D.Send(differs: fn(original, doc) -> bool) -> bool`,
  `D.Pack(r8, version, docs) -> messages|nil`, `D.SetLeaderPick(n) -> bool`, `D.AskEdits() -> bool`,
  `D.Accept(sender, r8, version) -> bool`, `D.RankOf(name)`, `D.CanEdit()`, `D.OnChange(fn)`, `D.Changed()`,
  `D.InEncounter()`, `D.ResetSession()` ; aides `ns.RaidDocs.norm`, `.copy`, `.clean`. Le module enregistre ses trois
  codes (`RA.On`) et les événements (cible, rencontre, combat, roster, entrée dans le monde) pour chaque type.
- `Heals.lua` garde **toutes** ses fonctions publiques (`H.Plans`, `H.Shown(mode)`, `H.Edit`, `H.Toggle`, `H.Replace`,
  `H.Add`, `H.Pending`, `H.IsChanged`, `H.Working`, `H.WorkPlans`, `H.Discard`, `H.Send`, `H.SetLeaderPick`, `H.Pack`,
  `H.Accept`, `H.RankOf`, `H.AskEdits`, `H.InEncounter`, `H.ResetSession`, `H.OnChange`, `H.Changed`, `H.KeyOf`, …) en
  s'appuyant sur `D`.

- [x] **Step 1 : tests de garde** (avant de toucher au code, ils passent sur 1.8.1) dans `wow_sim.lua` : « messages HR
  identiques à 1.8.1 » (Review Focus 1) — `H.Pack("4a1e0000", 1765000000, { [0] = <plan de base de l'essai>, [1] = <plan
  Ragnaros> })` égale une liste de chaînes figée dans le test ; « HB » : `H.SetLeaderPick(0)` puis `(n)` envoient
  `HB;<r8>;b;` puis `HB;<r8>;p;Ragnaros` ; « HQ » : `H.AskEdits()` envoie `HQ;<r8>;<version>`.
- [x] **Step 2 :** `lua5.1 addon/tests/wow_sim.lua` → ces tests **passent** sur le code actuel (ils figent le comportement).
- [x] **Step 3 : test qui échoue** : « deux types ne se mélangent pas » — un second type créé avec
  `ns.RaidDocs.New{ codes = { edit = "ZR", pick = "ZB", ask = "ZQ" }, store = "zEdits", … }` : une retouche envoyée par ce
  type n'apparaît pas dans `H.Plans()`, et une retouche des soins n'apparaît pas dans ses `Docs()`.
- [x] **Step 4 :** créer `RaidDocs.lua`, y déplacer le mécanisme de `Heals.lua` (garde, morceaux, réception, rattrapage,
  choix du chef, document affiché, événements), réécrire `Heals.lua` dessus.
- [x] **Step 5 :** les 5 tests Lua verts **sans modifier un seul test existant des soins** ; `luac5.1 -p` ; commit
  « Briques communes : le mécanisme de retouche des soins sort dans RaidDocs.lua ».

### Task 6 : addon — `Strat.lua` (fiches de la soirée, ma tâche, retouche, annonce)

**Files :**
- Create : `addon/ForeverRoster/Strat.lua` (dans le `.toc`, après `Heals.lua`)
- Modify : `addon/ForeverRoster/Raid.lua` (`RA.Sheets`, `RA.SheetLines`, `RA.MyTasks`), `addon/ForeverRoster/RaidUI.lua`
  (bandeau : place dans la rotation), `addon/ForeverRoster/Locale_en.lua`
- Test : `addon/tests/wow_sim.lua`

**Interfaces :**
- Consumes : Task 4 (forme des fiches, `ns.Format.TaskRow`), Task 5 (`ns.RaidDocs.New`).
- Produces (`ns.Strat = S`) :
  - `S.Docs()` (fiches du raid en cours, retouches comprises, y compris les boss vides) ; `S.Sheets() -> { fiche }`
    (celles qui ont des lignes ou un rappel, triées par nom ; `RA.Sheets()` la rend quand `ns.Strat` existe) ;
    `S.Shown() -> n|nil, source`.
  - `S.Tasks(sheet, who?) -> { { label, place?, count?, before = { noms }, after = { noms }, text } }` et
    `S.TaskText(task) -> string` (« Kick : 2e (après Gorrak, puis Kaelis) » ; anglais « Kick: 2nd (after Gorrak, then
    Kaelis) ») ; `S.Ordinal(n) -> string` selon `ns.Lang()` (fr : 1er, 2e… ; en : 1st, 2nd, 3rd, 4th, 11th, 12th, 13th,
    21st…).
  - Retouche (chef et assistants, sinon sans effet) : `S.Edit(n) -> doc`, `S.AddName(n, row, name)`,
    `S.RemoveName(n, row, name)`, `S.Move(n, row, name, dir)` (dir −1 / +1), `S.SetOrdered(n, row, on)`,
    `S.SetLabel(n, row, text)`, `S.SetText(n, row, text)`, `S.SetStrat(n, i, text)`, `S.AddRow(n)`,
    `S.Replace(old, new)` (toutes les fiches), `S.Pending() -> nombre`, `S.IsChanged(n, row, part) -> bool`
    (`part` : « label », « text », « names », « ordered », ou `row = "strat"` et `part = i`), `S.Discard()`, `S.Send()`,
    `S.SetLeaderPick(n)`, `S.CanEdit()`, `S.OnChange(fn)`.
  - `S.AnnounceText(n) -> string`, `S.Announce(n)`, `S.WhisperTexts(n) -> { [prénom] = texte }`, `S.Whisper(n)` (sur le
    modèle des soins : pas pendant une rencontre ; chuchotement en morceaux de 250).
  - Textes nettoyés à la saisie (`;`, `|`, retours à la ligne → espace) et coupés (intitulé 40, consigne 120, rappel 100).

- [x] **Step 1 : tests qui échouent** (`wow_sim.lua`, section « Notes de strat ») :
  - ma tâche : Vesper 2e d'une ligne « Kick » dans l'ordre → `S.TaskText` = « Kick : 2e (après Gorrak, puis Kaelis) » ;
    même ligne sans l'ordre → « Kick » ; Gorrak → « Kick : 1er (puis Vesper) » ; en anglais (langue forcée à « en ») →
    « Kick: 2nd (after Gorrak, then Kaelis) » ; `S.Ordinal` 1, 2, 3, 4, 11, 12, 13, 21, 22 en anglais ;
  - fiche affichée : rencontre (`ENCOUNTER_START`) > boss ciblé > choix du chef ; rien sans aucune des trois ;
    une fiche **sans identifiants** reconnue par le nom ciblé et par le choix du chef (Review Focus 2) ;
  - retouche : `S.Move` inverse Gorrak et Vesper → `S.IsChanged(n, row, "names")` et `S.Pending() == 1` ; `S.Send()`
    envoie des messages `NR;` (aucun `HR;`) ; reçue chez un autre joueur (rang assistant), la fiche retouchée remplace
    celle du site ; une fiche du site **plus récente** (version) l'emporte sur la retouche ;
  - texte avec « ; », « | » et un retour à la ligne (Review Focus 3) : `S.SetText(n, 1, "a;b|c\nd")` → après envoi et
    réception, la consigne vaut « a b c d » ;
  - un membre sans droit : chaque fonction de retouche est sans effet ;
  - `S.Replace("Kaelis", "Brakka")` remplace dans toutes les fiches ;
  - boss vide de l'instance rempli en jeu (`S.AddRow`, `S.AddName`) puis envoyé : il apparaît dans `S.Sheets()` ;
  - `RA.Sheets()`, `RA.MyTasks()` et `RA.SheetLines()` lisent la fiche retouchée (`RA.SheetLines` numérote une ligne
    dans l'ordre : « 1 Gorrak, 2 Vesper ») ;
  - `S.AnnounceText` : « Strat · Ragnaros · Kick : 1 Gorrak, 2 Vesper · … » suivi des lignes de rappel ;
    `S.WhisperTexts` : seulement les joueurs du raid sans l'addon qui ont une tâche.
- [x] **Step 2 :** `lua5.1 addon/tests/wow_sim.lua` → échecs attendus.
- [x] **Step 3 :** implémenter (`S` créé avec `ns.RaidDocs.New{ label = "strat", codes = { edit = "NR", pick = "NB",
  ask = "NQ" }, store = "stratEdits", … }`, `fallback` → nil ; format d'une retouche : lignes `F;<n>;<rencontre>;<PNJ>;<nom>`,
  `T;<n>;…` (via `ns.Format.TaskRow`), `D;<n>;<texte>`) ; brancher `RA.Sheets`, `RA.MyTasks`, `RA.SheetLines`, le
  bandeau ; traductions.
- [x] **Step 4 :** 5 tests Lua verts ; `luac5.1 -p` ; commit « Notes de strat : fiches de la soirée, ma tâche, retouche et
  annonce (Strat.lua) ».

### Task 7 : addon — `StratUI.lua` (cadre, Options, sous-onglet ; maquette `maquette-strat-jeu.png`)

**Files :**
- Create : `addon/ForeverRoster/StratUI.lua` (dans le `.toc`, après `Strat.lua`)
- Modify : `addon/ForeverRoster/UI.lua` (onglet `strat` après `soins`, page, rafraîchissement, Options),
  `addon/ForeverRoster/RaidUI.lua` (pas de bandeau au ciblage quand le cadre est activé),
  `addon/ForeverRoster/Test.lua` (fiche d'essai de Ragnaros : ligne « Kick » dans l'ordre avec le joueur, rappel de
  2 lignes), `addon/ForeverRoster/Locale_en.lua`
- Test : `addon/tests/wow_sim.lua`

**Interfaces :**
- Consumes : Task 6 (`ns.Strat`), `ns.NoteFrame` (clé `strat`), modèle de `HealsUI.lua` (`HU.Layout`, pools, `menuItem`).
- Produces (`ns.StratUI = SU`) : `SU.Config()` (réglages `shown`, `content` = « mine » par défaut ou « all », `combat`
  vrai par défaut), `SU.Content(mode?) -> title, source, rows`, `SU.Update()`, `SU.Note()`, `SU.Preview(on)`,
  `SU.FillOptions(rows)` (section « Notes de strat » avec l'apparence), `SU.TabModel()`, `SU.SelectSheet(i)`,
  `SU.BuildTab(p)`, `SU.RefreshTab(p)` ; `ns.UI.RefreshStrat()` (redessin quand la strat change, comme
  `RefreshSoins`).

- [x] **Step 1 : tests qui échouent** (`wow_sim.lua`) :
  - cadre masqué par défaut, même avec une fiche ; activé : titre « Strat · Ragnaros », source « boss ciblé » ; ma tâche
    surlignée puis les lignes de rappel ; sans tâche : « Pas de tâche pour toi sur ce boss. » puis le rappel ;
  - **fiche qui n'a que le rappel** (Review Focus 4) : le cadre montre le rappel seul ;
  - « Fiche entière » : toutes les lignes, mon nom surligné, rotation numérotée ;
  - pendant le combat : visible si « Le garder affiché », caché sinon et réaffiché à `PLAYER_REGEN_ENABLED` ;
  - cadre activé : pas de bandeau « Ta tâche » au ciblage ; `/fr boss` montre toujours la fiche entière ;
  - Options : « Notes de strat », « Afficher le cadre « Strat » en raid », « Ma tâche et le rappel », « Fiche entière »,
    « Le garder affiché », réglages d'apparence ; aperçu pendant les Options ;
  - sous-onglet : modèle (fiches et boss vides de l'instance dans la liste ; lignes avec puces numérotées, « ! » d'un
    absent, champs ; contour vert sur un changement) ; dessin avec « Fiche : », « Montrer cette fiche à tout le raid »
    (seulement pour une fiche que le raid a), « Rappel de strat », « + Ajouter une ligne », « Envoyer au raid »,
    « Annoncer au raid », « Leur chuchoter leur tâche » ; les listes (fiches, « + perso », « Remplacer par… »)
    s'ouvrent ; lecture seule sans droit ; fenêtre étroite (430 px) sans chevauchement (même approche que `HU.Layout`) ;
  - raid d'essai : la fiche de Ragnaros a la ligne « Kick » et le rappel.
- [x] **Step 2 :** `lua5.1 addon/tests/wow_sim.lua` → échecs attendus.
- [x] **Step 3 :** implémenter comme la maquette (champs de saisie : `EditBox` validée à Entrée ou en perdant le focus ;
  flèches et pastilles en textures du jeu, pas de ▾ ● ☐ ☑ ⚠ dans les textes) ; traductions.
- [x] **Step 4 :** 5 tests Lua verts ; `luac5.1 -p` ; commit « Notes de strat : cadre « Strat », Options et sous-onglet de
  retouche (StratUI.lua) ».

### Task 8 : sortie 1.9.0 et vérification complète

**Files :**
- Modify : `addon/ForeverRoster/ForeverRoster.toc` (`## Version: 1.9.0`), `addon/ForeverRoster/CHANGELOG.md` (`## 1.9.0`,
  anglais puis « Français : »), `addon/README.md` (paragraphe « Fiches de boss » : rotation, rappel, cadre « Strat »,
  sous-onglet), `apps/web/src/news.ts` (n°96, `kind: "addon"`, `version: "1.9"`), `apps/web/src/i18n/en.json`,
  `docs/superpowers/plans/2026-12-14-notes-de-strat.md` (cases cochées)

- [x] **Step 1 :** version, CHANGELOG, README, Nouveauté n°96 et son anglais (`python3 …/i18n_add.py`) ;
  `node scripts/i18n-check.mjs` sans manque.
- [x] **Step 2 : vérification complète** : `npm run typecheck` ; tests game-data, API (Postgres démarré), bot ; 5 tests
  Lua + `luac5.1 -p` sur tous les fichiers de l'addon ; `npm run build` ; build du Companion ; e2e complets
  (`PW_CHROMIUM_PATH=… npx playwright test`). Tout vert.
- [x] **Step 3 :** commit « Addon 1.9.0 : notes de strat (CHANGELOG, Nouveauté n°96) ».
- [x] **Step 4 :** relecture finale par un relecteur frais (branche entière), corrections avec tests.
- [x] **Step 5 :** `git fetch`, rebase sur `origin/main` si besoin, patch `notes-de-strat.patch` depuis `origin/main`,
  vérifié par `git am` dans un worktree (arbre identique, pas de `\r`) ; registre et entrée du parcours à jour.
