# Journal de raid — plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** une entrée « Journal » dans Forever Roster pour Barrow Deeps, Hyjal Summit et Onyxia's Lair : par boss la
tactique, le plan de salle et le butin ; par raid une carte ; sur le site, la retouche de la tactique, l'éditeur du plan
et la page d'administration des cartes.

**Architecture :**
- Les données de base (boss, tables de butin, tactiques FR/EN, tuiles des cartes) vivent dans `packages/game-data` ; un
  fichier Lua généré (`JournalData.lua`) les porte dans l'addon.
- Ce qui est propre à la guilde ou qui bouge (plans, retouches de tactique, place des boss, chances) part dans un
  **second bloc signé `FRJ`**, placé **avant** les blocs `FRG` dans le même texte (collage, Roster Companion) et partagé
  entre joueurs par une seconde instance du partage.
- Dans l'addon : `Journal.lua` (logique), `Plans.lua` (troisième type de `RaidDocs`), `JournalMap.lua` (tuiles),
  `JournalUI.lua` (écran). Le relevé du raid note les boss vaincus pour les chances.

**Tech Stack:** Lua 5.1 (simulateur `addon/tests/wow_sim.lua`), Fastify + Drizzle (Postgres), React, Vitest, Playwright,
Rust (`apps/companion/core`, tests seulement).

**Spec:** `docs/superpowers/specs/2026-12-19-journal-de-raid-design.md` (aussi `claude/journal-de-raid-design.md` dans le projet ;
copié à la tâche 1). Maquettes validées : `maquette-journal-de-raid.png` (dossier Claude outputs de Flo). Notes :
`claude/journal-de-raid.md`.

## Global Constraints

- **Départ** : seulement quand `suivi-butin.patch` (addon 1.11.0) est sur `origin/main`. Branche `claude/journal-de-raid`
  partie du dernier `origin/main` ; rebaser avant de livrer si main a bougé.
- **Numéros**, à inscrire dans `claude/patchs-en-attente.md` avant le premier commit de code (prendre les suivants libres
  s'ils sont pris) : **addon 1.12.0** (choix de Claude : nouvelle fonction), **Nouveauté n°100**, **migration 0065**
  (une seule migration pour tout le chantier).
- **Trois raids** : clés `bd`, `hyjal`, `ony` de `RAID_INSTANCES`. Rien pour les autres instances.
- **Plafonds du design** : 8 positions par plan, nom de position 24 caractères, 10 persos par position ; tactique : 4
  phases, 5 points de 160 caractères par rôle, 8 sorts ; chances affichées à partir de **10 kills** ; bloc du Journal
  59 000 octets ; fenêtre de 640 × 480 à 1200 × 900, 760 × 560 par défaut.
- **Textes** : français correct et traduction anglaise pour tout texte affiché. Addon : `Locale_en.lua`, vérifié par
  `addon/tests/locale_check.lua`. Site et API : `apps/web/src/i18n/en.json`, `apps/api/src/i18n/en.json`, vérifiés par
  `node scripts/i18n-check.mjs` (les trois catalogues « tout est bon », code 0). « plan de salle » se dit « room plan »,
  « tactique » « tactics », « retouche » « edit ».
- **Rien de Gulli** : ni code, ni texte, ni carte. Les tactiques sont écrites avec nos mots, chaque boss a sa référence.
- **Compatibilité** : le bloc `FRG` ne change pas d'un octet ; un addon 1.11.0 qui reçoit un texte `FRJ` + `FRG` charge
  ses groupes comme avant ; un site plus ancien ignore la ligne de kill du bilan. Ordre de mise en ligne : le site
  d'abord, puis le tag de l'addon.
- **Jeu** : valeurs illisibles (`ns.secret`) → se taire ; aucune fenêtre ouverte ou redessinée pendant un combat de boss ;
  rien de dessiné avant l'ouverture de l'onglet ; aucune variable de Blizzard réassignée (garde anti-taint du simulateur).
- **Raid d'essai** (`Test.lua`) : rien ne part au site ni au chat ; il continue de passer ses tests.
- **Noms dans les tests** : inventés (Thalion, Greta, Pikou, Vex, Ysalis, Orvane, Gorrak, Brakka, Nyssaël, Tournicoti).
- **Maquette avant tout écran non dessiné** (page « Cartes des raids », réglages dans Options, Journal à 640 × 480) :
  maquette envoyée à Flo et validée par la fenêtre de questions avant le code de l'écran.
- **Commits** : `git -c core.hooksPath=/dev/null -c user.name=Sleyvazh -c user.email=122741471+Sleyvazh@users.noreply.github.com commit`,
  avec les lignes de fin Co-Authored-By et Claude-Session de la session qui exécute.
- **Commandes de test** (celles de `.github/workflows/ci.yml`) :
  - game-data : `cd packages/game-data && npx vitest run <fichier>` ;
  - API : `service postgresql start`, puis dans `apps/api` :
    `DATABASE_URL_TEST=postgres://forever:forever@localhost:5432/forever_test npx vitest run <fichier>` ;
  - addon : `lua5.1 addon/tests/wow_sim.lua`, `lua5.1 addon/tests/format_test.lua`, `lua5.1 addon/tests/locale_check.lua`,
    `luac5.1 -p <fichier>` ;
  - e2e : `npm run build` puis `PW_CHROMIUM_PATH=/usr/bin/google-chrome npx playwright test <fichier>` ;
  - **tout** : `npm run typecheck`, les cinq tests Lua de la CI, `npm test`, `git diff --exit-code addon/tests/sample.frg
    addon/tests/sample.frc addon/ForeverRoster/JournalData.lua`, `npm run build`, `npx playwright test`,
    `node scripts/i18n-check.mjs`, `cargo test -p rc-core` (dans `apps/companion`).

## Review Focus

1. **Un joueur sans aucune donnée du site** (ni `FRG` ni `FRJ`) ouvre le Journal : tactiques de base et tables de butin
   s'affichent, le volet Plan dit « Pas de plan pour ce boss », aucune erreur Lua. → Tâche 6, test « sans données ».
2. **Le jeu nomme le boss autrement que le catalogue**, ou la rencontre n'est pas dans le Journal : un alias le
   retrouve ; un nom inconnu ne coche rien et ne lève rien. → Tâche 4, tests « alias » et « rencontre inconnue ».
3. **Un addon 1.11.0 reçoit `FRJ` + `FRG`** par collage, par Companion ou par le partage : ses groupes se chargent comme
   avant, et il ne relaie rien de cassé. → Tâche 9 (test « parseur actuel »), Tâche 11 (test avec `Share-1.7.3.lua`).
4. **Le bloc du Journal déborde** (soirée de Hyjal, 13 plans à 40 joueurs, toutes les retouches) : les plans du raid le
   plus proche partent d'abord, le reste est laissé de côté dans l'ordre prévu, le bloc reste signé et lisible.
   → Tâche 9, test « débordement ».
5. **/reload en plein raid** : boss tués, essais, retouches du plan pas encore envoyées par le site et plan reçu du chef
   sont toujours là. → Tâche 4 (test « /reload ») et Tâche 13 (test « /reload »).

---

## Phase 0 — relevés, avant le code

### Task 1: Branche, registre et relevés en jeu

**Files:**
- Create: `docs/superpowers/specs/2026-12-19-journal-de-raid-design.md` (copie du design du projet)
- Modify (projet) : `claude/patchs-en-attente.md` (numéros pris), `claude/journal-de-raid.md` (résultats des relevés)

- [ ] **Step 1** : vérifier que 1.11.0 est sur `origin/main` (`grep -n "Version" addon/ForeverRoster/ForeverRoster.toc`
  → `1.11.0`). Sinon s'arrêter et le dire à Flo.
- [ ] **Step 2** : créer la branche, inscrire les numéros au registre (relu juste avant), committer le design.
- [ ] **Step 3** : demander à Flo, par la fenêtre de questions, les relevés suivants, en disant la machine à chaque fois.
  - PC, en jeu, dans Barrow Deeps puis dans Hyjal Summit : `/run print(GetInstanceInfo())`.
  - PC, en jeu : `/run print(GetNumSavedInstances and GetNumSavedInstances() or "nil", GetSavedInstanceEncounterInfo and "enc" or "non")`.
  - PC, en jeu, chef ou assistant d'un raid, hors combat (test des marqueurs au sol) :
    `/run local b=CreateFrame("Button","FRJM",UIParent,"SecureActionButtonTemplate")b:SetSize(64,64)b:SetPoint("CENTER")b:SetAttribute("type","macro")b:SetAttribute("macrotext","/wm 1")b:RegisterForClicks("AnyUp","AnyDown")b:SetNormalTexture(134400)`
    puis un clic sur le carré, un clic au sol. Attendu : une étoile au sol, aucun message « blocked ». `/cwm 1` l'enlève,
    `/reload` retire le carré.
  - PC, en jeu : une capture de la minicarte dans une salle de boss de chacun des deux raids.
  - Serveur (bash, même forme que `docs/operations.md` ligne 172) :
    `select l->>'boss' as boss, count(*) from raid_logs, jsonb_array_elements(loot) l where l->>'boss' <> '' group by 1 order by 1;`
- [ ] **Step 4** : noter les réponses dans `claude/journal-de-raid.md`. Elles décident : les alias de la tâche 2, le
  suivi par verrou de la tâche 4, les marqueurs au sol de la tâche 14, les tuiles de la tâche 16.

Les tâches 2 à 15 n'attendent pas ces relevés, sauf les points nommés ci-dessus.

---

## Phase 1 — données de base

### Task 2: game-data — catalogue du Journal et fichier Lua généré

**Files:**
- Create: `packages/game-data/src/journal.ts`, `packages/game-data/src/journal.test.ts`
- Create (généré) : `addon/ForeverRoster/JournalData.lua` ; Modify : `addon/ForeverRoster/ForeverRoster.toc` (après `Bis.lua`)
- Modify: `packages/game-data/src/index.ts`, `.github/workflows/ci.yml` (`git diff --exit-code addon/ForeverRoster/JournalData.lua` à côté de celui de `sample.frg`)

**Interfaces — Produces :**
- `JOURNAL_RAIDS = ["bd", "hyjal", "ony"] as const`.
- `TACTIC_ROLES = ["tank", "heal", "melee", "ranged"] as const` ; `TACTIC_BLOCKS = [...TACTIC_ROLES, "spells"] as const` ;
  types `TacticRole`, `TacticBlock`.
- `TACTIC_LIMITS = { phases: 4, phase: 40, points: 5, point: 160, spells: 8 } as const`.
- `interface Tactic { phases: string[]; tank: string[]; heal: string[]; melee: string[]; ranged: string[]; spells: string[] }`
  (un sort = « Nom : effet » sur une ligne).
- `interface BaseTactic { fr: Tactic; en: Tactic; ref: string; at: string; unsure?: boolean }`.
- `journalBossKey(raidKey: string, bossName: string): string` → `"ony:onyxia"` (`bossKey` de `prep.ts`).
- `BOSS_ALIASES: Record<string, string[]>` (clé du Journal → noms donnés par le jeu ; rempli avec le relevé de la tâche 1).
- `matchJournalBoss(raidKey: string, gameName: string): string | null` (nom ou alias, comparés par `bossKey`).
- `interface JournalBoss { key: string; name: string; encounterId: number | null; npcIds: number[]; aliases: string[]; loot: number[] }`
  (`loot` : objets de `RAID_LOOT` pour ce boss, puis jetons de `RAID_TOKENS` de ce boss).
- `journalBosses(raidKey: string): JournalBoss[]` dans l'ordre de `RAID_INSTANCES`.
- `BASE_TACTICS: Record<string, BaseTactic>` (cette tâche : `ony:onyxia` seulement, texte de la maquette 3 complété).
- `sanitizeTacticBlock(lines: string[], block: TacticBlock): string[]` (sans `;`, `|` ni retour à la ligne, plafonds).
- `mergeTactic(base: Tactic | null, edits: Partial<Record<TacticBlock, string[]>>): Tactic`.
- `journalLua(): string` → `ns.JournalData = { raids = { { key, name, mapId, bosses = { { key, name, encounterId, npcIds,
  aliases, loot, tactic = { fr, en, ref, at, unsure } } }, sheets = {} } } }` (`sheets` rempli à la tâche 16), en-tête
  « fichier généré, ne pas modifier ».

- [ ] **Step 1: Write the failing tests**

```ts
it("trois raids, 8 + 13 + 1 boss, dans l'ordre du catalogue", () => {
  expect(JOURNAL_RAIDS.map(k => journalBosses(k).length)).toEqual([8, 13, 1]);
  expect(journalBosses("ony")[0]).toMatchObject({ key: "ony:onyxia", encounterId: 1084, npcIds: [10184] });
});
it("le butin d'Onyxia : la table du site puis le jeton de tête", () => {
  expect(journalBosses("ony")[0]!.loot.slice(0, 2)).toEqual([17064, 17068]);
  // contient les trois jetons Head de RAID_TOKENS
});
it("un alias retrouve le boss, un nom inconnu rend null", () => { /* BOSS_ALIASES de test + "Zzz" */ });
it("chaque tactique de base respecte les plafonds, a ses deux langues, une référence https et une date", () => {});
it("mergeTactic : un bloc retouché remplace le bloc de base, les autres restent", () => {});
it("sanitizeTacticBlock coupe à 5 points de 160 caractères et retire ; | et les retours à la ligne", () => {});
it("JournalData.lua est à jour", () => { /* écrit le fichier, comme share.test.ts écrit sample.frg */ });
```

- [ ] **Step 2: Run** `npx vitest run src/journal.test.ts` — Expected : FAIL (module absent).
- [ ] **Step 3: Implement** ; écrire le Lua avec des chaînes échappées (`%q` n'existe pas côté TS : échapper `\`, `"`, retours à la ligne).
- [ ] **Step 4: Run** le test, `luac5.1 -p addon/ForeverRoster/JournalData.lua`, `lua5.1 addon/tests/wow_sim.lua` — Expected : PASS, OK.
- [ ] **Step 5: Commit** — « Journal : catalogue des boss, format des tactiques et données générées pour l'addon ».

### Task 3: Contenu — tactiques de base des 22 boss

**Files:** Modify `packages/game-data/src/journal.ts` (`BASE_TACTICS`), `addon/ForeverRoster/JournalData.lua` (régénéré)

- [ ] **Step 1** : pour chaque boss, chercher au moins deux sources publiques (pages Forever de Wowhead, guides) ; noter
  la référence principale dans `ref`, la date du jour dans `at`.
- [ ] **Step 2** : écrire `fr` et `en` avec nos mots, le point le plus important de chaque rôle **en premier** (il sert
  à « Annoncer le résumé »). Une seule source, ou des sources qui se contredisent : `unsure: true`. Aucune source
  fiable : pas d'entrée pour ce boss.
- [ ] **Step 3** : `npx vitest run src/journal.test.ts` — Expected : PASS (plafonds, deux langues, référence, date).
- [ ] **Step 4** : ajouter au test « au moins 18 des 22 boss ont une tactique » ; s'il échoue faute de sources, baisser
  le seuil au nombre atteint et lister les boss sans tactique dans `claude/journal-de-raid.md`.
- [ ] **Step 5: Commit** — « Journal : tactiques de base des raids de Forever ».

---

## Phase 2 — addon : Journal, suivi du run, butin

### Task 4: Addon — `Journal.lua` : raids, boss, suivi du run

**Files:**
- Create: `addon/ForeverRoster/Journal.lua` (dans le `.toc` après `JournalData.lua`)
- Test: `addon/tests/wow_sim.lua` (nouvelle section « Journal »)

**Interfaces — Produces** (`ns.Journal = J`) :
- `J.Raids() -> raid[]`, `J.Raid(raidKey) -> raid|nil`, `J.Boss(raidKey, bossKey) -> boss|nil` (tables de `ns.JournalData`).
- `J.Here() -> raidKey|nil` : `GetInstanceInfo()` (numéro d'instance = `mapId`, sinon nom du raid) ; illisible : nil.
- `J.Match(raidKey, encounterId, name) -> bossKey|nil` : identifiant de rencontre, sinon nom ou alias (`ns.RaidDocs.norm`).
- Suivi, gardé dans `ns.charDB().journalRun[raidKey] = { kills = { [bossKey] = heure }, tries = { [bossKey] = n }, resetAt = heure }` :
  `J.Kill(raidKey, bossKey, at)`, `J.Try(raidKey, bossKey)`, `J.Killed(raidKey, bossKey) -> heure|nil`,
  `J.Tries(raidKey, bossKey) -> n` (essais ratés + 1 si tué), `J.Next(raidKey) -> bossKey|nil`,
  `J.Progress(raidKey) -> tués, total, ce_soir` (`ce_soir` : tous les kills datent de moins de 12 h).
- `ENCOUNTER_END` : réussite → `J.Kill`, échec → `J.Try`, seulement si `J.Here()` et `J.Match` répondent.
- Remise à zéro : `J.ResetIfDue(now)` vide un raid dont `resetAt` est passé ; `resetAt` = le prochain mercredi 5 h,
  heure de Paris, calculé comme les versements de `TavernCore.lua`. Si le relevé de la tâche 1 dit que le jeu donne les
  boss tués du verrou (`GetSavedInstanceEncounterInfo`) : à l'entrée dans le raid, cocher ceux qu'il dit tués.
- `J.OnChange(fn)` : appelé après un kill, un essai, une remise à zéro, un chargement de données.
- `J.Data() -> { plans = {}, edits = {}, places = {}, chances = {} }` : tables vides ici, remplies à la tâche 10.

- [ ] **Step 1: Write the failing tests** (simulateur, `GetInstanceInfo` simulé)

```lua
-- J.Here() dans « Onyxia's Lair » (249) → "ony" ; hors instance → nil ; valeur illisible → nil
-- ENCOUNTER_END réussi sur Onyxia (1084) → J.Killed("ony","ony:onyxia"), J.Next("ony") == nil, J.Progress → 1, 1, true
-- deux échecs puis un kill sur Chillhowl (pas d'identifiant, nom du jeu) → J.Tries == 3
-- alias : le jeu dit « Ravus & Darlissa » (alias du catalogue de test) → le boss « Ravus and Darlissa » est coché
-- rencontre inconnue (« Zzz ») → rien de coché, aucune erreur
-- /reload : charDB relu → kills et essais toujours là
-- remise à zéro : now après resetAt → J.Progress("ony") == 0, 1
-- kill de la veille : J.Progress → 1, 1, false
```

- [ ] **Step 2: Run** `lua5.1 addon/tests/wow_sim.lua` — Expected : échec sur la première assertion de la section.
- [ ] **Step 3: Implement** `Journal.lua`.
- [ ] **Step 4: Run** `lua5.1 addon/tests/wow_sim.lua`, `luac5.1 -p addon/ForeverRoster/Journal.lua` — Expected : OK.
- [ ] **Step 5: Commit** — « Addon : Journal, boss des trois raids et suivi du run ».

### Task 5: Addon et site — boss vaincus dans le bilan, butin par boss

**Files:**
- Modify: `addon/ForeverRoster/Recorder.lua`, `addon/ForeverRoster/Journal.lua`
- Modify: `packages/game-data/src/raidlog.ts`, `apps/api/src/db/schema.ts` (tout le schéma du chantier), `apps/api/src/routes/raidlogs.ts` (schéma d'entrée, enregistrement)
- Create: `apps/api/drizzle/0065_journal.sql` (+ snapshot et journal : `npx drizzle-kit generate --name journal` dans
  `apps/api`, numéro et `when` vérifiés)
- Test: `addon/tests/wow_sim.lua`, `packages/game-data/src/raidlog.test.ts`, `apps/api/test/raidlogs.test.ts`

**Interfaces :**
- Bilan (FRB), hors du compte de `END` : `B;<nom du boss donné par le jeu>;<heure unix>;<essais>`.
- Relevé : `log.kills = { { boss, at, tries } }`, rempli à `ENCOUNTER_END` réussi quand un relevé est en cours ; `R.Block`
  écrit les lignes `B` après les lignes `L`.
- game-data : `RaidLogExport.kills?: { boss: string; at: number; tries: number }[]`.
- **Migration 0065, une seule pour tout le chantier** : `raid_logs.kills jsonb not null default '[]'` ; `raids.plans jsonb
  not null default '{"bosses":[],"updatedAt":null}'` ; `plan_templates` (calquée sur la table des modèles de soins) ;
  `tactic_edits (group_id uuid → groups cascade, boss text, block text, lines jsonb, version int, updated_by uuid → users
  set null, updated_by_name text, updated_at timestamptz, PK (group_id, boss, block))` ;
  `journal_places (boss text PK, sheet int, x int, y int, frame jsonb null, updated_by uuid → users set null, updated_at)`.
- `J.Dropped(raidKey, bossKey) -> entrées|nil` : entrées de butin de `R.Current() or R.Last()` dont le boss correspond
  (`J.Match`), dans l'ordre ; **nil** s'il n'y a pas de relevé.
- `J.Chance(bossKey, itemId) -> n, kills` d'après `J.Data().chances` ; **nil sous 10 kills** (donc nil tant que la
  tâche 10 n'apporte pas de données).
- `J.Possible(raidKey, bossKey) -> { { id, bis, worn, n, kills } }` : `bis` par `ns.Bis.IsMine(id)`, `worn` si l'objet est
  équipé, `n` et `kills` par `J.Chance`.

- [ ] **Step 1: Write the failing tests**

```lua
-- kill d'Onyxia pendant un relevé → R.Block contient "B;Onyxia;%d+;1", après les L et hors du compte de END
-- J.Dropped : deux objets notés sur Onyxia, un sur un autre boss → 2 entrées, avec méthode et état (hand, want)
-- pas de relevé → J.Dropped == nil
-- J.Possible : objet de ma BiS → bis ; objet équipé → worn ; pas de chances → n == nil
-- J.Chance avec des données d'essai : 9 kills → nil ; 14 kills, 4 fois → 4, 14
```

```ts
it("lit les boss vaincus d'un bilan", () => { /* "B;Onyxia;1000;2" → kills [{ boss: "Onyxia", at: 1000, tries: 2 }] */ });
it("un bilan sans ligne B se lit comme avant", () => {});
it("garde les boss vaincus d'un bilan envoyé", async () => { /* POST /raid-logs → raid_logs.kills */ });
```

- [ ] **Step 2: Run** les trois suites — Expected : FAIL.
- [ ] **Step 3: Implement** ; mettre à jour le commentaire de format en tête de `raidlog.ts` et `docs/addon-format.md`.
- [ ] **Step 4: Run** les trois suites — Expected : PASS, sections précédentes du simulateur vertes.
- [ ] **Step 5: Commit** — « Bilan : boss vaincus ; Journal : butin tombé et butin possible par boss ».

### Task 6: Addon — `JournalUI.lua` : l'écran, le volet Butin, l'ouverture automatique

**Files:**
- Create: `addon/ForeverRoster/JournalUI.lua` (dans le `.toc` en dernier des fichiers du Journal)
- Modify: `addon/ForeverRoster/UI.lua` (entrée `{ key = "journal", label = N("Journal"), icon = "Interface\\Icons\\INV_Misc_Book_07" }`
  après `strat`, toujours visible ; case « Ouvrir le Journal en entrant dans un raid » dans Options), `Locale_en.lua`
- Test: `addon/tests/wow_sim.lua`

**Interfaces :**
- Consumes : tâches 4 et 5.
- `ns.JournalUI.Open(raidKey, bossKey, tab)` (`tab` : `"tactic"`, `"plan"`, `"loot"`, `"map"`) ; `ns.JournalUI.Select()` choisit
  `J.Here()` et `J.Next()` (boss ciblé ou rencontre en cours : ce boss) ; hors raid : dernier raid consulté
  (`ForeverRosterDB.journalLast`).
- Écran des maquettes 1 à 4 : choix du raid, « N boss tués sur M » (+ « ce soir » si `J.Progress` le dit), liste
  « Carte du raid » puis boss (tué : coche verte ; prochain : « prochain »), page du boss avec « Tactique | Plan | Butin ».
- Volet Butin : « Tombé ce soir · n » (receveur à la couleur de sa classe, puce de méthode, « à remettre à X » en
  pointillés) ou « Pas de relevé pour ce raid » ; « Peut tomber · n » avec « BiS », « déjà porté », et « n / N » + barre
  à partir de 10 kills, sinon « Moins de 10 kills connus du site : la liste seule, sans chiffres. »
- Volets Tactique, Plan et Carte : un texte d'attente (« Pas encore de tactique pour ce boss », « Pas de plan pour ce
  boss », « Pas de carte pour ce raid »), remplacés aux tâches 8, 14 et 18.
- Ouverture automatique : `ForeverRosterDB.journalAutoOpen` (défaut : coupée) ; à l'entrée dans un des trois raids, une ligne
  dans le chat rappelle `/fr journal` ; si elle est vraie, la fenêtre s'ouvre, hors combat ; une fois par entrée.
- Rien n'est créé avant la première ouverture de l'onglet ; aucun redessin pendant une rencontre (reporté à sa fin).
- À 640 × 480 : la liste des boss devient un menu déroulant au-dessus de la page (maquette à faire valider avant).

- [ ] **Step 1: Write the failing tests**

```lua
-- sans données (ni groupe ni FRJ) : ouvrir "ony" → titre « Onyxia », « Peut tomber · n » avec n = #J.Boss("ony","ony:onyxia").loot, aucun n / N, aucune erreur
-- après un kill d'Onyxia avec relevé : la ligne du boss porte la coche, « Tombé ce soir · 2 », « à remettre à Pikou »
-- en anglais (ns.Lang() = en) : "Dropped tonight", "Can drop", "No record for this raid"
-- entrée dans Onyxia's Lair hors combat → fenêtre ouverte sur Journal ; option décochée → rien ; en combat → rien
-- pendant une rencontre : J.OnChange ne redessine pas ; à ENCOUNTER_END, un seul redessin
-- avant la première ouverture : aucune région créée pour la page
```

- [ ] **Step 2: Run** `lua5.1 addon/tests/wow_sim.lua` — Expected : échec (`ns.JournalUI` nil).
- [ ] **Step 3: Implement** avec la boîte à outils `ns.Kit` et le modèle de page de `StratUI.lua` ; infobulles d'objets par `U.itemTips`.
- [ ] **Step 4: Run** `wow_sim.lua`, `locale_check.lua` — Expected : OK.
- [ ] **Step 5: Commit** — « Addon : l'onglet Journal, sa liste de boss et le butin par boss ».

---

## Phase 3 — tactique

### Task 7: Site — retouche de la tactique

**Files:**
- Create: `apps/api/src/routes/tactics.ts`, `apps/api/test/tactics.test.ts`, `apps/web/src/components/BossTactic.tsx`
- Modify: `apps/web/src/components/RaidPrep.tsx` (onglet « Tactique » de la fiche d'un boss des trois raids),
  `apps/web/src/pages/AccountPage.tsx` (journal du compte), les deux `en.json`

**Interfaces — Produces :**
- Consumes : table `tactic_edits` (migration de la tâche 5), `BASE_TACTICS`, `sanitizeTacticBlock`, `journalBosses`.
- `GET /groups/:id/tactics` (membres) → `{ bosses: { key; name; raid; base: Tactic | null; unsure: boolean; ref: string | null;
  edits: Partial<Record<TacticBlock, { lines: string[]; by: string; at: string }>> }[] }` (`base` dans la langue demandée).
- `PUT /groups/:id/tactics/:boss` (officiers) : corps `{ block: TacticBlock, lines: string[] | null }` ; `null` revient à
  la base ; `lines` passé par `sanitizeTacticBlock` ; `version` = secondes Unix ; journal `tactic_edited` ;
  404 « Ce boss n'est pas dans le Journal. »
- Web : `BossTactic` montre chaque bloc (une zone de texte, une ligne par point), « Voir la base », « Revenir à la base »,
  « Enregistrer », la mention « retouchée le … » et, sous le tout, « Sans retouche, chacun lit la base dans la langue de
  son jeu. Une retouche s'affiche telle que tu l'as écrite. »

- [ ] **Step 1: Write the failing tests** (`tactics.test.ts`)

```ts
it("un membre lit la base et les retouches de sa guilde")
it("un officier retouche un bloc ; les autres blocs restent ceux de la base")
it("lines null revient à la base")
it("coupe à 5 points de 160 caractères")
it("réservé aux officiers → 403 ; boss hors du Journal → 404")
it("la retouche d'une guilde n'apparaît pas dans une autre")
it("journal du compte : tactic_edited")
```

- [ ] **Step 2: Run** — Expected : FAIL (route 404).
- [ ] **Step 3: Implement** la route et le composant.
- [ ] **Step 4: Run** `tactics.test.ts`, toute l'API, `npm run typecheck`, `node scripts/i18n-check.mjs` — Expected : PASS.
- [ ] **Step 5: Commit** — « Site : la tactique de chaque boss, retouchée par la guilde ».

### Task 8: Addon — volet Tactique

**Files:** Modify `addon/ForeverRoster/Journal.lua`, `addon/ForeverRoster/JournalUI.lua`, `Locale_en.lua` ; Test `addon/tests/wow_sim.lua`

**Interfaces :**
- Consumes : `J.Data().edits` (tâche 10 ; vide jusque-là), `ns.Strat` (`S.Sheets`, `S.Tasks`, rappel de strat).
- `J.Tactic(raidKey, bossKey) -> { phases, blocks = { [bloc] = { lines, edited } }, ref, unsure, editedAt }|nil` : base dans
  la langue du jeu, bloc retouché à la place du bloc de base.
- `J.MyRole() -> "tank"|"heal"|"melee"|"ranged"|nil` : rôle de mon inscription au raid en cours (liste du raid du site),
  sinon d'après ma spé (`Talents.lua`), sinon nil.
- `J.Guild(raidKey, bossKey) -> { strat = string[], task = string|nil }|nil` : rappel et « Ta tâche » de la fiche de boss
  du raid en cours pour ce boss.
- `J.Summary(raidKey, bossKey) -> string[]` : les phases jointes par « · », puis « <Rôle> : <premier point> » pour chaque
  rôle qui en a un ; 5 lignes au plus.
- `J.Announce(raidKey, bossKey)` : chef et assistants ; chat de raid par morceaux de 250 (`RA.Chunks`) ; raid d'essai :
  `ns.print` avec « [essai] ».
- Écran : maquette 3 ; « à confirmer » si `unsure` ; bloc de mon rôle ouvert, les autres repliés ; « ton rôle ».

- [ ] **Step 1: Write the failing tests**

```lua
-- Onyxia en français : 4 blocs de rôle + sorts ; mon rôle (inscrit « DPS mêlée ») ouvert, les autres repliés
-- client en anglais : la base en anglais ; un bloc retouché (J.Data de test) s'affiche tel quel, « edited by your guild »
-- boss sans tactique de base et sans retouche → « Pas encore de tactique pour ce boss »
-- J.Summary : 5 lignes, la 2e commence par « Tanks : »
-- J.Announce en raid d'essai → 5 lignes « [essai] », rien au chat ; simple membre → bouton absent
-- consignes de la guilde : rappel de strat et « Ta tâche » de la fiche du raid en cours en tête du volet
```

- [ ] **Step 2: Run** — Expected : échec. **Step 3: Implement.** **Step 4: Run** `wow_sim.lua`, `locale_check.lua` — OK.
- [ ] **Step 5: Commit** — « Addon : la tactique du boss par rôle, et son résumé annoncé au raid ».

---

## Phase 4 — le bloc du Journal

### Task 9: game-data et API — le bloc `FRJ`

**Files:**
- Create: `packages/game-data/src/journal-export.ts`, `packages/game-data/src/journal-export.test.ts`, `apps/api/src/lib/journal.ts`, `apps/api/test/journal-export.test.ts`,
  `addon/tests/sample.frj` (écrit par le test, signé avec la clé de test `test-signer.ts`, comme `sample.frg`)
- Modify: `apps/api/src/routes/addon.ts` (les deux exports), `apps/api/src/routes/sync.ts` (`/frg`), `addon/tests/format_test.lua`,
  `.github/workflows/ci.yml` (`git diff --exit-code addon/tests/sample.frj`),
  `apps/companion/core/src/frg.rs` (test seulement), `docs/addon-format.md` (section « Bloc du Journal (FRJ) »)

**Interfaces — Produces :**
- `MAX_JOURNAL_BYTES = 59_000`.
- `interface JournalPlace { boss: string; sheet: number; x: number; y: number; frame: { x: number; y: number; w: number; h: number } | null }`.
- `interface JournalExport { plans: { raidId: string; at: number; bosses: { boss: string; version: number; positions:
  { marker: number; role: "t" | "m" | "r" | "h" | "a"; x: number; y: number; name: string; names: string[] }[] }[] }[];
  edits: { boss: string; block: TacticBlock; version: number; lines: string[] }[]; places: JournalPlace[];
  chances: { boss: string; kills: number; items: Record<number, number> }[] }`.
- `journalAddonExport(group: { id: string; name: string }, generatedAt: number, data: JournalExport, share): string` ; `share`
  est le même objet que pour `groupAddonExport` (`members`, `sign`). **Chaîne vide** si `data` est vide.
- Format, coordonnées entières de 0 à 1000 :

```
FRJ;1;<groupe>;<généré le>;<nom>
P;<raid>;<n>;<clé du boss>;<version>
Q;<raid>;<n>;<marqueur 1-8>;<rôle t|m|r|h|a>;<x>;<y>;<nom>;<prénoms,>
K;<clé du boss>;<feuille>;<x>;<y>;<cadre x>;<cadre y>;<cadre l>;<cadre h>      (cadre vide : quatre champs vides)
C;<clé du boss>;<kills>;<objet>:<n>,<objet>:<n>
E;<clé du boss>;<bloc>;<version>;<point>|<point>
M;<prénoms>
Z;<clé>;<signature>
END;<nombre de lignes P, Q, K, C et E>
```

- Débordement, dans cet ordre de priorité : plans du raid le plus proche de `generatedAt` (un plan entier ou rien), puis
  `K`, puis `C`, puis `E` (boss des raids proches d'abord), puis les plans des autres raids.
- API : `journalExportData(db, groupId, raidRows, now): Promise<JournalExport>` : ici les retouches (`tactic_edits`) des
  boss des raids à venir ; plans : tâche 12 ; chances : tâche 15 ; places : tâche 17.
- Dans tout texte servi (`/groups/:id/addon-export`, `/addon/export`, `/sync/frg`) : **tous les blocs `FRJ` d'abord, puis
  tous les blocs `FRG`**. Un groupe au bloc `FRG` non signé (soft reserve cachée) n'a pas de bloc `FRJ` signé non plus.

- [ ] **Step 1: Write the failing tests**

```ts
it("écrit P, Q, K, C, E et compte END ; écrit addon/tests/sample.frj (1 plan de 5 positions, 2 retouches, 1 place, 1 chance)")
it("rien à dire → chaîne vide")
it("débordement : 13 plans à 40 joueurs + 110 retouches → sous 59 000 octets, plans du raid le plus proche complets, signature valide")
it("le bloc FRG d'un groupe est identique octet pour octet avec ou sans Journal")   // API
it("/sync/frg et /addon/export : les FRJ précèdent tous les FRG")                    // API, deux guildes
it("un point ou un nom de position avec ; ou | est nettoyé")
```

```lua
-- format_test.lua, « parseur actuel » : F.ParseFRG(FRJ .. "\n" .. sample.frg) rend les mêmes groupes que F.ParseFRG(sample.frg)
```

```rust
// frg.rs : changes(old, new) ignore un bloc FRJ placé avant les FRG ; le texte n'est pas modifié
```

- [ ] **Step 2: Run** les suites — Expected : FAIL (sauf `format_test.lua`, qui doit déjà passer : c'est la preuve que
  les addons actuels ignorent le bloc ; s'il échoue, s'arrêter et revoir le transport avec Flo).
- [ ] **Step 3: Implement.** Si `cargo test -p rc-core` montre que l'appli transforme le texte : s'arrêter et le dire à
  Flo (une version de Roster Companion devient nécessaire ; numéro suivant libre, Windows et Linux ensemble).
- [ ] **Step 4: Run** game-data, API, `format_test.lua`, `cargo test -p rc-core` — Expected : PASS.
- [ ] **Step 5: Commit** — « Synchro : le bloc du Journal (FRJ), à part du bloc de la guilde ».

### Task 10: Addon — lire et garder le bloc du Journal

**Files:** Modify `addon/ForeverRoster/Format.lua`, `addon/ForeverRoster/Journal.lua`, `addon/ForeverRoster/UI.lua` (collage,
près de `ns.Group.Load(text)`), `addon/ForeverRoster/Companion.lua` (près de `ns.Group.LoadNewer`) ; Test `format_test.lua`, `wow_sim.lua`

**Interfaces :**
- `F.ParseFRJ(text) -> blocs, erreur` : chaque bloc `{ id, at, name, plans = { [raid] = { [n] = { boss, version, positions } } },
  edits = { [boss] = { [bloc] = { version, lines } } }, places = { [boss] = { sheet, x, y, frame } }, chances = { [boss] =
  { kills, items } }, members, sig, text }` ; compte de `END` faux → bloc refusé ; version ≠ 1 → bloc ignoré.
- `J.Load(text, how) -> n` : garde dans `ForeverRosterDB.journal[groupe]` un bloc strictement plus récent (`at`) que le
  sien ; un bloc sans lignes efface le sien ; appelle les écouteurs de `J.OnChange`.
- `J.Data() -> { plans, edits, places, chances }` : fusion de mes groupes (retouches : la version la plus récente ;
  places et chances : le bloc le plus récent).

- [ ] **Step 1: Write the failing tests**

```lua
-- ParseFRJ de addon/tests/sample.frj : 1 plan de 5 positions, 2 retouches, 1 place, 1 chance
-- END faux → refusé ; « FRJ;2;… » → ignoré sans erreur
-- collage d'un texte FRJ + FRG : le groupe ET le Journal sont chargés ; texte FRG seul : Journal inchangé
-- bloc plus ancien que le mien : ignoré ; plus récent : pris
-- après chargement de sample.frj : J.Chance rend les chiffres du bloc
```

- [ ] **Step 2: Run** — Expected : échec. **Step 3: Implement.**
- [ ] **Step 4: Run** `format_test.lua`, `wow_sim.lua` — OK. **Step 5: Commit** — « Addon : le bloc du Journal lu au collage et par Roster Companion ».

### Task 11: Addon — le bloc du Journal partagé entre joueurs

**Files:** Modify `addon/ForeverRoster/Share.lua`, `addon/ForeverRoster/Guild.lua` ou le fichier qui appelle `ns.Share.Setup`
(le trouver par `grep -n "Share.Setup" addon/ForeverRoster/*.lua`), `addon/ForeverRoster/Journal.lua` ; Test `wow_sim.lua`

**Interfaces :**
- `Share.lua` devient une fabrique : `ns.Share` (sorte `FRG`, comportement inchangé) et `ns.ShareJ` (sorte `FRJ`,
  `PERSONAL.FRJ = {}`), chacune avec son état et son `Setup`. Les messages `SHV` et `SHW` portent déjà la sorte ; un
  morceau `SHD` ou `SHZ` n'est assemblé que par l'instance qui l'a demandé.
- `ns.ShareJ.Setup{ kind = "FRJ", blocks = <blocs signés de ForeverRosterDB.journal>, apply = J.Load, mine = <le même que FRG>, … }` ;
  même option « Partager les données du site avec la guilde et le raid ».

- [ ] **Step 1: Write the failing tests** (section « plusieurs joueurs » du simulateur)

```lua
-- Gorrak détient un FRJ signé, Vex non : annonce sur RAID → Vex le demande, le reçoit, signature vérifiée, J.Data() rempli
-- bloc falsifié (un octet changé) → refusé
-- Vex n'est dans aucun M du bloc → refusé
-- un joueur en ancienne version (fixtures/Share-1.7.3.lua) entend les messages FRJ : il n'applique rien, et échange toujours le FRG avec les autres
-- les tests existants du partage FRG passent sans changement
```

- [ ] **Step 2: Run** — Expected : échec (`ns.ShareJ` nil). **Step 3: Implement.** **Step 4: Run** `wow_sim.lua` — OK, sections du partage comprises.
- [ ] **Step 5: Commit** — « Addon : le bloc du Journal partagé à la guilde et au raid ».

---

## Phase 5 — plan de salle

### Task 12: Site — les plans de salle

**Files:**
- Create: `packages/game-data/src/plans.ts`, `packages/game-data/src/plans.test.ts`, `apps/api/src/routes/plans.ts`,
  `apps/api/test/plans.test.ts`, `apps/web/src/components/BossPlan.tsx`, `e2e/journal.spec.ts`
- Modify: `apps/api/src/lib/journal.ts` (plans dans `journalExportData`, rôle converti par `PLAN_ROLE_LETTER`), `apps/web/src/components/RaidPrep.tsx` (onglet « Plan »), les deux `en.json`

**Interfaces — Produces :**
- `PLAN_LIMITS = { positions: 8, name: 24, characters: 10, templates: 20 } as const` ;
  `PLAN_ROLES = ["tank", "melee", "ranged", "heal", "all"] as const`, `type PlanRole` ;
  `PLAN_ROLE_LETTER = { tank: "t", melee: "m", ranged: "r", heal: "h", all: "a" }`.
- `interface PlanPosition { marker: number; name: string; role: PlanRole; x: number; y: number; characterIds: string[] }`
  (un marqueur de 1 à 8, une seule fois par plan ; `x`, `y` de 0 à 1000 dans le cadre de la salle).
- `interface BossPlan { boss: string; positions: PlanPosition[]; version: number }` (`boss` : clé du Journal) ;
  `interface RaidPlans { bosses: BossPlan[]; updatedAt: string | null }` ; `EMPTY_PLANS`.
- `sanitizePlans(p: RaidPlans): RaidPlans` ; `stampPlanVersions(prev, next, now: number): RaidPlans` (version = secondes
  Unix, seulement pour un plan qui a changé) ;
  `fillPlanFromCompo(plan: BossPlan, people: { characterId: string; role: "tank" | "heal" | "dps" | null; dps: "melee" | "ranged" | "caster" | null }[]): BossPlan`
  (chacun dans la première position de son rôle : `caster` va en `ranged` ; sans position de son rôle : la première `all`).
- `GET` / `PUT /groups/:id/raids/:raidId/plans` (lecture : membres ; écriture : ceux qui peuvent préparer le raid, comme
  `/heals`) ; `GET/POST/DELETE /groups/:id/plan-templates` ; un perso d'une autre guilde → 400.
- Web, maquette 5 : plan à gauche (fond : `GET /journal/maps`, tâche 17 ; sans carte : fond uni), marqueurs à glisser,
  liste des positions (nom, rôle, persos de la compo, « + »), « Remplir d'après la compo », modèles et « Copier vers… »,
  brouillon gardé comme les soins. L'onglet n'existe que pour un boss des trois raids.

- [ ] **Step 1: Write the failing tests**

```ts
// plans.test.ts
it("sanitizePlans : 8 positions au plus, un marqueur une seule fois, nom coupé à 24, 10 persos, x et y bornés à 0..1000")
it("stampPlanVersions ne touche pas la version d'un plan inchangé")
it("fillPlanFromCompo : un mage va en Distance, un guerrier DPS en Mêlée, sans position de son rôle → Tous")
// apps/api/test/plans.test.ts
it("un officier enregistre un plan, un membre le lit, un membre ne l'écrit pas (403)")
it("le plan part dans le bloc du Journal avec les prénoms des persos")   // journalExportData + journalAddonExport
it("modèle : enregistrer, lister, appliquer, supprimer")
it("perso hors de la guilde → 400 ; boss hors du Journal → 400")
```

```ts
// e2e/journal.spec.ts
test("fiche d'Onyxia : une position créée, un joueur ajouté, plan relu après rechargement", async ({ page }) => {});
```

- [ ] **Step 2: Run** — Expected : FAIL. **Step 3: Implement.** **Step 4: Run** les trois suites, typecheck, i18n — PASS.
- [ ] **Step 5: Commit** — « Site : le plan de salle d'un boss, préparé dans la fiche du raid ».

### Task 13: Addon — `Plans.lua`, le plan partagé en raid

**Files:** Create `addon/ForeverRoster/Plans.lua` (dans le `.toc` après `Journal.lua`) ; Test `addon/tests/wow_sim.lua`

**Interfaces** (`ns.Plans = P`, troisième type de `RaidDocs`) :
- `RD.New{ label = "plans", codes = { edit, pick, ask }, store = "planEdits", … }` ; trois codes de message libres,
  vérifiés par `grep -n "RA.On(" addon/ForeverRoster/*.lua` (choix proposé : `PR`, `PB`, `PQ`).
- `site` : plans du raid en cours lus dans `J.Data().plans[raidId]` ; `keyOf` : clé du boss ; `bossOf` : boss du Journal.
- Texte d'une retouche : les lignes `P` et `Q` du bloc, sans le champ `<raid>`.
- `P.For(bossKey) -> n|nil`, `P.Doc(n)`, `P.Mine(n) -> position|nil` (mon prénom, `ns.Group.First`),
  `P.Move(n, name, marker) -> boolean` (retire le joueur de sa position, l'ajoute à l'autre ; 10 au plus),
  `P.Remove(n, name)`, `P.Pending() -> nombre de changements`, `P.Send()`, `P.Discard()`,
  `P.AnnounceText(n) -> string[]` (« {marqueur} Nom : prénoms », une ligne par position, icônes `{rt1}`…`{rt8}`),
  `P.Announce(n)`, `P.WhisperTexts(n)`, `P.Whisper(n)` (joueurs sans l'addon : « Ta place : {rt2} Mêlée gauche »).
- En jeu on ne change que les joueurs d'une position ; place, nom et rôle viennent du site.

- [ ] **Step 1: Write the failing tests**

```lua
-- plan du site pour Onyxia : P.Mine pour Tournicoti → position « Mêlée gauche », marqueur 2
-- prénom + nom (« Tournicoti Tournicoton » dans le raid) → même position
-- chef : P.Move(n, "Vex", 3) puis P.Send() → les autres joueurs voient Vex en position 3 ; simple membre : P.Send() refusé
-- la version la plus récente l'emporte : retouche à 21:00, bloc du site généré à 20:00 → la retouche reste ; site à 22:00 → le site
-- joueur arrivé en cours de soirée : il demande, reçoit la retouche
-- /reload : la retouche reçue est toujours là
-- P.AnnounceText : 5 lignes, « {rt1} Tank : Gorrak » ; raid d'essai : rien au chat
-- retouche envoyée pendant un combat de boss : mise en file, partie après
```

- [ ] **Step 2: Run** — Expected : échec. **Step 3: Implement.** **Step 4: Run** `wow_sim.lua` — OK (soins et strat compris).
- [ ] **Step 5: Commit** — « Addon : le plan de salle partagé au raid, retouché par le chef et ses assistants ».

### Task 14: Addon — volet Plan

**Files:** Modify `addon/ForeverRoster/JournalUI.lua`, `Locale_en.lua` ; Test `addon/tests/wow_sim.lua`

**Interfaces :**
- Consumes : tâche 13 ; `ns.JournalMap.Draw` (tâche 18 ; d'ici là fond uni, boss au centre).
- Écran de la maquette 2 : bandeau « Ta place : <nom>. », plan carré avec les marqueurs (textures
  `Interface\TargetingFrame\UI-RaidTargetingIcon_1` à `_8`) et le boss ; ma position entourée d'or ; liste des positions
  (rôle, repère, joueurs à la couleur de leur classe) ; pour le chef et les assistants : « Déplacer un joueur » (clic sur
  un joueur puis sur une position), « Annoncer », « n changements », « Annuler », « Envoyer au raid », aux mêmes
  emplacements quel que soit l'état.
- Marqueurs au sol : **seulement si le test de la tâche 1 a réussi**. Un bouton sécurisé par marqueur
  (`SecureActionButtonTemplate`, macro `/wm <n>`), créé hors combat, pour le chef et les assistants. Test raté ou pas
  fait : rien n'est créé, et la ligne correspondante sort de la Nouveauté.

- [ ] **Step 1: Write the failing tests**

```lua
-- joueur : bandeau « Ta place : Mêlée gauche. », pas de bouton d'envoi
-- chef : déplacer Vex vers la position 3 → « 1 changement », Envoyer → 0 ; Annuler remet le plan reçu
-- boss sans plan → « Pas de plan pour ce boss » ; joueur absent de tout plan → pas de bandeau
-- anglais : "Your spot: Left melee."
-- en combat : aucun bouton sécurisé créé ni modifié (garde anti-taint du simulateur verte)
```

- [ ] **Step 2: Run** — échec. **Step 3: Implement.** **Step 4: Run** `wow_sim.lua`, `locale_check.lua` — OK.
- [ ] **Step 5: Commit** — « Addon : le plan de salle dans le Journal ».

---

## Phase 6 — chances

### Task 15: Site et addon — chances vues par les guildes

**Files:** Modify `apps/api/src/lib/journal.ts`, `apps/api/test/journal-export.test.ts`, `addon/ForeverRoster/JournalUI.lua` (déjà prêt à la tâche 6) ; Test aussi `wow_sim.lua`

**Interfaces :**
- `journalChances(db, now): Promise<{ boss: string; kills: number; items: Record<number, number> }[]>` : sur tous les
  bilans (`raid_logs`) qui ont des `kills`, toutes guildes confondues. Un kill compte pour le boss trouvé par
  `matchJournalBoss(instance du bilan, nom)`. Un objet compte une fois par kill où il est tombé (butin du même bilan au
  même boss), seulement s'il est dans la table de butin du boss. Résultat gardé une heure en mémoire.
- `journalExportData` remplit `chances` pour les boss qui ont au moins un kill.

- [ ] **Step 1: Write the failing tests**

```ts
it("14 bilans avec Onyxia vaincue, l'objet 17068 tombé dans 4 → { boss: 'ony:onyxia', kills: 14, items: { 17068: 4 } }")
it("deux exemplaires du même objet sur un kill comptent une fois")
it("un bilan sans ligne B (d'avant le patch) ne compte pas")
it("un objet hors de la table du boss n'entre pas")
it("les bilans de deux guildes s'additionnent, aucune guilde n'apparaît dans le bloc")
```

```lua
-- bloc avec C;ony:onyxia;14;17068:4 → la ligne de Deathbringer affiche « 4 / 14 » ; avec 9 kills → pas de chiffre
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** API et `wow_sim.lua` — PASS.
- [ ] **Step 5: Commit** — « Journal : les chances de butin vues par les guildes du site ».

---

## Phase 7 — cartes

### Task 16: Tuiles des cartes — relevé et assemblage (à faire en premier dans cette phase)

**Files:** Create `scripts/journal-tiles.mjs`, `packages/game-data/src/journal-maps.ts`, `packages/game-data/src/journal-maps.test.ts` ; Modify `packages/game-data/src/journal.ts` (`sheets` dans `journalLua`)

**Interfaces — Produces :**
- `interface MapTile { file: number; x: number; y: number; w: number; h: number }` (pixels de la feuille) ;
  `interface MapSheet { name: string; w: number; h: number; tiles: MapTile[] }` ;
  `JOURNAL_SHEETS: Record<string, MapSheet[]>` (clé du raid).
- `scripts/journal-tiles.mjs <clé du raid>` : lit la liste des fichiers (`wowdev/wow-listfile`, `parts/world-minimaps.csv`,
  clonable par git) et les fichiers du jeu sur wago.tools ; écrit un JSON `{ sheets: MapSheet[] }` et une image
  d'aperçu `apercu-<raid>-<feuille>.png`. wago.tools est bloqué depuis la session de Claude : soit Flo l'autorise dans
  les réglages réseau, soit il lance le script sur le serveur (bash) et renvoie les deux fichiers.

- [ ] **Step 1** : Onyxia (52 tuiles `World/Minimaps/WMO/Dungeon/KL_OnyxiasLair/…`, à partir du fichier 213030). Hypothèse
  à vérifier : le nom d'une tuile est `<groupe>_<colonne>_<ligne>`, et la place de chaque groupe vient des boîtes
  englobantes du fichier WMO racine.
- [ ] **Step 2** : comparer l'aperçu à la capture de Flo du 19/12 (salle ronde, couloir au sud) et à sa capture de
  minicarte. **Décision** : aperçu fidèle → continuer avec le script pour les deux autres raids (noms d'instance de la
  tâche 1). Pas fidèle après une journée de travail → s'arrêter, le dire à Flo, et passer à l'assemblage à la main : la
  page de la tâche 17 gagne une grille où l'admin pose les tuiles, et `JOURNAL_SHEETS` est rempli depuis son export.
- [ ] **Step 3** : écrire `journal-maps.ts`, le test (« chaque tuile tient dans sa feuille », « aucun numéro de fichier
  en double dans une feuille », « un raid sans tuiles a une liste vide »), régénérer `JournalData.lua`.
- [ ] **Step 4: Run** `npx vitest run src/journal-maps.test.ts src/journal.test.ts` — PASS.
- [ ] **Step 5: Commit** — « Journal : les feuilles de carte des raids, assemblées depuis les tuiles du jeu ».

### Task 17: Site — page d'administration « Cartes des raids »

**Files:** Create `apps/api/src/routes/journal.ts`, `apps/api/test/journal-maps.test.ts`, `apps/web/src/components/JournalMapsAdmin.tsx`, `scripts/fetch-journal-tiles.sh` ; Modify `apps/web/src/components/AdminSections.tsx`, `apps/api/src/lib/journal.ts` (places dans `journalExportData`), `docs/operations.md`

**Interfaces :**
- **Maquette d'abord** (page pas dessinée) : la faire valider par Flo avant le code web.
- `scripts/fetch-journal-tiles.sh` (serveur, calqué sur `fetch-item-icons.sh`) : télécharge les tuiles de `JOURNAL_SHEETS`
  depuis wago.tools et les convertit en PNG (`apps/api/src/gamedata/blp.ts`) dans le dossier des images du serveur ;
  jamais dans Git.
- `GET /journal/maps` (connecté) → `{ raids: { key; name; sheets: MapSheet[]; bosses: { key; name; place: JournalPlace | null }[] }[] }` ;
  `GET /journal/tiles/:file.png` (connecté, cache long) ; `PUT /admin/journal/places/:boss` (admins du site, comme
  `/admin/gamedata`) : corps `{ sheet, x, y, frame: { x, y, w, h } | null } | null` (`null` retire la place) ; journal du compte.
- Web : choisir un raid et une feuille, cliquer pour poser un boss, tracer le cadre de sa salle, liste des boss « posé /
  à poser ».

- [ ] **Step 1: Write the failing tests**

```ts
it("un admin pose Onyxia et son cadre ; GET /journal/maps les rend")
it("un officier de guilde n'est pas admin du site → 403")
it("coordonnées hors de 0..1000 ou cadre de largeur nulle → 400")
it("la place part dans le bloc du Journal de chaque guilde (ligne K)")
it("null retire la place")
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** API, typecheck, i18n — PASS.
- [ ] **Step 5: Commit** — « Site : les boss posés sur les cartes des raids (administration) ».

### Task 18: Addon — carte du raid et fond du plan

**Files:** Create `addon/ForeverRoster/JournalMap.lua` (dans le `.toc` avant `JournalUI.lua`) ; Modify `addon/ForeverRoster/JournalUI.lua` ; Test `addon/tests/wow_sim.lua`

**Interfaces** (`ns.JournalMap = JM`) :
- `JM.Draw(frame, raidKey, sheet, crop) -> boolean` : pose les tuiles de la feuille par `SetTexture(numéro de fichier)`,
  mises à l'échelle du cadre ; `crop = { x, y, w, h }` en millièmes de la feuille (cadre d'une salle) ou nil (toute la
  feuille) ; **faux** s'il n'y a pas de feuille ou si une tuile ne se charge pas (le fond uni reste).
- `JM.Point(frame, crop, x, y) -> px, py` : millièmes → pixels du cadre.
- Carte du raid (maquette 4) : feuilles en onglets s'il y en a plusieurs, boss numérotés (vert : tué ; bleu : prochain),
  molette pour zoomer (1× à 4×), glisser pour déplacer, clic sur un boss → sa page ; légende.
- Volet Plan : fond = feuille et cadre de la place du boss (`J.Data().places`) ; les positions du plan sont en millièmes
  du cadre.

- [ ] **Step 1: Write the failing tests**

```lua
-- feuille d'essai de 2 tuiles : JM.Draw pose 2 textures aux bons numéros, tailles et places pour un cadre de 250 px
-- crop sur le quart haut gauche : la première tuile occupe tout le cadre
-- tuile qui ne se charge pas (SetTexture rend false dans le simulateur) → JM.Draw rend false, textures cachées
-- raid sans feuille → « Pas de carte pour ce raid » ; boss sans place → carte sans ce boss, plan sur fond uni
-- clic sur le boss 1 de la carte → page d'Onyxia
```

- [ ] **Step 2: Run** — échec. **Step 3: Implement.** **Step 4: Run** `wow_sim.lua` — OK.
- [ ] **Step 5: Commit** — « Addon : la carte du raid et le fond des plans, sur les tuiles de la minicarte ».

---

## Phase 8 — finitions et livraison

### Task 19: Version, Nouveauté, documentation

**Files:** Modify `addon/ForeverRoster/ForeverRoster.toc` (`## Version: 1.12.0`, notes FR/EN avec « journal de raid »),
`addon/ForeverRoster/CHANGELOG.md`, `apps/web/src/news.ts` (n°100, à côté de la n°99, `kind: "addon"`, `version: "1.12"`),
`apps/web/src/i18n/en.json`, `docs/addon-format.md` (FRJ, ligne `B`, messages du plan), `README` de l'addon s'il liste les onglets

- [ ] **Step 1** : Nouveauté « Le Journal de raid : tactique, plan de salle et butin de chaque boss », cinq points
  (tactique par rôle, plan de salle, butin tombé et chances, carte, retouche sur le site) ; pas de ligne sur les
  marqueurs au sol si la tâche 14 ne les a pas faits.
- [ ] **Step 2** : `node scripts/i18n-check.mjs`, `lua5.1 addon/tests/locale_check.lua`, `npm run typecheck` — PASS.
- [ ] **Step 3: Commit** — « Addon 1.12.0 : le Journal de raid ; Nouveauté n°100 ».

### Task 20: Vérification complète et livraison

- [ ] **Step 1** : la commande « tout » des contraintes — Expected : tout vert.
- [ ] **Step 2** : relecture finale de toute la branche par un agent frais ; chaque correction avec son test ; revérifier.
- [ ] **Step 3** : essai dans le raid d'essai (`/fr test`) décrit à Flo : Journal, trois volets, plan déplacé et envoyé.
- [ ] **Step 4** : pousser `git -c push.negotiate=true push -u origin claude/journal-de-raid` (jamais `main`) ; lancer la
  CI de Companion à la main si `apps/companion` a changé.
- [ ] **Step 5** : registre `claude/patchs-en-attente.md` (relu juste avant), entrée du parcours des patchs, note
  `claude/journal-de-raid.md`.
- [ ] **Step 6** : commandes pour Flo, chacune avec sa machine : PC (PowerShell, `C:\Dev\forever-roster`) : `git fetch`,
  `git merge origin/claude/journal-de-raid`, `git push` ; serveur (bash, `~/forever-roster`) : `bash scripts/deploy.sh`,
  puis `bash scripts/fetch-journal-tiles.sh` ; site : poser les boss dans Administration › Cartes des raids ; PC : tag
  `forever-v1.12.0`.
