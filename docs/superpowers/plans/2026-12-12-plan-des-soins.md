# Plan des soins — plan de travail

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** préparer la répartition des soins sur le site (plan de base + plans propres aux boss), la retrouver en jeu
dans un cadre que chacun active, et la retoucher en jeu (chef et assistants).

**Architecture :** le plan vit dans `raids.heals` (à côté de `raids.prep`), repris du dernier raid du même nom, avec des
modèles nommés (`heal_templates`). Il part en jeu dans le bloc FRG signé (lignes G et A) et se partage comme le reste.
En jeu, `Heals.lua` calcule le plan affiché et applique les retouches reçues par messages d'addon ; `NoteFrame.lua`
(cadre générique et son apparence, réutilisable pour les futures notes de strat) l'affiche ; `HealsUI.lua` relie le tout
(Options, sous-onglet « Soins », boutons d'annonce).

**Tech Stack :** TypeScript (game-data, Fastify + Drizzle/Postgres, React + react-query), Lua 5.1 (addon), Vitest,
Playwright, tests Lua maison (`format_test`, `wow_sim`, `locale_check`).

**Spec :** `docs/superpowers/specs/2026-12-11-plan-des-soins-design.md` (validée par Flo le 12/12/2026). Maquettes :
`maquette-soins-site-v4.png`, `maquette-soins-jeu-v3.png`, `maquette-soins-jeu-v4.png` (Claude outputs de Flo ;
sources HTML dans le scratchpad `maq6/site4.html`, `jeu3.html`, `jeu4.html`).

## Global Constraints

- Branche `plan-des-soins` partie de `origin/main` 0693116 ; livraison en un `.patch` (`git format-patch --binary`, fins
  de ligne LF) ; commits `git -c core.hooksPath=/dev/null -c user.name=Sleyvazh -c user.email=122741471+Sleyvazh@users.noreply.github.com commit`,
  avec `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et `Claude-Session: https://claude.ai/code/session_01A13akkkxskdMvHN7dJHyAH`.
- Numéros : **migration 0057**, **Nouveauté n°93**, **addon Forever Roster 1.8.0**.
- Tout texte visible en français correct **et** en anglais : site `t()/tx()` + `apps/web/src/i18n/en.json`
  (`node scripts/i18n-check.mjs`) ; addon `L[...]`, `L(fmt, ...)`, `N(...)` + `Locale_en.lua`
  (`lua5.1 addon/tests/locale_check.lua` ; `-- nolocale` en fin de ligne de données).
- Couleurs des dissipations : magie `#3c8cff`, malédiction `#a64dff`, poison `#2fb344`, maladie `#b8862e`.
- Dissipations par classe : Priest magie + maladie ; Paladin magie + poison + maladie ; Druid malédiction + poison ;
  Shaman poison + maladie ; Mage malédiction ; autres classes : rien.
- Bornes : 30 plans propres, 24 lignes par plan, 6 tanks par plan, consigne 120 caractères, groupes 1 à 8, 20 modèles
  par groupe, budget export `MAX_HEAL_BYTES = 12_000` octets de lignes G + A par bloc.
- Fenêtre d'export : raids dont l'heure est dans [maintenant − 12 h, maintenant + 24 h] ; raids sans heure : pas de plan.
- Droits : lecture pour les membres du groupe ; modification par les officiers (rôle ≠ `member`) **et** le créateur du
  raid (`raids.createdBy`) ; modèles : enregistrer et supprimer réservés aux officiers.
- En jeu : cadre **masqué par défaut** ; retouche acceptée seulement d'un expéditeur **chef ou assistant** au moment de
  la réception, pour **mon** raid, avec une version **plus récente** que la mienne pour ce plan ; règle du plus récent
  **plan par plan** (version du site en secondes contre `GetServerTime()`) ; retouches gardées par raid et effacées
  12 h après l'heure du raid.
- Apparence du cadre **commune à tous les persos** (dans `ForeverRosterDB`, comme les autres réglages) ; pas de bouton
  « Copier depuis un autre perso ».
- Hyjal Summit et Barrow Deeps : la reconnaissance des boss n'est pas touchée (choix du chef).
- Rien de neuf à signer, aucun secret ; la clé de signature reste sur le serveur.

## Review Focus

1. **Perso retiré du groupe après l'enregistrement du plan** : sa ligne disparaît de la lecture (`GET`) comme d'une
   fiche de boss, sans erreur ; ses cases ne comptent plus dans « Assignés ». → test dans Task 3.
2. **Retouche d'un joueur qui n'est ni chef ni assistant, ou plus ancienne que ce que j'ai** : ignorée, sans erreur ni
   changement du cadre. → test dans Task 6.
3. **Raid sans compo** : les inscrits qui viennent tiennent lieu de compo, groupes = format du raid (10 → 2, 20 → 4,
   40 → 8) ; la grille s'affiche quand même. → test dans Task 3.
4. **Plusieurs raids dans la fenêtre et plans pleins** : le budget de 12 000 octets est tenu, les raids les plus
   lointains perdent leur plan d'abord, le bloc reste partageable. → test dans Task 2.
5. **Noms à accents, invités Discord au nom bizarre** (« Nyssaël », « a;b|c ») : lignes FRG propres (`clean`,
   `gameName`), lecture Lua sans « | » ni coupure d'UTF-8. → tests dans Task 2 et Task 5.

---

### Task 1 : modèle du plan des soins (game-data)

**Files :**
- Create : `packages/game-data/src/heals.ts`, `packages/game-data/src/heals.test.ts`
- Modify : `packages/game-data/src/index.ts` (`export * from "./heals";`)

**Interfaces :**
- Consumes : `Role`, `bossKey` (game-data).
- Produces :
  - `DISPELS`, `type Dispel`, `DISPEL_LETTER: Record<Dispel, "m"|"c"|"p"|"d">`, `DISPELS_BY_CLASS: Record<string, Dispel[]>`,
    `HEAL_LIMITS = { plans: 30, lines: 24, tanks: 6, note: 120, groups: 8, templates: 20 } as const`.
  - `interface HealLine`, `interface HealPlan`, `interface RaidHeals`, `EMPTY_HEALS` — exactement comme la spec
    (`HealPlan` = `{ lines; version }`).
  - `lineKey(l: Pick<HealLine, "characterId" | "guest">): string` → `characterId` ou `"guest:<nom>"`.
  - `canDispel(cls: string, d: Dispel): boolean`.
  - `groupsForSize(size: number): number` → 10 → 2, 20 → 4, sinon 8.
  - `planFor(h: RaidHeals, boss: string | null): { plan: HealPlan; own: boolean }` (comparaison par `bossKey`).
  - `interface HealPerson { key: string; characterId: string | null; guest: string | null; name: string; cls: string; spec: string; role: Role | null; group: number | null }`.
  - `coverage(plan: HealPlan, present: Set<string>, tanks: string[], groups: number): { tanks: Record<string, Cover>; groups: Record<number, Cover>; dispels: Record<Dispel, Cover> }`
    avec `interface Cover { n: number; absent: boolean }` (`n` : présents cochés ; `absent` : un absent est coché).
  - `absentKeys(plan: HealPlan, present: Set<string>): string[]`.
  - `fillFromCompo(people: HealPerson[], tanks: string[], groups: number): HealLine[]`.
  - `sanitizeHeals(h: RaidHeals): RaidHeals` (bornes, doublons, dissipations impossibles retirées, groupes hors 1–8
    retirés, consigne tronquée à 120).
  - `stampVersions(prev: RaidHeals, next: RaidHeals, now: number): RaidHeals` (version d'un plan inchangé gardée ; plan
    changé ou nouveau : `now` ; `updatedAt` non touché).

- [ ] **Step 1 : tests (échouent)** — `heals.test.ts` :

```ts
it("dissipations par classe", () => {
  expect(canDispel("Priest", "disease")).toBe(true);
  expect(canDispel("Priest", "curse")).toBe(false);
  expect(canDispel("Mage", "curse")).toBe(true);
  expect(canDispel("Warrior", "magic")).toBe(false);
});
it("plan d'un boss : le sien, sinon la base", () => {
  const h: RaidHeals = { base: { lines: [L("a")], version: 1 }, bosses: [{ name: "Bandalar", plan: { lines: [L("b")], version: 2 } }], updatedAt: null };
  expect(planFor(h, "bandalar").own).toBe(true);
  expect(planFor(h, "Ancient of Decay")).toEqual({ plan: h.base, own: false });
  expect(planFor(h, null).own).toBe(false);
});
it("compte « Assignés » : présents seulement, absent signalé", () => {
  const plan = { version: 0, lines: [L("a", { tanks: ["t1"], groups: [2], dispels: ["magic"] }), L("x", { tanks: ["t1"], groups: [2] })] };
  const c = coverage(plan, new Set(["a", "t1"]), ["t1", "t2"], 4);
  expect(c.tanks.t1).toEqual({ n: 1, absent: true });
  expect(c.tanks.t2).toEqual({ n: 0, absent: false });
  expect(c.groups[2]).toEqual({ n: 1, absent: true });
  expect(c.dispels.magic.n).toBe(1);
  expect(absentKeys(plan, new Set(["a"]))).toEqual(["x"]);
});
it("remplir d'après la compo : prêtres et paladins sur les tanks, druides et chamans sur les groupes, chaque dissipation couverte", () => {
  const lines = fillFromCompo([P("pr", "Priest"), P("pa", "Paladin"), P("dr", "Druid"), P("sh", "Shaman"), P("wa", "Warrior", "Tank")], ["wa"], 4);
  const by = (k: string) => lines.find(l => lineKey(l) === k)!;
  expect(by("pr").tanks).toEqual(["wa"]);
  expect(by("pa").tanks).toEqual(["wa"]);
  expect([...by("dr").groups, ...by("sh").groups].sort()).toEqual([1, 2, 3, 4]);
  for (const d of DISPELS) expect(lines.some(l => l.dispels.includes(d))).toBe(true);
  expect(lines.find(l => lineKey(l) === "wa")).toBeUndefined();
});
it("bornes et nettoyage", () => {
  const s = sanitizeHeals({ base: { version: 0, lines: [L("m", { cls: "Mage", dispels: ["magic", "curse"], groups: [0, 3, 9], note: "x".repeat(200) })] }, bosses: [], updatedAt: null });
  expect(s.base.lines[0]).toMatchObject({ dispels: ["curse"], groups: [3] });
  expect(s.base.lines[0].note).toHaveLength(120);
});
it("versions : seuls les plans changés prennent l'heure", () => {
  const prev: RaidHeals = { base: { lines: [L("a")], version: 5 }, bosses: [{ name: "Bandalar", plan: { lines: [L("b")], version: 6 } }], updatedAt: null };
  const next = structuredClone(prev); next.bosses[0].plan.lines[0].groups = [1];
  const out = stampVersions(prev, next, 99);
  expect(out.base.version).toBe(5);
  expect(out.bosses[0].plan.version).toBe(99);
});
```
(`L(key, over?)` et `P(key, cls, role = "Heal")` : petites fabriques en tête du fichier de test.)

- [ ] **Step 2 :** `cd packages/game-data && npx vitest run src/heals.test.ts` → échoue (module absent).
- [ ] **Step 3 :** écrire `heals.ts`. `fillFromCompo` : soigneurs (`role === "Heal"`) seulement ; prêtres et paladins
  répartis sur les tanks à tour de rôle (2 par tank tant qu'il y en a) ; druides et chamans répartis sur les groupes
  1..N à tour de rôle (un soigneur sans tank ni groupe prend le groupe le moins couvert) ; puis chaque dissipation
  donnée à un soigneur qui la peut, en commençant par le moins chargé ; `note: ""`, `dispelOnly: false`.
- [ ] **Step 4 :** `npx vitest run src/heals.test.ts` vert, puis `npx vitest run` (tout game-data) vert.
- [ ] **Step 5 :** commit « Plan des soins : modèle (game-data) ».

### Task 2 : lignes G et A du bloc FRG (game-data)

**Files :**
- Modify : `packages/game-data/src/heals.ts`, `packages/game-data/src/addon.ts`, `packages/game-data/src/share.test.ts`,
  `docs/addon-format.md`
- Test : `packages/game-data/src/heals.test.ts`

**Interfaces :**
- Consumes : Task 1.
- Produces :
  - `interface GroupExportHeals { plans: { n: number; boss: string; encounterId: number | null; npcIds: number[]; version: number; lines: { name: string; tanks: string[]; groups: number[]; dispels: Dispel[]; dispelOnly: boolean; note: string }[] }[] }`
    (n = 0 : plan de base, boss vide).
  - `MAX_HEAL_BYTES = 12_000`.
  - `healLines(raids: { id: string; at: number; heals?: GroupExportHeals }[], budget = MAX_HEAL_BYTES): string[]` :
    raids triés par heure croissante, un raid entier ou rien ; s'arrête au premier raid qui ne tient plus.
  - `GroupExportRaid.heals?: GroupExportHeals` ; `groupAddonExport` écrit `healLines(raids)` juste après les lignes du
    lot G (C, F, T, L, I), donc hors du compte de END et avant M/Z.
  - Formes : `G;<raidId>;<n>;<boss>;<encounterId|"">;<npcIds,>;<version>` puis, par ligne,
    `A;<raidId>;<n>;<prénom>;<tanks,>;<groupes,>;<lettres>;<d|"">;<consigne>` (noms : `clean(gameName(nom))`, tanks sans
    doublon dans l'ordre donné ; `clean` pour le boss et la consigne ; lettres dans l'ordre m c p d).

- [ ] **Step 1 : tests (échouent)** :

```ts
it("lignes G et A", () => {
  const lines = healLines([{ id: "R1", at: 10, heals: { plans: [{ n: 0, boss: "", encounterId: null, npcIds: [], version: 7, lines: [
    { name: "Nyssaël", tanks: ["Brakka Poutre"], groups: [1, 3], dispels: ["disease", "magic"], dispelOnly: false, note: "Bouclier; avant | le pull" },
    { name: "a;b|c", tanks: [], groups: [], dispels: ["curse"], dispelOnly: true, note: "" }] }] } }]);
  expect(lines).toEqual(["G;R1;0;;;;7", "A;R1;0;Nyssaël;Brakka;1,3;md;;Bouclier  avant   le pull", "A;R1;0;a b c;;;c;d;"]);
});
it("budget : les raids les plus lointains perdent leur plan d'abord", () => {
  const big = (id: string, at: number) => ({ id, at, heals: { plans: Array.from({ length: 14 }, (_, n) => ({ n, boss: n ? `Boss ${n}` : "", encounterId: null, npcIds: [], version: 1,
    lines: Array.from({ length: 24 }, (_, i) => ({ name: `Soigneur${i}`, tanks: ["Tank1", "Tank2"], groups: [1, 2], dispels: DISPELS.slice(), dispelOnly: false, note: "x".repeat(120) })) })) } });
  const out = healLines([big("LOIN", 200), big("PROCHE", 100)], 12_000);
  expect(out.reduce((n, l) => n + l.length + 1, 0)).toBeLessThanOrEqual(12_000);
  expect(out.some(l => l.startsWith("G;LOIN;"))).toBe(false);
});
```
  Dans `share.test.ts` : un bloc avec des lignes G et A, scellé par `sealGroupBlock`, se vérifie (forme canonique
  inchangée) et reste sous 60 000 octets.
- [ ] **Step 2 :** `npx vitest run src/heals.test.ts src/share.test.ts` → échoue.
- [ ] **Step 3 :** écrire `healLines` et le branchement dans `groupAddonExport`. (Si un seul raid ne tient pas dans le
  budget, ses plans propres les plus loin dans la liste sont retirés jusqu'à tenir, la base d'abord gardée.)
- [ ] **Step 4 :** `docs/addon-format.md` : section « Plan des soins (lignes G et A, addon 1.8.0) » avec les deux
  formes, le budget et la fenêtre d'export.
- [ ] **Step 5 :** tests game-data verts ; commit « Plan des soins : lignes G et A du bloc FRG ».

### Task 3 : base de données et API

**Files :**
- Create : `apps/api/src/lib/heals.ts`, `apps/api/src/routes/heals.ts`, `apps/api/test/soins.test.ts`,
  `apps/api/drizzle/0057_plan_des_soins.sql` (+ snapshot et journal par `npm run db:generate -w apps/api`)
- Modify : `apps/api/src/db/schema.ts`, `apps/api/src/app.ts`, `apps/api/src/lib/prep.ts`, `apps/api/src/routes/addon.ts`

**Interfaces :**
- Consumes : Task 1 (`RaidHeals`, `sanitizeHeals`, `stampVersions`, `groupsForSize`, `HealPerson`, `EMPTY_HEALS`),
  Task 2 (`GroupExportHeals`).
- Produces :
  - `raids.heals` : `jsonb("heals").$type<RaidHeals>().notNull().default(EMPTY_HEALS)`.
  - `healTemplates` : `heal_templates` (`id uuid pk`, `group_id` → groups cascade, `name text`, `heals jsonb`,
    `updated_by` → users set null, `updated_at`), index unique (`group_id`, `name`).
  - `lib/heals.ts` : `healPeople(db, groupId, raidId): Promise<{ people: HealPerson[]; tanks: string[]; groups: number }>`
    (compo d'abord : persos et invités placés, rôle par `specDef` ; sinon inscrits présent / en retard / peut-être ;
    tanks = rôle Tank dans l'ordre groupe puis place) ; `canEditHeals(role, raid, userId): boolean` ;
    `exportHeals(db, groupId, raids: { id; scheduledAt; heals; prep }[], now: Date): Promise<Map<string, GroupExportHeals>>`
    (fenêtre [−12 h, +24 h], noms en jeu par `groupNames`, invités par leur nom, boss des plans propres avec
    `encounterId`/`npcIds` pris dans `knownBosses(prep.instance)` ou les fiches de boss).
  - Routes (`healRoutes`, préfixe `/api/groups`) :
    - `GET /:id/raids/:raidId/heals` → `{ heals, canEdit, people, tanks, groups, bosses: string[], templates: { id, name, updatedAt }[] }`
      (lignes dont le perso a quitté le groupe retirées de `heals`).
    - `PUT /:id/raids/:raidId/heals` corps `{ heals: RaidHeals; base: string | null }` → `{ heals }` ; 403 sans droit ;
      **409** `{ error: "Un autre officier a modifié le plan : recharge." }` si `base !== updatedAt` actuel.
    - `GET /:id/heal-templates/:tid` → `{ template: { id, name, heals } }` (membres).
    - `POST /:id/heal-templates` corps `{ name: string (1–60), raidId }` → `{ template }` (officiers ; même nom :
      remplacé ; 21e modèle : 400 « 20 modèles au plus. »).
    - `DELETE /:id/heal-templates/:tid` (officiers).

- [ ] **Step 1 : tests (échouent)** — `soins.test.ts` (même mise en place que `g.test.ts` : un groupe, un chef, un
  joueur, un tank guerrier, un prêtre, un druide, un mage ; compo par `PUT /raids/:raidId` avec `slots`) :
  - `it("lecture : compo, tanks, groupes, droits")` : `people` contient le prêtre et le druide (rôle Heal), `tanks` =
    `[tank.id]`, `groups` = 4 pour un raid de 20 (`PATCH .../format`), `canEdit` vrai pour le chef, faux pour le joueur.
  - `it("créateur du raid non officier : peut modifier")` : groupe où les membres créent des raids ; le joueur crée un
    raid, `PUT` → 200 ; sur le raid du chef → 403.
  - `it("enregistrer : nettoyage, versions, conflit")` : `PUT` avec une ligne mage cochée magie → relue sans magie ;
    `updatedAt` posé ; second `PUT` avec l'ancien `base` → 409 et le texte exact ; plan propre « Bandalar » changé seul
    → sa version change, celle de la base non.
  - `it("reprise du dernier raid du même nom")` : `heals` du raid 1 → raid 2 « Hyjal Summit » créé ensuite a le même plan.
  - `it("modèles : enregistrer, remplacer, limite, supprimer")`.
  - `it("perso retiré du groupe : sa ligne disparaît de la lecture")` (Review Focus 1).
  - `it("raid sans compo : inscrits et groupes du format")` (Review Focus 3).
  - `it("export FRG : lignes G et A pour le raid de ce soir seulement")` : `groupExport` d'un raid dans 2 h (plan) et
    d'un raid dans 3 jours (plan) → `G;<raid du soir>;0;...` présent, aucun `G;<raid lointain>`.
- [ ] **Step 2 :** `DATABASE_URL_TEST=postgres://forever:forever@localhost:5432/forever_test npx vitest run test/soins.test.ts`
  (dans `apps/api` ; `service postgresql start` si besoin) → échoue.
- [ ] **Step 3 :** schéma, `npm run db:generate -w apps/api -- --name plan_des_soins` (vérifier que le fichier est bien
  `0057_plan_des_soins.sql` et que le `when` du journal est le plus récent), `lib/heals.ts`, `routes/heals.ts`
  (enregistrée dans `app.ts` à côté de `prepRoutes`), `inheritPrep` (source : raid du même nom avec préparation **ou**
  plan des soins non vide ; recopie `heals`), `groupExport` (passe `heals` à chaque `GroupExportRaid` via `exportHeals`).
  `bus.group({ t: "raid", g, r })` après un `PUT`, comme la préparation ; `audit` pour les modèles comme ailleurs.
- [ ] **Step 4 :** `soins.test.ts` vert, puis toute la suite API verte, `npm run typecheck` vert.
- [ ] **Step 5 :** commit « Plan des soins : base, API, modèles et export ».

### Task 4 : onglet « Soins » du site

**Files :**
- Create : `apps/web/src/components/RaidHeals.tsx`, `e2e/soins.spec.ts`
- Modify : `apps/web/src/pages/RaidPage.tsx` (`RaidTab` + `"soins"`, onglet juste après « Compo », mêmes conditions
  que « Préparation » : `forever && !after`), `apps/web/src/styles.css` (classes `hs-`), `apps/web/src/i18n/en.json`

**Interfaces :**
- Consumes : Task 1 (fonctions pures, à utiliser côté site aussi), Task 3 (routes).
- Produces : `RaidHealsPanel({ groupId, raidId })` ; clé react-query `["heals", raidId]`.

Contenu (maquette site v4, textes exacts) :
- Colonne « Plans » : « Plan de base » / « tous les boss » ; « Boss de <instance> » ; chaque boss marqué « plan propre »
  ou « de base ». En-tête du boss : « Plan propre à ce boss · les autres boss suivent le plan de base » + lien
  « Revenir au plan de base » ; sur un boss de base, le premier clic crée son plan propre (copie de la base).
- Barre : « ✦ Remplir d'après la compo » (confirmation « Remplacer la grille de ce plan par une proposition ? »),
  « Modèles ▾ » (« Appliquer un modèle », « Enregistrer comme modèle… », « Supprimer un modèle »), « Copier vers… ▾ »
  (cases des boss + « Plan de base »).
- Grille : en-têtes « 🛡 Tanks » (nom, puis « tank principal », « 2e tank », « 3e tank »…), « Groupes » (« Groupe 1 »…),
  « Dissipations » (pastilles + « Magie », « Malédiction », « Poison », « Maladie »), « Consigne du boss » (champ
  « Ajouter une consigne… », 120 caractères). Colonne « Soigneur ». Case impossible : hachurée, non cliquable.
- Partie « Autres joueurs · dissipations seulement », bouton « + Ajouter un joueur pour les dissipations » et sa phrase
  « tout joueur de la compo : mage, chaman, paladin, prêtre ou druide qui n'est pas soigneur ».
- Absent : ligne grisée, badge « ne vient pas ce soir », cases « ! » ; carte « ⚠ <nom> ne vient pas ce soir » avec ce
  qu'il avait et « Réassigner ses cases » (liste des présents ; ses cases passent au choisi, sa ligne est retirée).
- Pied : « Assignés » (pastilles vertes, ⚠ si 0 ou absent coché) ; légende « assigné · clic pour assigner · sa classe
  ne peut pas · case d'un absent, à réassigner » ; carte verte « ✓ Chaque tank, chaque groupe et chaque type de
  dissipation a quelqu'un. » ; « Enregistrer le plan » et « chargé dans l'addon à l'entrée en raid · retouchable en
  jeu par le chef du raid et ses assistants » ; 409 → bandeau d'erreur avec le texte de l'API et « Recharger ».
- Lecture seule (pas `canEdit`) : même grille, sans barre ni clic ni bouton.
- Quitter l'onglet ou la page avec des changements non enregistrés : confirmation (`beforeunload` + changement d'onglet).

- [ ] **Step 1 : test e2e (échoue)** — `e2e/soins.spec.ts`, `test("plan des soins : remplir, cocher, enregistrer, absent")` :
  officier, raid « Hyjal Summit » de 20 avec compo (tank, prêtre, druide), onglet « Soins » → « Remplir d'après la
  compo » → le prêtre a la case du tank cochée ; cocher « Groupe 2 » pour le druide ; « Enregistrer le plan » ; recharger
  la page → cases gardées ; retirer le druide de la compo → badge « ne vient pas ce soir » et la carte d'alerte.
- [ ] **Step 2 :** e2e selon la recette du dépôt (`npm run build`, arrêt des serveurs, base `forever_e2e` recréée,
  `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome npx playwright test e2e/soins.spec.ts`) → échoue.
- [ ] **Step 3 :** écrire `RaidHeals.tsx` et les styles (largeurs minimales : la grille déborde en défilement horizontal
  dans son cadre, jamais la page), brancher l'onglet, traductions anglaises (`i18n_add.py`), `i18n-check` vert.
- [ ] **Step 4 :** e2e vert ; `npm run typecheck` et `npm run build -w apps/web` verts.
- [ ] **Step 5 :** commit « Plan des soins : onglet Soins du site ».

### Task 5 : lecture des lignes G et A (addon)

**Files :**
- Modify : `addon/ForeverRoster/Format.lua`, `addon/ForeverRoster/Group.lua`, `addon/tests/format_test.lua`

**Interfaces :**
- Produces : `group.heals[raidId] = { plans = { [n] = { n, boss, encounterId, npcIds, version, lines = { { name, tanks = {…}, groups = {…}, dispels = { magic = true, … }, dispelOnly, note } } } } }` ;
  `G.RaidData(e).heals` (nil sans plan) ; `ns.Format.HealLine(f, first)` (lit les champs d'une ligne A à partir de
  l'indice `first`, servira aussi aux retouches de Task 6).

- [ ] **Step 1 : test (échoue)** — dans `format_test.lua`, un bloc FRG avec `G;R1;0;;;;7`, `G;R1;1;Bandalar;;;9`,
  `A;R1;0;Nyssaël;Brakka;1,3;md;;Bouclier avant le pull`, `A;R1;1;Kaelis;;;c;d;` : vérifier `plans[0].version == 7`,
  `plans[1].boss == "Bandalar"`, `plans[0].lines[1].dispels.magic == true`, `plans[0].lines[1].groups[2] == 3`,
  `plans[1].lines[1].dispelOnly == true` ; une ligne A sans G est ignorée ; « | » retiré des consignes ; au plus 31
  plans et 24 lignes par plan ; une consigne de 300 octets accentués est coupée sans casser un caractère.
- [ ] **Step 2 :** `lua5.1 addon/tests/format_test.lua` → échoue.
- [ ] **Step 3 :** lecture dans `Format.lua` (table `heals = {}` dans l'init de `cur`, à côté de `bosses`), `utf8txt`
  pour noms (40) et consigne (120) ; exposition dans `G.RaidData`.
- [ ] **Step 4 :** `format_test.lua` vert, `luac5.1 -p` sur les fichiers touchés.
- [ ] **Step 5 :** commit « Plan des soins : l'addon lit les lignes G et A ».

### Task 6 : logique en jeu (Heals.lua)

**Files :**
- Create : `addon/ForeverRoster/Heals.lua`
- Modify : `addon/ForeverRoster/Raid.lua` (`RA.Send = send` ; rien d'autre), `addon/ForeverRoster/ForeverRoster.toc`
  (`Heals.lua` après `RaidUI.lua`), `addon/tests/wow_sim.lua`

**Interfaces :**
- Consumes : Task 5 (`RaidData(e).heals`, `Format.HealLine`), `RA.Current`, `RA.SheetFor` (forme de reconnaissance :
  le plan propre se reconnaît comme une fiche `{ name = boss, encounterId, npcIds }`), `RA.On`, `RA.Send`, `RA.versions`,
  `RA.Say`, `RA.WhisperName`.
- Produces (`ns.Heals`, noté H) :
  - `H.Plans()` → `raidId, plans` du raid en cours, retouches appliquées (règle du plus récent, plan par plan).
  - `H.Shown(mode)` → `n, source` avec `source ∈ { "target", "encounter", "leader", "base" }` ; `mode ∈ { "auto", "base" }`.
    Cible hors combat (plan propre reconnu) ; `ENCOUNTER_START` (par `encounterId`) ; sinon choix du chef ; sinon 0.
  - `H.Mine(plan, me)` → `{ tanks = {…}, groups = {…}, dispels = {…}, note, dispelOnly }` ou nil.
  - `H.Healers(plan, me, isTank, subgroup)` → `{ healers = {…}, dispels = { magic = {…}, … } }`.
  - `H.RaidRows(plan)` → lignes courtes du plan entier.
  - Retouche : `H.Edit(n)` (copie de travail ; sur un boss sans plan propre, la copie de la base devient son plan propre),
    `H.Toggle(n, name, col, value)` avec `col ∈ { "tank:<nom>", "group:<k>", "dispel:<d>" }`,
    `H.Replace(absent, who)` (tous les plans où il figure, tanks compris), `H.Add(n, name)`, `H.Pending()` (nombre de
    changements), `H.Send()`.
  - Messages (préfixe `FRoster`, file du raid) :
    `HR;<raid8>;<version>;<i>;<k>;<morceau>` — morceaux d'un texte de lignes `G;<n>;<boss>;<encounterId>;<npcIds>` /
    `A;<n>;<prénom>;<tanks>;<groupes>;<lettres>;<d>;<consigne>` séparées par `\n`, coupé sans casser l'UTF-8, au plus
    40 morceaux ; `HB;<raid8>;<n|"">` (affiché chez tous) ; `HQ;<raid8>;<ma version la plus récente>` (arrivée) ;
    `raid8` = 8 premiers caractères de l'id du raid.
  - `H.Accept(sender, raid8, version)` → bool : rang de l'expéditeur par `GetRaidRosterInfo` (1 assistant, 2 chef) ;
    raid en cours ; version > version du plan concerné (site ou retouche).
  - Sauvegarde : `ForeverRosterDB.healEdits[raidId] = { at = <heure du raid>, plans = { [n] = { version, boss, … , lines } } }`,
    purgée 12 h après `at`.
  - `H.AnnounceText(n)` → texte pour `RA.Say` ; `H.WhisperTexts(n)` → `{ [nom] = texte }` pour les joueurs du plan sans
    `RA.versions[nom]`.

- [ ] **Step 1 : tests (échouent)** — bloc « Plan des soins » dans `wow_sim.lua` (données FRG d'un raid en cours avec un
  plan de base et un plan propre « Ragnaros » encounterId 672 / PNJ 11502 ; `GetServerTime` simulé ; roster du raid
  simulé avec rangs) :
  - plan affiché : sans cible → base, source "base" ; cible PNJ 11502 hors combat → n du plan Ragnaros, "target" ;
    `ENCOUNTER_START(672)` → Ragnaros, "encounter" ; `HB` du chef vers le plan 1 sans cible → "leader".
  - `H.Mine` pour Tournicoti (soigneur du plan) : tanks, groupe, dissipations, consigne ; pour un joueur
    « dissipations seulement » : seulement ses dissipations et sa consigne.
  - `H.Healers` pour un tank et pour un DPS du groupe 2.
  - retouche : `H.Toggle` puis `H.Send` → messages `HR` émis (≤ 255 octets chacun) ; reçus d'un **assistant** avec une
    version plus récente → plan changé ; reçus d'un **simple membre** → ignorés ; version plus ancienne → ignorée
    (Review Focus 2) ; plan du site plus récent que la retouche → la retouche cède, les autres plans gardent la leur.
  - `H.Replace("Dorine", "Kaelvar")` touche la base et Ragnaros ; `/reload` simulé (relecture de `healEdits`) → retouche
    gardée ; heure du raid + 13 h → purgée.
  - `HQ` d'un arrivant : le chef répond par `HR` en chuchotement ; un assistant qui voit la réponse du chef se tait.
  - `H.AnnounceText(1)` contient « Ragnaros » et les tanks ; `H.WhisperTexts(1)` ne vise que les joueurs sans version.
- [ ] **Step 2 :** `lua5.1 addon/tests/wow_sim.lua` → échoue.
- [ ] **Step 3 :** écrire `Heals.lua` (aucune dépendance à l'interface ; `RA.test` : messages par `RA.test.send`, rangs
  par la liste du raid d'essai, chef = moi).
- [ ] **Step 4 :** `wow_sim.lua`, `format_test.lua`, `locale_check.lua` verts ; `luac5.1 -p`.
- [ ] **Step 5 :** commit « Plan des soins : plan affiché, retouches et messages en jeu ».

### Task 7 : cadre, apparence, Options, sous-onglet « Soins » (addon)

**Files :**
- Create : `addon/ForeverRoster/NoteFrame.lua`, `addon/ForeverRoster/HealsUI.lua`, textures de coins
  `addon/ForeverRoster/Media/Corner*.tga` si nécessaires
- Modify : `addon/ForeverRoster/ForeverRoster.toc` (`NoteFrame.lua` avant `Heals.lua`, `HealsUI.lua` après),
  `addon/ForeverRoster/UI.lua` (`TABS` : `{ key = "soins", label = N("Soins"), icon = …, sub = true }` après « Compo » ;
  section des Options), `addon/ForeverRoster/Test.lua` (plan d'exemple), `addon/ForeverRoster/Locale_en.lua`,
  `addon/tests/wow_sim.lua`

**Interfaces :**
- Consumes : Task 6 (tout `ns.Heals`).
- Produces :
  - `ns.NoteFrame` : `NF.Create(key) → note` avec `note:SetTitle(title, source)`, `note:SetRows(rows)`
    (`rows = { { label, value, color?, dots? } }`), `note:Refresh()`, `note:Show()/Hide()` ; `NF.Look(key)` (réglages de
    `ForeverRosterDB.looks[key]`, défauts de `NF.DEFAULT`), `NF.THEMES` (`forever`, `epure`, `ellesmere`), `NF.Reset(key)`.
  - Réglages d'apparence (maquette v4, valeurs exactes des choix) : thème ; fond (couleur, opacité 0–100 %, opacité hors
    combat 0–100 %) ; bordure (« Aucune », « Fine », « Cadre doré », « Ombre » ; couleur ; épaisseur 0–4 px ; coins
    « Carrés », « Légèrement arrondis », « Arrondis ») ; texte (police, taille 9–24, contour « Aucun », « Fin », « Épais »,
    couleur du titre, couleur du texte, noms « Couleur de classe » / « Couleur du texte ») ; « Échelle » 50–200 % ;
    « Espacement » « Serré », « Normal », « Large » ; « Largeur » 180–420 ; « Titre du cadre » « Affiché » / « Masqué » ;
    « Position » « Verrouillée » / « Déplaçable » ; « Réinitialiser l'apparence ». Thème EllesmereUI proposé seulement si
    `IsAddOnLoaded("EllesmereUI")`.
  - Options › « Plan des soins » (maquette jeu v3) : « Afficher le cadre » (décoché par défaut, phrase « masqué par
    défaut ») ; « Contenu » : « Automatique (selon mon rôle) », « Ma consigne », « Qui me soigne », « Plan du raid » ;
    « Boss affiché » : « Boss ciblé, sinon choix du chef », « Toujours le plan de base » ; « À montrer » : « Consigne du
    boss », « Couleurs de classe », « Titre » ; « Seulement en raid » ; « Remettre au centre » ; puis « Apparence » avec
    l'aperçu en direct. Clic droit sur le cadre : ouvre cette section.
  - Cadre : titre « Soins · <boss> » (« Plan de base » pour n = 0) et source (« boss ciblé », « rencontre », « choisi
    par le chef », « plan de base ») ; contenus « Tu soignes » / « Ton groupe » / « Tu dissipes » + consigne ; « Te
    soignent » + une ligne par dissipation ; « Plan du raid » (mon nom surligné). Caché sans plan, ou hors raid si
    « Seulement en raid ».
  - Sous-onglet « Soins » (chef et assistants ; sinon lecture seule) : « Plan : <boss> ▾ », « Affiché chez tous : Boss
    ciblé ▾ », mini-grille (cases ; contour vert = changé non envoyé), ligne d'absent « <nom> n'est pas dans le raid. »
    avec « remplacer par ▾ », « + Ajouter un joueur du raid », « N changement(s) », « Envoyer au raid », « x soigneurs
    sur y ont l'addon (<noms> ne l'ont pas) », « Annoncer au raid », « Chuchoter à ceux sans l'addon ». Ces deux
    boutons : chef et assistants seulement, grisés pendant une rencontre de boss ; « Chuchoter » demande d'abord les
    versions (`RA.AskVersions(true)`), attend 3 s, puis chuchote au nom complet (`RA.WhisperName`) ; « Envoyer au
    raid » pendant une rencontre : le message attend la fin du combat (file du raid) et la ligne le dit.
  - Raid d'essai : `RA.test.data.heals` avec un plan de base et un plan « Ragnaros » sur les joueurs fictifs (Gorrak
    tank, Nyssaël et Mirelle soigneurs, moi « dissipations seulement » malédiction) ; rien ne part au chat ni aux autres.

- [ ] **Step 1 : tests (échouent)** — dans `wow_sim.lua` : options par défaut → cadre caché même avec un plan ; « Afficher
  le cadre » coché → cadre montré, titre « Soins · Plan de base » ; cible Ragnaros → « Soins · Ragnaros » ; contenu
  automatique d'un soigneur → textes « Tu soignes » et le nom du tank ; d'un DPS → « Te soignent » ; « Réinitialiser
  l'apparence » remet `NF.DEFAULT` ; raid d'essai lancé → sous-onglet « Soins » liste les plans, « Envoyer au raid »
  n'envoie rien hors du raid d'essai ; textes passés par `LOCALE_AUDIT` (anglais présents).
- [ ] **Step 2 :** `lua5.1 addon/tests/wow_sim.lua` → échoue.
- [ ] **Step 3 :** écrire `NoteFrame.lua` (aucune référence aux soins), `HealsUI.lua`, onglet, Options, raid d'essai,
  traductions.
- [ ] **Step 4 :** les cinq tests Lua verts, `luac5.1 -p` sur tous les fichiers de l'addon.
- [ ] **Step 5 :** commit « Plan des soins : cadre réglable, Options et retouche en jeu ».

### Task 8 : version, textes, vérification et livraison

**Files :**
- Modify : `addon/ForeverRoster/ForeverRoster.toc` (`## Version: 1.8.0`, `## Notes` / `## Notes-frFR` : ajouter le plan
  des soins), `addon/ForeverRoster/CHANGELOG.md` (`## 1.8.0`, anglais puis français), `addon/README.md`,
  `apps/web/src/news.ts` (n°93, `kind: "addon"`, `version: "1.8"`, rangée à côté de n°92), `apps/web/src/i18n/en.json`

- [ ] **Step 1 :** textes : Nouveauté n°93 « Un plan des soins, préparé sur le site et retouché en jeu » (ce qu'on fait
  sur le site, le cadre masqué par défaut à activer dans les Options de l'addon 1.8.0, la retouche du chef, l'annonce
  et les chuchotements pour ceux qui n'ont pas l'addon) + anglais ; CHANGELOG et README de l'addon.
- [ ] **Step 2 :** vérification complète : `npm run typecheck` ; `npm test` (game-data, API avec `DATABASE_URL_TEST`,
  bot) ; les cinq tests Lua + `luac5.1 -p` ; `node scripts/i18n-check.mjs` ; `npm run build` ; build Companion ;
  e2e complet (recette du dépôt). Noter les comptes de tests.
- [ ] **Step 3 :** revue de toute la branche (un relecteur neuf), corrections, puis `git format-patch --binary origin/main`
  → `plan-des-soins.patch` ; vérifier `git am` sur un `origin/main` propre (arbre identique) et l'absence de `\r`.
- [ ] **Step 4 :** livraison : patch et captures (onglet Soins, cadre en jeu simulé si possible) dans
  `/mnt/user-data/outputs`, `SendUserFile`, `device_commit_files` vers `C:\Users\audre\Pictures\WoWicons\Claude outputs` ;
  commandes pour Flo en disant la machine (PC PowerShell dans `C:\Dev\forever-roster` : `git am` ; serveur bash dans
  `~/forever-roster` : déploiement et migration) ; tag `forever-v1.8.0` après déploiement.
- [ ] **Step 5 :** registre `claude/patchs-en-attente.md` (relu juste avant : « Livrés, pas encore sur main ») et entrée
  « parcours des patchs » dans la liste d'attente du registre.
