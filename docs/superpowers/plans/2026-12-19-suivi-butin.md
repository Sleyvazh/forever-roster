# Suivi du butin jusqu'au vrai receveur — plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** chaque objet suivi compte pour celui qui l'a vraiment reçu. Pour ça :
- le maître du butin (ML) partage ses attributions ;
- un objet qu'il garde sans gagnant est « en attente » ;
- tout échange est repéré par chaque addon ;
- sur le site, un officier peut changer le receveur.

**Architecture :**
- Les addons du raid partagent trois messages (attribution, « Pour moi », échange). Chaque relevé (`Recorder.lua`) tient
  les mêmes états d'objet, et un nouveau fichier `TradeWatch.lua` repère la fin des échanges.
- La ligne de butin du bilan (FRB) gagne trois champs facultatifs.
- Le site lit ces états, ne compte pas les objets en attente, et applique les changements de receveur des officiers. Ces
  changements sont gardés dans une table à part (`loot_receivers`), comme les exclusions.

**Tech Stack:** Lua 5.1 (simulateur `addon/tests/wow_sim.lua`), Fastify + Drizzle (Postgres), React, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-suivi-butin-design.md` (aussi `claude/suivi-butin-design.md` dans le projet).
Maquette validée : `maquette-suivi-butin.png`, source `/tmp/claude-0/s/405414735112/scratchpad/maq10/suivi.html`.

## Global Constraints

- **Numéros** (à inscrire au registre `claude/patchs-en-attente.md` avant de coder) : **migration 0064**, **Nouveauté
  n°99**, **addon 1.11.0** (choix de Claude : nouvelle fonction ; le correctif Taverne prendra le suivant libre).
- **Branche** `claude/suivi-butin`, partie de `origin/main` 6908736. Le commit du design (35d68af) est déjà dessus.
- **Textes** : tout texte affiché est en français correct, avec sa traduction anglaise.
  - Addon : `Locale_en.lua`, vérifié par `addon/tests/locale_check.lua`.
  - Site et API : `apps/web/src/i18n/en.json` et `apps/api/src/i18n/en.json`, ajoutés avec
    `python3 /tmp/claude-0/s/405414735112/scratchpad/tools/i18n_add.py <en.json> <paires.json>` et vérifiés par
    `node scripts/i18n-check.mjs`.
  - « bilan » se dit « summary » en anglais, « maître du butin » se dit « master looter ».
- **Les données du bilan restent en français** : détail « pour lui », états `wait` / `hand`.
- **Noms dans les tests** : inventés (Thalion, Greta, Pikou, Vex, Ysalis, Orvane, Gorrak, Vesper, Tournicoti), jamais de
  vrais joueurs.
- **Commits** :
  - `git -c core.hooksPath=/dev/null -c user.name=Sleyvazh -c user.email=122741471+Sleyvazh@users.noreply.github.com commit` ;
  - lignes de fin `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et
    `Claude-Session: https://claude.ai/code/session_01A13akkkxskdMvHN7dJHyAH`.
- **Commandes de test** :
  - API : `service postgresql start`, puis dans `apps/api` :
    `DATABASE_URL_TEST=postgres://forever:forever@localhost:5432/forever_test npx vitest run <fichier>` ;
  - game-data : `cd packages/game-data && npx vitest run <fichier>` ;
  - addon : `lua5.1 addon/tests/wow_sim.lua` (et `locale_check.lua`) ;
  - tout : `bash /tmp/claude-0/s/405414735112/scratchpad/full.sh`.
- **Compatibilité** :
  - une ligne `L` sans les nouveaux champs se lit exactement comme avant ;
  - l'addon n'écrit les champs 9 à 11 que si l'un d'eux est rempli ;
  - le compte de `END` ne change pas.
  - Ordre de mise en ligne : le site d'abord, puis le tag de l'addon.
- **Fenêtre d'échange** : `LOOT_TRADE_WINDOW = 7200` s (2 h).
- **Durées de l'addon** :
  - une attribution ordinaire attend son objet 10 min ;
  - une attribution « à remettre » attend jusqu'à la fin de la fenêtre d'échange ;
  - le même échange signalé deux fois dans les 60 s ne compte qu'une fois ;
  - deux relevés d'un même objet peuvent différer de 2 s au plus.
- **Valeurs illisibles du jeu** (`ns.secret`) : se taire et garder le comportement d'aujourd'hui. Aucune erreur Lua.
- **Raid d'essai** (`Test.lua`) : rien ne part au site ni au chat du raid ; il continue de passer ses tests.

## Review Focus

1. **Deux exemplaires du même objet chez le ML.** L'un « à remettre à Pikou », l'autre en attente. Chaque remise ne
   déplace qu'un seul objet : celui de Pikou s'il est le receveur, sinon le plus ancien en attente.
   → Tâche 4, test « deux exemplaires ».
2. **Le même échange signalé par les deux joueurs**, et un échange avec deux exemplaires dans deux cases. Le premier
   déplace un objet, le second en déplace deux. → Tâche 5, tests « échange signalé deux fois » et « deux exemplaires
   dans un échange ».
3. **Un changement de receveur fait sur le site, puis le bilan renvoyé par un autre relevé** dont l'heure de l'objet
   diffère d'une seconde. Le changement tient. → Tâche 2, test « survit à un nouvel envoi ».
4. **Un objet de la banque, ou d'un autre raid, échangé pendant le raid** : il n'entre pas dans le bilan et rien n'est
   partagé. → Tâche 6, test « objet pas du raid ».
5. **L'attribution qui arrive après la ligne « reçoit le butin »**, et un /reload entre l'attribution et le butin.
   Le résultat est le même que dans l'ordre normal. → Tâche 4, tests « attribution après l'objet » et « /reload ».

---

### Task 1: game-data — états de la ligne de butin

**Files:**
- Modify: `packages/game-data/src/raidlog.ts` (doc du format, type `RaidLogLoot`, lecture de `L`)
- Modify: `packages/game-data/src/loot.ts`
- Modify: `apps/api/src/db/schema.ts` (type `RaidLogLoot`, mêmes champs)
- Modify: `apps/api/src/routes/raidlogs.ts` (schéma zod `logInput`)
- Test: `packages/game-data/src/raidlog.test.ts`, `packages/game-data/src/loot.test.ts`, `apps/api/test/raidlogs.test.ts`

**Interfaces:**
- Produces :
  - `LOOT_HELD = ["wait", "hand"] as const`, `type LootHeld` ;
  - `LOOT_TRADE_WINDOW = 7200` ;
  - `RaidLogLoot` gagne `state?: LootHeld`, `want?: string` (gagnant prévu, prénom) et `from?: string` (donneur, prénom) ;
  - `lootSkipReason(l, now?: number): string | null` : `"en attente"` (wait), `"à remettre"` (hand), `"gardé"` (l'un
    ou l'autre quand `now >= l.at + LOOT_TRADE_WINDOW`) ; les règles existantes ne changent pas ;
  - `lootHeld(l, now: number): "wait" | "hand" | "kept" | null`.
- Format : `L;<objet>;<reçu par>;<heure>;<boss>;<méthode>;<réponse>;<détail>;<état>;<prévu pour>;<remis par>`.
  - Pour `hand`, méthode, réponse et détail portent l'attribution prévue.

- [ ] **Step 1: Write the failing tests**

```ts
// raidlog.test.ts
it("lit les états d'une ligne de butin", () => {
  // bloc scellé construit comme les tests voisins, lignes L :
  // "L;19865;Thalion;1000;Ragnaros;;;;wait;;"
  // "L;17102;Thalion;1001;Ragnaros;council;bis;2 voix;hand;Pikou;"
  // "L;16866;Vex;1002;Garr;roll;;MS 87;;;Thalion"
  expect(loot[0]).toEqual({ itemId: 19865, name: "Thalion", at: 1000, boss: "Ragnaros", state: "wait" });
  expect(loot[1]).toMatchObject({ method: "council", response: "bis", detail: "2 voix", state: "hand", want: "Pikou" });
  expect(loot[2]).toMatchObject({ name: "Vex", method: "roll", detail: "MS 87", from: "Thalion" });
  expect(loot[2].state).toBeUndefined();
});
it("une ligne v2 sans les nouveaux champs se lit comme avant", () => { /* deepEqual sur un bloc existant */ });
it("un état inconnu est ignoré", () => { /* "…;;;;zzz;;" → pas de state */ });

// loot.test.ts
expect(lootSkipReason({ state: "wait", at: 1000 })).toBe("en attente");
expect(lootSkipReason({ state: "hand", at: 1000, method: "council", response: "bis" }, 1000 + 7199)).toBe("à remettre");
expect(lootSkipReason({ state: "hand", at: 1000 }, 1000 + 7200)).toBe("gardé");
expect(lootCategory({ state: "hand", at: 1000, method: "council", response: "bis" })).toBeNull();
expect(lootHeld({ state: "wait", at: 1000 }, 1000 + 7200)).toBe("kept");
expect(lootHeld({ at: 1000 }, 5000)).toBeNull();
```

```ts
// apps/api/test/raidlogs.test.ts
it("garde l'état, le gagnant prévu et le donneur d'un objet", async () => {
  // POST /raid-logs, loot: [{ itemId: 17102, name: "Thalion", at, boss: "Ragnaros",
  //   method: "council", response: "bis", detail: "2 voix", state: "hand", want: "Pikou" }]
  // → raid_logs.loot[0] contient state "hand" et want "Pikou"
});
```

- [ ] **Step 2: Run them, check they fail**

Run `npx vitest run src/raidlog.test.ts src/loot.test.ts` in game-data, then `raidlogs.test.ts` in the API.
Expected: FAIL. The `state`, `want` and `from` fields are missing, and `lootHeld` does not exist.

- [ ] **Step 3: Implement**

- Read fields 9 to 11 in `parseBlock`. Ignore an unknown state.
- Write `want` and `from` with `gameNameOf`.
- Add `state: z.enum(LOOT_HELD).optional()` to `logInput`, plus `want` and `from` (`logName.optional()`).
- Update the format doc comment at the top of `raidlog.ts` ("Lot suivi du butin").

- [ ] **Step 4: Run the tests and check they pass**

Same commands. Expected: PASS. Also run the existing tests of both files: green.

- [ ] **Step 5: Commit** — `git add` the listed files, message « Bilan : états d'un objet (en attente, à remettre, remis par) ».

---

### Task 2: API — changement de receveur et états appliqués partout

**Files:**
- Create: `apps/api/drizzle/0064_suivi_butin.sql` (+ snapshot et journal par `npx drizzle-kit generate --name suivi_butin`
  dans `apps/api`, puis vérifier le numéro 0064)
- Modify: `apps/api/src/db/schema.ts` (table `lootReceivers`)
- Create: `apps/api/src/lib/loot-receivers.ts`
- Modify: `apps/api/src/lib/loot-count.ts`, `apps/api/src/routes/raidlogs.ts` (`raidLogView`, `/attendance`, `/sheet`,
  cases BiS de `saveRaidLog`), `apps/api/src/routes/loot.ts` (nouvelle route, exclusions)
- Test: `apps/api/test/loot-receivers.test.ts` (nouveau), `apps/api/test/loot-count.test.ts`

**Interfaces:**
- Consumes : Task 1 (`state`, `want`, `from`, `lootSkipReason(l, now)`, `lootHeld`).
- Produces :
  - **Table `loot_receivers`** : `raid_id` (uuid, raids, cascade), `item_id` (int), `at` (int), `recipient` (text,
    prénom noté en minuscules quand l'officier a fait le changement), `character_id` (uuid, characters, cascade),
    `created_by` (uuid, users, set null), `created_by_name` (text), `created_at`. PK `(raid_id, item_id, at, recipient)`.
  - **`findDrop(loot, itemId, at, name?): number`** : index de l'objet du bilan. Même objet, `|at - x.at| <= 2`.
    Priorité à l'heure exacte, puis au même prénom (`gameName`, sans la casse). `-1` si aucun.
  - **`raidReceivers(db, raidIds: string[]): Promise<Map<string, Receiver[]>>`**, où
    `Receiver = { itemId; at; recipient; characterId; name; by }` (`name` : nom actuel du perso).
  - **`effectiveLoot(loot: RaidLogLoot[], receivers: Receiver[]): EffectiveLoot[]`**, où
    `EffectiveLoot = RaidLogLoot & { characterId?: string; reassigned?: { by: string; previous: string } }`.
    - Pour chaque changement trouvé par `findDrop`, `name` devient le nom du perso, avec `characterId` forcé.
    - `hand` donné au gagnant prévu (`want`) : `state` et `want` partent ; méthode, réponse et détail restent.
    - `wait` ou `hand` donné à un autre : `state` et `want` partent ; `method: "ml"`, sans réponse ni détail.
    - Sinon, rien d'autre ne change.
  - **`isExcluded(raidId, l: EffectiveLoot, exclusions)`** : une exclusion suit l'objet (`findDrop` sur `itemId` et
    `at`), et le prénom ne sert qu'à départager. Elle remplace `exclusionKey` dans `countsHere`, `raidLogView` et
    `/sheet`.
  - **Route `PUT /groups/:id/raids/:raidId/loot-receiver`**, réservée aux officiers.
    - Corps : `{ itemId, at, name, characterId: uuid | null }` ; `null` annule le changement.
    - Réponses : 404 « Objet introuvable dans le bilan de ce raid. » ; 400 « Ce perso n'est pas dans la guilde. »
    - Effets : upsert ; coche la case BiS « obtenu » du nouveau perso (`gear[*].bisId === itemId`) ; journal
      `loot_receiver_changed` ; `bus.group({ t: "raid", … })`.
  - **`raidLogView`, par objet** : `held: "wait" | "hand" | "kept" | null`, `want`, `from`, `reassigned`, et `skip`
    calculé avec `now`.
  - **`raidLogView`, en plus** : `guildCharacters: { id; name; cls; inRaid: boolean }[]`.

- [ ] **Step 1: Write the failing tests** (`loot-receivers.test.ts`, with the factories of `loot-count.test.ts`)

```ts
it("un objet en attente chez le ML ne compte pour personne")        // wait → compte de Thalion 0
it("Changer le receveur : compté pour le nouveau, plus pour l'ancien") // Thalion → Vex : Vex 1, Thalion 0
it("à remettre donné au gagnant prévu : prend l'attribution")        // hand council bis want Pikou → Pikou : 1, bis 1
it("à remettre donné à un autre : maître du butin, sans catégorie")  // → Vex : 1, bis 0, upgrade 0, ms 0
it("survit à un nouvel envoi du bilan, heure décalée d'une seconde") // saveRaidLog à nouveau, at + 1, name Thalion → Vex reste
it("characterId null annule le changement")
it("réservé aux officiers")                                           // membre → 403
it("objet introuvable → 404 ; perso hors de la guilde → 400")
it("l'exclusion suit l'objet quand il change de main")                // exclusion sur Thalion, bilan renvoyé avec Vex → exclu
it("coche la case BiS du nouveau receveur")
it("bilan : held 'kept' après 2 h, guildCharacters avec inRaid")
it("Présence et fiche du joueur montrent l'objet au nouveau receveur")
```

- [ ] **Step 2: Run them, check they fail** — `npx vitest run test/loot-receivers.test.ts`. Expected : FAIL (route 404, table absente).

- [ ] **Step 3: Implement** the table, `lib/loot-receivers.ts` and the route.

Apply `effectiveLoot` wherever a bilan is read:
- `groupLootCounts`: a forced `characterId` takes priority over `find(name)`.
- `raidLogView`, `/attendance` and `/sheet`: an object `isMine` through its `characterId` when it is forced.
- `saveRaidLog`: no BiS box ticked for an object with a `state`.

- [ ] **Step 4: Run the tests and check they pass**

Run `loot-receivers.test.ts`, `loot-count.test.ts`, `loot.test.ts`, `raidlogs.test.ts` : PASS. Then the whole API : green.

- [ ] **Step 5: Commit** — message « Butin : changer le receveur d'un objet du bilan (officiers) ; objets en attente hors du compte ».

---

### Task 3: Site — états dans le bilan, « Changer le receveur », Nouveauté

**Files:**
- Modify: `apps/web/src/components/RaidLog.tsx` (type `RaidLogView`, puces, bouton, dialogue `ReceiverDialog` dans le même fichier)
- Modify: `apps/web/src/components/PlayerSheet.tsx` (raison « en attente » / « gardé » traduite comme les autres)
- Modify: `apps/web/src/pages/AccountPage.tsx` (`loot_receiver_changed: [N("Receveur d'un objet du bilan changé"), ""]`)
- Modify: `apps/web/src/news.ts` (n°99, à côté de la n°98), `apps/web/src/i18n/en.json`, `apps/api/src/i18n/en.json` (messages d'erreur)
- Create: `e2e/suivi-butin.spec.ts`

**Interfaces:**
- Consumes : Task 2 (champs de `raidLogView`, route `PUT …/loot-receiver`).
- Produces : textes FR → EN (tels quels dans `en.json`) :
  - « en attente · chez {name} » → "pending · with {name}" ;
  - « à remettre à {name} » → "to hand over to {name}" ;
  - « gardé par le maître du butin » → "kept by the master looter" ;
  - « remis par {name} » → "handed over by {name}" ;
  - « changé par {by} · avant : {previous} » → "changed by {by} · was: {previous}" ;
  - « Changer le receveur » → "Change recipient" ;
  - « Annuler le changement » → "Undo change" ;
  - « en attente » / « à remettre » / « gardé » → "pending" / "to hand over" / "kept" ;
  - textes du dialogue repris de la maquette.

- [ ] **Step 1: Write the failing e2e test** (`e2e/suivi-butin.spec.ts`, modelled on the bilan step of `parcours.spec.ts`)

```ts
test("bilan : objet à remettre, puis receveur changé par un officier", async ({ page }) => {
  // bilan collé avec "L;<objet>;Thalion;<t>;Ragnaros;roll;;MS 87;hand;Pikou;" (Thalion et Pikou ont une fiche)
  await expect(bilan).toContainText("à remettre à Pikou");
  await expect(bilan).toContainText("ne compte pas · à remettre");
  await bilan.getByRole("button", { name: "Changer le receveur" }).click();
  await dialog.getByLabel("Pikou").check();
  await dialog.getByRole("button", { name: "Changer" }).click();
  await expect(bilan).toContainText(/changé par .* · avant : Thalion/);
  // Raids › Présence : Pikou a 1 objet reçu
});
```

- [ ] **Step 2: Run it, check it fails** — `npx playwright test e2e/suivi-butin.spec.ts` (même préparation que `full.sh`). Expected : FAIL (texte absent).

- [ ] **Step 3: Implement** the page as shown in maquette 2:
- Chips: gold for « remis par » and « changé par », warning colour for « à remettre » and « en attente ».
- Buttons for officers only: « Changer le receveur » and « Annuler le changement ».
- Dialog: radio list showing the planned winner first, then the raid characters (`inRaid`), then search across
  `guildCharacters`. Each option's sub-text comes from the mockup.
- On success: invalidate the same queries as `toggle`.
- News item n°99: `kind: "addon"`, `version: "1.11"`. Title: « Le butin suivi jusqu'à celui qui le reçoit ». It sums
  up the four points of the design.

- [ ] **Step 4: Run the tests and check they pass**

Run the e2e above, then `npm run typecheck` and `node scripts/i18n-check.mjs`. Expected: PASS, no i18n problem.

- [ ] **Step 5: Commit** — message « Site : états du butin dans le bilan et « Changer le receveur » ; Nouveauté n°99 ».

---

### Task 4: Addon — relevé : objets en attente, attributions gardées, remises

**Files:**
- Modify: `addon/ForeverRoster/Recorder.lua`
- Test: `addon/tests/wow_sim.lua` (nouvelle section « Suivi du butin », et assertion d'export existante ligne ~650 à
  ajuster au nouveau champ `remis par`)

**Interfaces:**
- **Entrée de butin du relevé** : `{ id, who, at, boss, method?, response?, detail?, state?, want?, from? }`.
  - `state` vaut `"wait"` ou `"hand"`.
  - Pour `hand`, `method`, `response` et `detail` portent l'attribution prévue.
- **`R.MasterLooter() -> string|nil`** : prénom du ML, lu par `GetLootMethod` (raid : `GetRaidRosterInfo(raidIdx)`) ;
  nil si la méthode n'est pas « master » ou si une valeur est illisible.
- **`R.Award(itemId, who, method, response, detail, keep, remote)`**
  - Les attributions sont gardées dans `ForeverRosterDB.awards`, clé `id:prénom`, valeur `{ method, response, detail,
    keep, at }`. `R.awards` pointe vers cette table.
  - `log.given` n'augmente que si `remote` est faux.
  - Après l'enregistrement, la fonction appelle `R.ApplyAward`.
- **`R.ApplyAward(itemId, who, method, response, detail, keep) -> boolean`**
  - `keep` : le plus ancien objet du numéro en `wait`, sans `want`, dans la fenêtre d'échange, devient `hand` avec
    `want = who`.
  - Sinon : le plus récent objet du numéro noté pour `who`, sans méthode (10 min) ou en `wait` (fenêtre d'échange),
    prend l'attribution, et son `state` part.
  - Si l'attribution a trouvé son objet, elle est retirée de `R.awards`.
- **`R.OnLoot`** (objet reçu par le ML) :
  - avec une attribution pour lui : l'objet prend l'attribution, comme aujourd'hui ;
  - sinon, avec une attribution `keep` en attente pour cet objet : `hand` (son gagnant devient `want`) ;
  - sinon : `wait`.
  - L'ajout à « Objets à remettre » d'un `wait` chez moi vient à la tâche 7 (l'onglet sait alors l'afficher).
- **`R.Handed(itemId, from, to) -> entry|nil`**
  - L'objet déplacé est, parmi les objets de ce numéro notés pour `from` dans `R.Current() or R.Last()` : d'abord le
    `hand` dont `want == to`, sinon le plus ancien `wait`, sinon le plus récent.
  - L'objet passe à `to`, avec `from` rempli.
  - Si c'était un `hand` pour un autre, ou un `wait` : `method = "ml"`, sans réponse ni détail.
  - `state` et `want` partent ; `log.updated = time()`.
  - Remplace `R.Reassign`, qui est retirée avec ses appels.
- **`R.Mine(itemId, who) -> boolean`** : le plus ancien `wait` de ce numéro pour `who` reçoit `method = "ml"` et
  `detail = "pour lui"`, et son `state` part.
- **`R.Block`** : ajoute `;<état>;<prévu pour>;<remis par>` à la ligne `L` seulement si l'un des trois est rempli.

- [ ] **Step 1: Write the failing tests** (simulateur ; `GetLootMethod` simulé : « master », ML = Thalion)

```lua
-- objet ramassé par le ML sans attribution → wait, rien au compte
-- attribution keep pour Pikou puis objet chez le ML → hand, want Pikou, méthode du conseil
-- deux exemplaires : un hand pour Pikou + un wait ; R.Handed(id, "Thalion", "Pikou") déplace le hand ;
--   R.Handed(id, "Thalion", "Vex") déplace le wait (method "ml")
-- attribution après l'objet : CHAT_MSG_LOOT puis R.Award(…, remote) → même entrée que dans l'ordre normal
-- /reload : R.Award, puis ForeverRosterDB rechargé (R.awards relu), puis CHAT_MSG_LOOT → méthode notée
-- conseil depuis les sacs 30 min après le ramassage : R.Award(keep) → l'objet wait devient hand
-- attribution reçue (remote) : log.given inchangé
-- R.Mine → detail "pour lui", compte
-- R.Block : "L;19865;Vex;%d+;Ragnaros;ml;;;;;Thalion" ; ligne sans état identique à avant
-- GetLootMethod illisible (secret) → pas de wait, comme aujourd'hui
```

- [ ] **Step 2: Run them, check they fail** — `lua5.1 addon/tests/wow_sim.lua`. Expected : échec sur la première assertion de la section.

- [ ] **Step 3: Implement** the interfaces above in `Recorder.lua`.

- [ ] **Step 4: Run the tests and check they pass**

Run `lua5.1 addon/tests/wow_sim.lua`, then `luac5.1 -p addon/ForeverRoster/Recorder.lua`. Expected: OK. The earlier
sections stay green, including the export assertion once it is adjusted.

- [ ] **Step 5: Commit** — message « Addon : relevé des objets en attente chez le maître du butin et des remises ».

---

### Task 5: Addon — attributions, « Pour moi » et échanges partagés au raid

**Files:**
- Modify: `addon/ForeverRoster/Raid.lua`
- Test: `addon/tests/wow_sim.lua` (section « Suivi du butin », suite)

**Interfaces:**
- Consumes : Task 4 (`R.Award`, `R.Mine`, `R.Handed`, `R.MasterLooter`).
- **Messages** (file du raid `send`, codes nouveaux) :
  - `LG;<objet>;<gagnant>;<méthode>;<réponse>;<détail>;<0|1 keep>` : attribution ;
  - `LM;<objet>` : « Pour moi » ;
  - `LT;<objet>;<donneur>;<receveur>;<n>` : `n` exemplaires remis dans un échange.
- **Ses propres messages** sont ignorés quand ils reviennent (déjà appliqués).
- **Qui est cru** :
  - **`RA.TrustedLooter(sender) -> boolean`** : `sender == R.MasterLooter()`. Si le ML est inconnu : le chef de raid
    ou un assistant (`GetRaidRosterInfo`, rang ≥ 1).
  - `LG` → `R.Award(…, remote = true)` si `TrustedLooter`. `LM` → `R.Mine(objet, sender)` si `TrustedLooter`.
  - `LT` : `sender` est le donneur ou le receveur. Par `RAID`, les deux sont dans le groupe (`inGroup`). Par `GUILD`,
    c'est accepté.
  - Dans les 60 s, une même clé `objet:donneur:receveur` n'applique pas plus de `n` remises au total
    (`RA.seenTrades`).
- **`RA.ReportTrade(itemId, from, to, n)`** : envoi par `RAID` si en raid, sinon par `GUILD`. Il inscrit aussi les `n`
  remises déjà faites chez moi dans `RA.seenTrades`, pour que le message de l'autre joueur ne les refasse pas.
- **`RA.Give`** : `R.Award(…, keep = corps fermé et gagnant ≠ moi)`, puis `LG`. Corps fermé : la fonction retire aussi
  l'objet en attente sans gagnant de ce numéro (`RA.DropHandover(itemId, nil)`) avant d'ajouter celui du gagnant.
- **`RA.Keep`** : `R.Award(…, keep = true)` et `LG`, en plus de ce qu'il fait aujourd'hui.
- **`RA.AddHandover(item, winner|nil, …)`** : `winner` nil = objet en attente.
- **`RA.DropHandover(itemId, partner|nil) -> boolean`** : retire, de ce numéro, l'entrée dont le gagnant est `partner`,
  sinon la plus ancienne sans gagnant, sinon la plus ancienne.
- **`RA.Mine(entry)`** (bouton « Pour moi ») : `R.Mine(objet, moi)`, `LM`, retrait de l'entrée, ligne de chat
  « %s noté pour toi : il compte dans tes objets reçus. »

- [ ] **Step 1: Write the failing tests**

```lua
-- LG reçu du ML (Thalion) → attribution notée (remote) ; LG reçu de Vex (pas ML) → ignoré
-- ML illisible : LG du chef de raid accepté, d'un simple membre refusé
-- LM du ML → R.Mine appliqué chez moi
-- LT de Greta "LT;19865;Thalion;Greta;1" alors que Greta est le receveur → objet déplacé ; de Vex (tiers) → ignoré
-- échange signalé deux fois (Thalion puis Greta, même clé, 1) → un seul déplacement
-- deux exemplaires dans un échange ("…;2") → deux déplacements, puis un 2e LT identique ignoré
-- RA.Give corps ouvert → LG keep 0 envoyé ; corps fermé → LG keep 1, handover pour le gagnant, l'entrée en attente retirée
-- RA.Mine → LM envoyé, entrée retirée, ligne de chat
```

- [ ] **Step 2: Run them, check they fail** — `lua5.1 addon/tests/wow_sim.lua`. Expected : échec dans la nouvelle partie.

- [ ] **Step 3: Implement** the handlers and changes listed above in `Raid.lua`.

- [ ] **Step 4: Run the tests and check they pass** — `lua5.1 addon/tests/wow_sim.lua`. Expected: OK, including the earlier sections (council, rolls, test raid).

- [ ] **Step 5: Commit** — message « Addon : attributions, « Pour moi » et échanges partagés aux addons du raid ».

---

### Task 6: Addon — repérage des échanges (`TradeWatch.lua`)

**Files:**
- Create: `addon/ForeverRoster/TradeWatch.lua` (dans `ForeverRoster.toc`, juste après `Raid.lua`)
- Modify: `addon/ForeverRoster/Raid.lua` (retirer le bloc `TRADE_CLOSED` qui comptait les objets des sacs ; garder la
  pose de l'objet à `TRADE_SHOW`)
- Test: `addon/tests/wow_sim.lua` (simulation des API d'échange ; assertion existante « objet remis » réécrite avec la
  fin d'échange)

**Interfaces:**
- Consumes : `R.Handed`, `R.MinQuality`, `RA.ReportTrade`, `RA.DropHandover`, `RA.trading` (échange lancé par le bouton).
- **Module** : `ns.TradeWatch = TW`.
- **Ce qu'il lit** :
  - `TRADE_SHOW` : partenaire = prénom de `UnitName("NPC")` ;
  - `TRADE_PLAYER_ITEM_CHANGED`, `TRADE_TARGET_ITEM_CHANGED` et `TRADE_ACCEPT_UPDATE` : relevé des cases 1 à 6
    (`GetTradePlayerItemLink`, `GetTradeTargetItemLink`) ;
  - fin réussie : `UI_INFO_MESSAGE` ou `CHAT_MSG_SYSTEM` égal à `ERR_TRADE_COMPLETE`, comme `Tavern.lua`, que l'on ne
    touche pas ;
  - `TRADE_CLOSED` sans fin réussie : tout est oublié.
- **`TW.Done(given: integer[], received: integer[], partner: string)`**. Les objets sont regroupés par numéro ;
  seule la qualité suivie compte. `R.Handed` est appelé une fois par exemplaire. S'il a déplacé `k > 0` objets :
  - **donné** :
    - `RA.ReportTrade(id, moi, partner, k)` et `RA.DropHandover(id, partner)` (une fois par exemplaire) ;
    - ligne de chat « %s remis à %s. » si l'échange vient du bouton ;
    - sinon « %s remis à %s (échange à la main) : noté à son nom au bilan. » ;
  - **reçu** : `RA.ReportTrade(id, partner, moi, k)`, puis la ligne « %s reçu de %s : noté pour toi au bilan. »
- Un objet qui n'est pas dans le relevé (`R.Handed` renvoie nil) : rien n'est envoyé, rien n'est écrit.
- Partenaire ou lien illisible : rien.

- [ ] **Step 1: Write the failing tests**

```lua
-- échange à la main (sans RA.trading) : Thalion donne [Band of Accuria] à Vex → relevé : Vex, from Thalion ; LT envoyé ;
--   chat « remis à Vex (échange à la main) »
-- échange par le bouton « Échanger » : chat « remis à Greta. », entrée retirée des objets à remettre
-- objet reçu : Greta reçoit de Thalion → relevé de Greta mis à jour, LT envoyé, chat « reçu de Thalion »
-- objet pas du raid (pas dans le relevé) : rien envoyé, rien écrit
-- échange annulé (TRADE_CLOSED sans fin réussie) : rien
-- deux exemplaires dans deux cases → deux déplacements, LT avec n = 2
-- partenaire illisible (secret) : rien, pas d'erreur
-- échange 2 h 30 après la fin du raid (R.Last() nil) : rien
```

- [ ] **Step 2: Run them, check they fail** — `lua5.1 addon/tests/wow_sim.lua`. Expected : échec (`ns.TradeWatch` nil).

- [ ] **Step 3: Implement** `TradeWatch.lua`, add it to the `.toc`, remove the old `TRADE_CLOSED` block, and add the
French texts to `Locale_en.lua`:
- "%s handed over to %s (manual trade): recorded under their name in the summary."
- "%s received from %s: recorded for you in the summary."

- [ ] **Step 4: Run the tests and check they pass** — `lua5.1 addon/tests/wow_sim.lua` then `lua5.1 addon/tests/locale_check.lua`. Expected: OK.

- [ ] **Step 5: Commit** — message « Addon : chaque échange d'un objet du raid repéré, à la main ou non ».

---

### Task 7: Addon — « Objets à remettre » avec les objets en attente, version 1.11.0

**Files:**
- Modify: `addon/ForeverRoster/RaidUI.lua` (liste « Objets à remettre »)
- Modify: `addon/ForeverRoster/Recorder.lua` (`R.OnLoot` : un `wait` chez moi appelle
  `ns.Raid.AddHandover({ itemId = id, link = <lien lu dans le message> }, nil)`)
- Modify: `addon/ForeverRoster/Locale_en.lua`, `addon/ForeverRoster/ForeverRoster.toc` (`## Version: 1.11.0`), `addon/ForeverRoster/CHANGELOG.md`
- Test: `addon/tests/wow_sim.lua` (rendu de l'onglet En raid)

**Interfaces:**
- Consumes : `RA.Handover()` (entrées avec `winner` nil), `RA.Mine(entry)`.
- **Ligne d'un objet en attente** : « %s en attente, sans gagnant » + temps restant, avec les boutons « Pour moi » et
  « Retirer ».
- **Phrase d'aide** : « Les objets que tu ramasses sans gagnant attendent ici : ils ne comptent pour personne. Remis par
  échange (bouton ou à la main), ils comptent pour celui qui les reçoit ; jamais échangés, ils sont « gardés » et ne
  comptent pas. « Pour moi » : l'objet compte pour toi. »
- **Traductions** : "%s pending, no winner", "Mine", et la phrase d'aide traduite.

- [ ] **Step 1: Write the failing test** — CHAT_MSG_LOOT d'un objet sans attribution chez moi (ML) → une entrée sans
  gagnant dans `RA.Handover()` ; rendu de l'onglet En raid avec cette entrée : la ligne contient
  « en attente, sans gagnant » et le bouton « Pour moi » ; un clic appelle `RA.Mine` (l'entrée disparaît). En anglais
  (`ns.Lang()` = en) : « pending, no winner » et « Mine ».
- [ ] **Step 2: Run it, check it fails** — `lua5.1 addon/tests/wow_sim.lua`.
- [ ] **Step 3: Implement**:
  - the line, the button and the help sentence;
  - the translations;
  - version 1.11.0;
  - the CHANGELOG entry, which repeats the four points of the design.
- [ ] **Step 4: Run the tests and check they pass** — `bash /tmp/claude-0/s/405414735112/scratchpad/lua5.sh`. Expected: `lua5: rc=0`.
- [ ] **Step 5: Commit** — message « Addon 1.11.0 : objets en attente et « Pour moi » dans les objets à remettre ».

---

### Task 8: Vérification complète et livraison

- [ ] **Step 1: Run the full check** — `bash /tmp/claude-0/s/405414735112/scratchpad/full.sh`. Expected `full: rc=0`. The accounts.google.com lines in the e2e output are noise.
- [ ] **Step 2: Final review** by a fresh reviewer of the whole branch. Fix what it finds, each fix with its test, and re-run `full.sh`.
- [ ] **Step 3: Patch**
  - Build it: `git format-patch --binary --stdout origin/main..HEAD > /mnt/user-data/outputs/suivi-butin.patch`.
  - Check the line endings: `grep -c $'\r'` → 0.
  - Check that it applies: `git am` on a clean worktree of `origin/main`, with an identical tree.
  - Deliver it: SendUserFile, then `device_commit_files` to `C:\Users\audre\Pictures\WoWicons\Claude outputs\suivi-butin.patch`.
- [ ] **Step 4: Registry and project**
  - `claude/patchs-en-attente.md`, edited with `edits` after a fresh `project_read`:
    - numbers taken;
    - a « Livrés » entry;
    - a pending entry for the patch history (parcours).
  - Write `claude/suivi-butin-plan.md` in the project.
- [ ] **Step 5: Commands for Flo**, each one with the machine it runs on:
  - on the PC (PowerShell, `C:\Dev\forever-roster`): `git pull`, `git am "…\suivi-butin.patch"`, `git push`;
  - on the server (bash, `~/forever-roster`): `bash scripts/deploy.sh`;
  - after deployment: the `forever-v1.11.0` tag.
