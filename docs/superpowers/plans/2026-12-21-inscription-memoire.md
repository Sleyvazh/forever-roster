# Bot : le dernier choix d'inscription retenu — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** sur un nouveau raid, un clic sur un statut de l'annonce Discord inscrit le joueur avec le perso et la spé de
sa dernière inscription (raid du même nom, sinon guilde), au lieu de rouvrir le menu.

**Architecture:** la route interne `GET /internal/discord/raids/:raidId/choices` renvoie en plus `last`, lu dans les
anciennes lignes de `raid_signups` (ni table, ni migration). Le parcours pur du bot (`flow.ts`) s'en sert quand le
joueur n'a pas encore de choix pour ce raid, et la confirmation dit « comme la dernière fois ».

**Tech Stack:** TypeScript, Fastify + Drizzle (API), discord.js (bot), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-inscription-memoire-design.md` (copie de
`claude/inscription-memoire-design.md` du projet).

## Global Constraints

- Branche `claude/inscription-memoire`, partie de `origin/main` (57dc387). Jamais de push sur `main`.
- Nouveauté **n°101**, `kind: "bot"`. Ni migration, ni version de l'addon (l'addon ne change pas).
- Une seule mémoire pour tous les statuts (Je viens, En retard, Peut-être, Reroll, Banc). « Absent » n'utilise jamais
  la mémoire : il inscrit sans perso, comme aujourd'hui.
- « Même nom » : `instanceKey(nom)` de `@forever/game-data`, dans la guilde. « Dernier » : date prévue la plus récente,
  sinon date de création, raid courant exclu.
- Textes français corrects ; anglais dans `apps/bot/src/i18n/en.json` et `apps/web/src/i18n/en.json`
  (`node scripts/i18n-check.mjs` doit passer).
- Rien ne change sur le site, pour les sorties donjon ni pour les sondages.

## Review Focus

1. Perso retenu supprimé, ou rangé depuis dans une autre guilde : on prend le choix suivant, sinon le menu (tâche 1).
2. Le joueur n'a dans son passé que des « Absent » sans perso : le menu, pas d'inscription vide (tâche 1).
3. « Absent » cliqué sur un nouveau raid alors qu'une mémoire existe : inscrit Absent sans perso (tâche 2).
4. Nom écrit autrement (« hyjal  summit ») : compte comme le même raid ; et le raid du même nom l'emporte sur un raid
   plus récent d'un autre nom (tâche 1).
5. API sans le champ `last` (bot plus récent que l'API pendant un déploiement) : le bot se comporte comme aujourd'hui
   (tâche 2).

---

### Task 1 : l'API renvoie `last`

**Files:**
- Modify : `apps/api/src/lib/signups.ts`, `apps/api/src/internal.ts` (route `choices`)
- Test : `apps/api/test/inscription-memoire.test.ts` (nouveau, sur le modèle de `apps/api/test/discord.test.ts`)

**Interfaces:**
- Produces :
  - `export interface LastChoice { characterId: string | null; cls: string; spec: string }`
  - `export async function pastChoices(db: Db, raid: { id: string; groupId: string }, who: { userId: string } | { discordUserId: string }): Promise<(LastChoice & { raidName: string })[]>`
    dans `signups.ts` : les inscriptions du joueur aux autres raids de la guilde, du raid le plus récent au plus ancien
    (`coalesce(scheduled_at, created_at)` décroissant, 200 au plus). Membre (`userId`) : lignes avec `character_id` non
    nul. Sans compte (`discordUserId`) : lignes avec `user_id` nul, `cls` et `spec` non vides.
  - `export function pickLast<T extends { raidName: string }>(rows: T[], raidName: string, ok: (r: T) => boolean): T | null`
    dans `signups.ts` : parmi les lignes où `ok`, la première du même `instanceKey`, sinon la première.
  - réponse de `choices`, dans les deux modes : `last: LastChoice | null`. `null` quand le joueur a déjà un choix pour ce
    raid (membre : `current.characterId` ; sans compte : `current.cls` et `current.spec`) ou n'a aucun choix valable.
    `ok` : membre, le perso est dans la liste `characters` renvoyée et `spec` est vide ou dans ses `specs` ; sans compte,
    `isValidSpecFor(game, cls, spec)`.

- [ ] **Step 1 : tests qui échouent** (`inscription-memoire.test.ts`, une guilde liée à un salon, un membre au Discord lié
  avec deux persos Druide « Tournicoti » et Mage « Givrette », un inscrit sans compte) :
  - « aucune inscription passée : last est nul » ;
  - « même nom d'abord » : inscrit à « Hyjal Summit » (J-14) avec Tournicoti / Feral Bear, à « Onyxia » (J-7) avec
    Givrette / Frost ; nouveau raid « hyjal  summit » → `last` = `{ characterId: tournicoti, cls: "Druid", spec: "Feral Bear" }` ;
    nouveau raid « Barrow Deeps » → `last` = Givrette / Frost (repli sur la guilde, le plus récent) ;
  - « le plus récent des raids du même nom » : deux « Onyxia », le plus récent en Fire → `spec: "Fire"` ;
  - « Absent sans perso ne compte pas » : seule inscription passée `absent` sans perso → `last` nul ;
  - « perso rangé ailleurs ou supprimé » : Tournicoti supprimé (`DELETE /api/characters/:id`) → le nouveau « Hyjal
    Summit » renvoie Givrette / Frost ; plus aucun perso valable → nul ;
  - « déjà inscrit à ce raid : last est nul » ;
  - « sans compte » : inscrit libre Mage / Frost à un raid → `last` = `{ characterId: null, cls: "Mage", spec: "Frost" }`
    au raid suivant ; un autre Discord : nul.
- [ ] **Step 2 :** `npx vitest run test/inscription-memoire.test.ts` dans `apps/api` → échec (`last` absent).
- [ ] **Step 3 :** écrire `pastChoices`, `pickLast`, et brancher la route `choices`.
- [ ] **Step 4 :** même commande → vert ; puis `npx vitest run test/discord.test.ts test/sans-compte.test.ts` → vert.
- [ ] **Step 5 :** commit « Bot : la route choices renvoie le dernier choix d'inscription ».

### Task 2 : le bot inscrit en un clic

**Files:**
- Modify : `apps/bot/src/api.ts` (types), `apps/bot/src/flow.ts`, `apps/bot/src/main.ts` (`apply`),
  `apps/bot/src/i18n/en.json`
- Test : `apps/bot/test/bot.test.ts` (partie du parcours), `apps/bot/test/anglais.test.ts`

**Interfaces:**
- Consumes : `last` de la tâche 1.
- Produces :
  - `api.ts` : `export interface LastChoice { characterId: string | null; cls: string; spec: string }` ; `Choices` gagne
    `last?: LastChoice | null` dans les deux modes.
  - `flow.ts` : `Step` d'inscription = `{ kind: "signup"; body: SignupBody; label: string; again?: true }` ;
    `confirmation(raidId, status, label, url, ui = "fr", again = false)`.
  - Règle de `onStatus` (sans `force`), dans l'ordre : choix déjà fait pour ce raid → comme aujourd'hui ; `absent` →
    comme aujourd'hui ; `c.last` utilisable (membre : son perso est dans `c.characters` ; sans compte : `cls` et `spec`)
    → `signup` avec `again: true`, `spec` omise si vide ; sinon le menu.
  - Textes : « ✅ C'est noté : {status} avec {who}, comme la dernière fois. » / « ✅ Got it: {status} with {who}, like
    last time. »

- [ ] **Step 1 : tests qui échouent** (`bot.test.ts`) :
  ```ts
  it("nouveau raid : un clic reprend le dernier choix", () => {
    const c = { ...member(null), last: { characterId: CHAR, cls: "Druid", spec: "Feral Bear" } };
    expect(onStatus(RAID, "present", c)).toEqual({ kind: "signup", again: true, body: { status: "present", characterId: CHAR, spec: "Feral Bear" }, label: "Perso0 (Feral Bear)" });
    expect(onStatus(RAID, "alt", c)).toMatchObject({ kind: "signup", again: true, body: { status: "alt", characterId: CHAR } });
    expect(onStatus(RAID, "absent", c)).toEqual({ kind: "signup", body: { status: "absent", characterId: null }, label: "" });
    expect(onStatus(RAID, "present", c, true).kind).toBe("reply");
    expect(onStatus(RAID, "present", { ...member(null), last: { characterId: "inconnu", cls: "Druid", spec: "Feral Bear" } }).kind).toBe("reply");
    expect(onStatus(RAID, "present", { ...member(null), last: null }).kind).toBe("reply");
  });
  it("sans compte : un clic reprend la classe et la spé", () => {
    const g: Choices = { mode: "guest", linked: false, current: null, last: { characterId: null, cls: "Priest", spec: "Shadow" } };
    expect(onStatus(RAID, "late", g)).toEqual({ kind: "signup", again: true, body: { status: "late", cls: "Priest", spec: "Shadow" }, label: "Shadow Priest" });
    expect(onStatus(RAID, "absent", g)).toEqual({ kind: "signup", body: { status: "absent" }, label: "" });
  });
  it("confirmation « comme la dernière fois »", () => {
    expect(confirmation(RAID, "present", "Perso0 (Feral Bear)", "https://x.test", "fr", true).content)
      .toBe("✅ C'est noté : **Présent** avec Perso0 (Feral Bear), comme la dernière fois.");
    expect(confirmation(RAID, "present", "Perso0 (Feral Bear)", "https://x.test", "en", true).content)
      .toBe("✅ Got it: **Present** with Perso0 (Feral Bear), like last time.");
  });
  ```
  Le test existant « déjà inscrit avec un perso » reste tel quel (pas de `again`).
- [ ] **Step 2 :** `npx vitest run test/bot.test.ts` dans `apps/bot` → échec.
- [ ] **Step 3 :** types, `onStatus`, `confirmation`, `apply` (passe `step.again`), `en.json`.
- [ ] **Step 4 :** `npx vitest run` dans `apps/bot` → vert ; `node scripts/i18n-check.mjs` → vert.
- [ ] **Step 5 :** commit « Bot : un clic inscrit avec le dernier choix, « comme la dernière fois » ».

### Task 3 : Nouveauté, documents, vérification, livraison

**Files:**
- Modify : `apps/web/src/news.ts` (n°101 en tête), `apps/web/src/i18n/en.json`
- Create : `docs/superpowers/specs/2026-12-21-inscription-memoire-design.md` (copie de la conception du projet)

- [ ] **Step 1 :** Nouveauté n°101, `date: "2026-12-21"`, `kind: "bot"`, titre « Discord : inscrit en un clic, comme la
  dernière fois », texte pour les joueurs (un clic, dernier raid du même nom sinon dernier de la guilde, « Changer de
  perso / spé » pour corriger, sans compte aussi) ; anglais.
- [ ] **Step 2 :** `node scripts/i18n-check.mjs`, `npm run typecheck`, `npm test` (game-data, API, bot, web), `npm run build` → verts.
- [ ] **Step 3 :** commit, `git -c push.negotiate=true push -u origin claude/inscription-memoire`.
- [ ] **Step 4 :** registre `claude/patchs-en-attente.md` (livré, tête de branche, tests) et entrée du parcours.
