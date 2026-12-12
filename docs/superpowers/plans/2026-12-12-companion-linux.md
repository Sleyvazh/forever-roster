# Roster Companion sous Linux — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** Roster Companion 0.4.0 tourne sous Linux (AppImage x86_64) avec les mêmes fonctions que sous Windows, et chaque tag `companion-v…` publie Windows et Linux ensemble.

**Architecture :** Les écarts Linux restent cantonnés à quelques fonctions derrière `#[cfg(...)]` ou à des fonctions pures du cœur testables sous Linux (racines de jeu, casse des dossiers, chemins Wine, fichier de jeton). La CI gagne un job `linux` parallèle au job `windows` ; le job `release` attend les deux, et `companion-release.mjs` écrit un `latest.json` à deux plateformes.

**Tech Stack :** Rust 2024 (rc-core, Tauri 2), React 19 / TS, `sysinfo` 0.39, `keyring` 3.6, `reqwest` 0.13, GitHub Actions, Node 24.

**Spec :** `docs/superpowers/specs/2026-12-12-companion-linux-design.md`

## Global Constraints

- Windows ne change pas : textes, chemins, coffre (Gestionnaire d'identification), TLS `native-tls`, installateur NSIS, valeur `startup: "windows"` du fichier d'état.
- Une Release n'existe que si les deux builds réussissent ; un seul numéro de version : **0.4.0** dans `Cargo.toml` (workspace), `package.json`, `src-tauri/tauri.conf.json`, et section `## 0.4.0` du CHANGELOG.
- AppImage seule, x86_64, construite sur `ubuntu-22.04`. Nom fixe : `Roster-Companion-x86_64.AppImage`. Plateforme updater : `linux-x86_64`.
- Jeton : Secret Service, sinon fichier `token` (droits 600, dossier 700) dans `~/.local/share/fr.sleyvazh.rostercompanion/`. Jamais dans le journal (le journal dit seulement « coffre du bureau » ou « fichier privé »).
- TLS sous Linux : rustls + certificats du système ; `native-tls` reste sous Windows (et macOS).
- Textes français grammaticalement justes ; textes du site en français **et** anglais (`apps/web/src/i18n/en.json`, `node scripts/i18n-check.mjs`).
- **Maquette de la page Addon avant de la modifier**, validée par Flo (fenêtre de questions).
- Livraison sur la branche `claude/companion-linux`, jamais `main`. Toute commande donnée à Flo dit sur quelle machine elle tourne (PC Windows / PowerShell, serveur / bash).
- Avant de livrer : `git fetch` et partir du dernier `origin/main` (sessions en parallèle) ; numéro de nouveauté = le plus grand `n` de `apps/web/src/news.ts` à ce moment + 1.

## Review Focus

1. **Un dossier `World of Warcraft` trouvé deux fois** (racine fouillée + même dossier choisi à la main, ou lien symbolique) : une seule installation listée. → test `detect_sans_doublon_par_lien` (Task 1).
2. **Coffre du bureau qui répond mais refuse d'écrire** (KWallet fermé, refus de l'utilisateur) : le jeton part dans le fichier privé et l'appli reste reliée au redémarrage. → test `store_bascule_sur_le_fichier` (Task 3).
3. **Fichier de jeton existant avec de mauvais droits** (copié depuis une sauvegarde en 644) : relu, puis droits remis à 600. → test `droits_remis_a_600` (Task 3).
4. **Un autre programme Wine nommé `Wow.exe` dans un autre préfixe** (deux installations, une seule lancée) : seul le jeu de son dossier est vu lancé. → test `autre_prefixe_pas_le_meme_jeu` (Task 2).
5. **Un tag dont l'AppImage manque ou n'est pas signée** : `companion-release.mjs` échoue avec un message clair, aucune Release. → test `release_sans_appimage_echoue` (Task 6).

---

### Task 1 : trouver le jeu sous Linux, sans tenir compte des majuscules

**Files :**
- Modify : `apps/companion/core/src/wow.rs` (`candidate_roots`, `Install::addons_dir`, `Install::accounts`, `detect`)
- Test : module `tests` de `wow.rs`

**Interfaces :**
- Produces :
  - `pub fn linux_roots(home: &Path) -> Vec<PathBuf>` — racines candidates sous `home` (existantes ou non ; `candidate_roots` filtre avec `is_dir`). Motifs, une seule étoile par motif (lecture d'un seul niveau de dossier) :
    `Games/*/drive_c/Program Files (x86)/World of Warcraft`, `Games/*/drive_c/Program Files/World of Warcraft`, `.wine/drive_c/Program Files (x86)/World of Warcraft`, `.wine/drive_c/Program Files/World of Warcraft`, `.local/share/Steam/steamapps/compatdata/*/pfx/drive_c/Program Files (x86)/World of Warcraft` (et `Program Files`), `.var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps/compatdata/*/pfx/drive_c/Program Files (x86)/World of Warcraft` (et `Program Files`), `.var/app/com.usebottles.bottles/data/bottles/bottles/*/drive_c/Program Files (x86)/World of Warcraft` (et `Program Files`), `Games/World of Warcraft`, `games/World of Warcraft`.
  - `pub fn child_ci(parent: &Path, name: &str) -> PathBuf` — l'entrée de `parent` dont le nom égale `name` sans tenir compte des majuscules, sinon `parent.join(name)`. Sous Windows : `parent.join(name)` directement.
  - `candidate_roots()` sous Linux appelle `linux_roots` avec `$HOME`.
  - `addons_dir()` = `child_ci(child_ci(path, "Interface"), "AddOns")` ; `accounts()` utilise `child_ci` pour `WTF`, `Account`, `SavedVariables` et `ForeverRoster.lua`.
  - `detect()` dédoublonne sur le chemin canonique (`fs::canonicalize`, repli sur le chemin tel quel) en plus de la casse.

- [ ] **Step 1 : tests qui échouent**

```rust
#[test] fn racines_linux_lutris_proton_bottles() {
    // tempdir home avec Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/Interface,
    // .local/share/Steam/steamapps/compatdata/123/pfx/drive_c/Program Files (x86)/World of Warcraft/_retail_/WTF,
    // games/World of Warcraft/_forever_/WTF
    let roots: Vec<_> = linux_roots(home).into_iter().filter(|p| p.is_dir()).collect();
    assert_eq!(roots.len(), 3);
    assert!(roots.iter().any(|p| p.ends_with("Games/battlenet/drive_c/Program Files (x86)/World of Warcraft")));
}
#[test] fn dossiers_en_minuscules() {
    // _forever_/interface/addons et _forever_/wtf/account/COMPTE/savedvariables/ForeverRoster.lua
    let i = &scan_root(root)[0];
    assert!(i.addons_dir().ends_with("interface/addons"));
    assert!(i.accounts()[0].file.is_file());
}
#[test] fn detect_sans_doublon_par_lien() {
    // root réel + lien symbolique vers root passé en extra_roots, et root passé deux fois
    assert_eq!(detect(&[root.clone(), link, root]).iter().filter(|i| i.dir_name == "_forever_").count(), 1);
}
```
(`detect` appelle aussi `candidate_roots()` : les tests ne posent rien sous le vrai `$HOME`, ils comptent seulement le dossier `_forever_` de leur tempdir via son chemin.)

- [ ] **Step 2 :** `cargo test -p rc-core wow::` → les 3 tests échouent (fonctions absentes).
- [ ] **Step 3 :** implémenter `linux_roots`, `child_ci`, les changements de `candidate_roots`, `addons_dir`, `accounts`, `detect`.
- [ ] **Step 4 :** `cargo test -p rc-core` → tout passe (y compris les tests existants de `wow.rs`, `datafile.rs`, `sync.rs`).
- [ ] **Step 5 :** commit « Companion : jeu trouvé sous Linux (Lutris, Proton, Bottles), dossiers sans tenir compte des majuscules ».

### Task 2 : jeu lancé sous Wine

**Files :**
- Modify : `apps/companion/core/src/wow.rs` (nouvelles fonctions), `apps/companion/src-tauri/src/runner.rs` (étape 2 de `tick`)
- Test : module `tests` de `wow.rs`

**Interfaces :**
- Produces :
  - `pub fn wine_views(folder: &Path) -> Vec<String>` — le dossier vu par un programme Wine : `Z:` + chemin avec `\` (ex. `Z:\home\flo\Games\…\_forever_`) ; si le chemin contient un composant `drive_c`, en plus `C:\` + la suite (`C:\Program Files (x86)\World of Warcraft\_forever_`).
  - `pub fn is_game_process(name: &str, cmd: &[String], cwd: Option<&Path>, folder: &Path) -> bool` — vrai si `name` ou un élément de `cmd` se termine (sans casse) par un nom `wow*.exe`, et que ce chemin est dans l'une des `wine_views(folder)` (comparaison de `is_inside`, déjà insensible à la casse et aux séparateurs) ; en secours, vrai si `name`/`cmd` contient `wow*.exe` et que `cwd` est `folder` ou dedans.
- Consumes : `is_inside(exe, folder)` (existant).
- `runner.rs` : `refresh_processes_specifics` ajoute `with_cmd(UpdateKind::OnlyIfNotSet)` et `with_cwd(UpdateKind::OnlyIfNotSet)` sous Linux ; le test d'un processus devient `p.exe()` dans le dossier (inchangé, Windows) **ou**, sous Linux, `is_game_process(p.name(), p.cmd(), p.cwd(), &inst.path)` (conversion `OsString` → `String` avec `to_string_lossy`).

- [ ] **Step 1 : tests qui échouent**

```rust
#[test] fn vues_wine_z_et_c() {
    let v = wine_views(Path::new("/home/flo/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_"));
    assert!(v.contains(&r"Z:\home\flo\Games\battlenet\drive_c\Program Files (x86)\World of Warcraft\_forever_".to_string()));
    assert!(v.contains(&r"C:\Program Files (x86)\World of Warcraft\_forever_".to_string()));
}
#[test] fn jeu_lance_sous_wine() {
    let f = Path::new("/home/flo/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_");
    let cmd = vec![r"C:\Program Files (x86)\World of Warcraft\_forever_\Wow.exe".into(), "-launch".into()];
    assert!(is_game_process("Wow.exe", &cmd, None, f));
    let cmd = vec![r"Z:\home\deck\games\World of Warcraft\_forever_\Wow.exe".into()];
    assert!(is_game_process("wine64-preloader", &cmd, None, Path::new("/home/deck/games/World of Warcraft/_forever_")));
    assert!(is_game_process("Wow.exe", &[], Some(f), f)); // secours : dossier courant
}
#[test] fn autre_prefixe_pas_le_meme_jeu() {
    let f = Path::new("/home/flo/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_");
    let cmd = vec![r"C:\Program Files (x86)\World of Warcraft\_retail_\Wow.exe".into()];
    assert!(!is_game_process("Wow.exe", &cmd, Some(Path::new("/home/flo/autre")), f));
    assert!(!is_game_process("Battle.net.exe", &[], Some(f), f));
}
```
Note sur le cas `C:` d'un autre préfixe : deux préfixes donnent le même `C:\…\_forever_` ; c'est accepté (un seul Forever lancé à la fois en pratique) et documenté dans un commentaire.

- [ ] **Step 2 :** `cargo test -p rc-core wow::` → échoue.
- [ ] **Step 3 :** implémenter `wine_views`, `is_game_process`, puis l'étape 2 de `tick` dans `runner.rs`.
- [ ] **Step 4 :** `cargo test -p rc-core` passe ; `cargo build -p roster-companion` (Linux) compile.
- [ ] **Step 5 :** commit « Companion : jeu lancé sous Wine reconnu ».

### Task 3 : jeton sous Linux (coffre du bureau, sinon fichier privé)

**Files :**
- Modify : `apps/companion/src-tauri/src/secrets.rs`, `apps/companion/src-tauri/Cargo.toml` (keyring Linux : `sync-secret-service` + `crypto-rust` à la place de `linux-native`)
- Create : `apps/companion/src-tauri/src/token_file.rs` (Linux seulement, `#[cfg(unix)]` pour être testable)
- Test : module `tests` de `token_file.rs` et de `secrets.rs`

**Interfaces :**
- Produces (`token_file.rs`, sans dépendance à Tauri) :
  - `pub fn read(dir: &Path) -> Option<String>` — lit `dir/token`, remet les droits à 600 s'ils sont plus larges, renvoie le jeton s'il commence par `rc_`.
  - `pub fn write(dir: &Path, token: &str) -> std::io::Result<()>` — crée `dir` en 700 si besoin, écrit `token` via un fichier temporaire créé en 600 puis renommé.
  - `pub fn remove(dir: &Path)` — supprime `dir/token` (absent : rien).
- `secrets.rs` (Linux) : `load()` essaie le coffre puis le fichier ; `store()` essaie le coffre, et en cas d'échec écrit le fichier (et journalise « jeton rangé dans un fichier privé (coffre du bureau indisponible) ») ; si le coffre réussit, supprime un éventuel fichier ancien ; `clear()` efface les deux. Dossier : `dirs` de Tauri non accessible ici → `$XDG_DATA_HOME` sinon `$HOME/.local/share`, + `fr.sleyvazh.rostercompanion`. Pour tester sans coffre, la logique de bascule est une fonction `fn store_with(vault: impl FnOnce(&str) -> bool, dir: &Path, token: &str)` (et `load_with`).
- Windows / macOS : `secrets.rs` inchangé dans son comportement.

- [ ] **Step 1 : tests qui échouent**

```rust
#[test] fn ecrit_en_600_et_relit() { write(d, "rc_abc").unwrap(); assert_eq!(mode(d.join("token")), 0o600); assert_eq!(mode(d), 0o700); assert_eq!(read(d).as_deref(), Some("rc_abc")); }
#[test] fn droits_remis_a_600() { fs::write(d.join("token"), "rc_x").unwrap(); set_mode(.., 0o644); assert_eq!(read(d).as_deref(), Some("rc_x")); assert_eq!(mode(..), 0o600); }
#[test] fn jeton_invalide_ignore() { fs::write(d.join("token"), "pas un jeton").unwrap(); assert_eq!(read(d), None); }
#[test] fn store_bascule_sur_le_fichier() { store_with(|_| false, d, "rc_y"); assert_eq!(read(d).as_deref(), Some("rc_y")); }
#[test] fn coffre_ok_efface_le_fichier() { write(d, "rc_old").unwrap(); store_with(|_| true, d, "rc_new"); assert!(!d.join("token").exists()); }
```

- [ ] **Step 2 :** `cargo test -p roster-companion token_file secrets` → échoue.
- [ ] **Step 3 :** implémenter `token_file.rs`, puis `store_with` / `load_with` et le câblage Linux de `secrets.rs` ; changer les features de `keyring` pour Linux ; mettre à jour le commentaire d'en-tête (« coffre du système : Gestionnaire d'identification de Windows, Secret Service sous Linux, sinon fichier privé »).
- [ ] **Step 4 :** tests passent ; `cargo clippy -p roster-companion --all-targets -- -D warnings` (Linux) passe.
- [ ] **Step 5 :** commit « Companion : jeton sous Linux dans le coffre du bureau, sinon dans un fichier privé ».

### Task 4 : heure locale, démarrage avec la session, textes selon le système

**Files :**
- Modify : `apps/companion/src-tauri/src/ui.rs` (`local_offset_s`), `src-tauri/src/lib.rs` (`apply_autostart`, message du journal), `src-tauri/src/update.rs` (`explain`, notification, commentaire de fin), `src-tauri/src/notify.rs` (en-tête), `src/Setup.tsx`, `src/Options.tsx`, `src-tauri/Cargo.toml` (`libc` pour `cfg(unix)`)
- Test : `ui.rs` (test du décalage), vérification manuelle des textes (Task 8)

**Interfaces :**
- Produces : `src/platform.ts` avec `export function sessionWord(os: string): string` → `"Windows"` si `os === "windows"`, sinon `"la session"` ; utilisé par Setup (« Démarre avec Windows » / « Démarre avec la session ») et Options (« Avec Windows » / « Avec la session », texte d'aide « Démarre avec Windows mais… » / « Démarre avec la session mais… », « Notifications Windows » / « Notifications »). `UiStatus.os` existe déjà (`std::env::consts::OS`).
- `local_offset_s()` sous Unix : `localtime_r` sur l'heure courante, renvoie `tm_gmtoff`.
- `explain` : `TargetNotFound`/`TargetsNotFound` → « pas de version pour ce système dans cette mise à jour » hors Windows (Windows : texte actuel).
- `apply_autostart` : sous Linux, si la variable `APPIMAGE` est définie, vérifier que l'entrée `~/.config/autostart/Roster Companion.desktop` (nom écrit par le plugin, à confirmer en lisant `tauri-plugin-autostart` 2.7.0) lance ce fichier ; sinon la réécrire avec `Exec="<APPIMAGE>" --hidden`. Le journal dit « démarrage avec la session non réglé » hors Windows.

- [ ] **Step 1 : test qui échoue**

```rust
#[cfg(unix)] #[test] fn decalage_local_paris() {
    // SAFETY du test : TZ posé avant tout appel, test isolé
    unsafe { std::env::set_var("TZ", "Europe/Paris") };
    let o = local_offset_s();
    assert!(o == 3600 || o == 7200);
}
```
- [ ] **Step 2 :** `cargo test -p roster-companion decalage_local` → échoue (renvoie 0).
- [ ] **Step 3 :** implémenter `local_offset_s` Unix, `platform.ts` et les textes, `explain`, le contrôle de l'entrée autostart (lire d'abord le code du plugin dans `~/.cargo/registry` pour savoir s'il gère déjà `APPIMAGE` ; s'il le gère, ne rien ajouter et le noter dans le commit).
- [ ] **Step 4 :** `cargo test -p roster-companion`, `npx tsc --noEmit -p .` (dans `apps/companion`) passent ; `grep -rn "Windows" src/*.tsx` ne montre que les textes passés par `sessionWord`.
- [ ] **Step 5 :** commit « Companion : heure locale, démarrage et textes justes sous Linux ».

### Task 5 : construire l'AppImage (TLS, configuration Tauri, version 0.4.0)

**Files :**
- Modify : `apps/companion/core/Cargo.toml`, `src-tauri/Cargo.toml` (reqwest et updater : `native-tls` sous `cfg(not(target_os = "linux"))`, `rustls` + certificats du système sous Linux — via features par cible ou dépendance dupliquée sous `[target.'cfg(target_os = "linux")'.dependencies]`), `src-tauri/tauri.conf.json` (`bundle.targets: ["nsis", "appimage"]`, `bundle.linux.appimage` si utile, `version` 0.4.0), `Cargo.toml` (0.4.0), `package.json` et `package-lock.json` (0.4.0), `CHANGELOG.md` (section `## 0.4.0`), `src/demo.ts` si une version y figure.
- Test : build réel.

**Interfaces :**
- Produces : `npx tauri build --bundles appimage -- --locked` produit `target/release/bundle/appimage/Roster Companion_0.4.0_amd64.AppImage` (et `.AppImage.sig` avec `createUpdaterArtifacts`). Les jobs CI de la Task 6 lancent cette commande.
- CHANGELOG `## 0.4.0` (texte de la Release et du bandeau, en français) : Roster Companion existe pour Linux (AppImage, Lutris / Proton / Bottles / Wine trouvés tout seuls, coffre du bureau ou fichier privé), mises à jour Windows et Linux publiées ensemble ; rien ne change pour Windows.

- [ ] **Step 1 :** installer les dépendances de build Linux dans l'environnement (`libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf libssl-dev` si présent dans les dépôts) ; si le proxy refuse, le dire et compter sur la CI pour le build complet (le cœur et `cargo check` restent vérifiables).
- [ ] **Step 2 :** passer les dépendances TLS par cible ; `cargo tree -p roster-companion --target x86_64-unknown-linux-gnu -i openssl-sys` → aucun résultat attendu (« nothing to print » / erreur « package not found »). `cargo tree --target x86_64-pc-windows-msvc -i native-tls` → toujours présent.
- [ ] **Step 3 :** version 0.4.0 partout, CHANGELOG, `bundle.targets`. `node scripts/companion-release.mjs --check companion-v0.4.0` → « version 0.4.0 partout… ».
- [ ] **Step 4 :** `npx tauri build --bundles appimage -- --locked` (dans `apps/companion`) → l'AppImage existe ; `./"Roster Companion_0.4.0_amd64.AppImage" --appimage-extract-and-run --version` ou lancement sous `xvfb-run` → la fenêtre de démarrage s'ouvre (vérification complète en Task 8).
- [ ] **Step 5 :** commit « Companion 0.4.0 : AppImage pour Linux (rustls sous Linux) ».

### Task 6 : CI et Release à deux systèmes

**Files :**
- Modify : `.github/workflows/companion.yml`, `scripts/companion-release.mjs`
- Create : `scripts/companion-release.test.mjs` (test `node --test`, sans dépendance)

**Interfaces :**
- Consumes : noms produits par la Task 5 (`*_<version>_x64-setup.exe(.sig)`, `*_<version>_amd64.AppImage(.sig)`).
- `companion.yml` :
  - job `linux` : `runs-on: ubuntu-22.04`, `needs: core`, mêmes étapes que `windows` adaptées (apt des dépendances WebKitGTK 4.1 / AppIndicator / rsvg / patchelf, setup-node 24, cache `companion-linux-…`, `npm ci`, `rm -rf target/release/bundle`, build `--bundles appimage` non signé hors tag et signé sur tag avec `createUpdaterArtifacts`), artefact `roster-companion-linux` (`*.AppImage`, `*.AppImage.sig`), puis `cargo clippy --locked --workspace --all-targets -- -D warnings` et `cargo test --locked --workspace`.
  - job `release` : `needs: [windows, linux]` ; télécharge les deux artefacts dans `$RUNNER_TEMP/nsis` et `$RUNNER_TEMP/appimage`.
  - `node --test scripts/companion-release.test.mjs` ajouté au job `core`.
  - commentaire d'en-tête mis à jour (Windows et Linux).
- `companion-release.mjs` : nouvelles options `--dir-windows` et `--dir-linux` (`--dir` reste accepté comme alias de `--dir-windows` pour ne pas casser une relance d'un ancien run) ; les deux sont obligatoires avec `--tag`. Sortie : `Roster-Companion_<v>_x64-setup.exe`(+`.sig`), `Roster-Companion_<v>_x86_64.AppImage`(+`.sig`), copies fixes `Roster-Companion-setup.exe` et `Roster-Companion-x86_64.AppImage`, `latest.json` avec `platforms: { "windows-x86_64": {signature, url}, "linux-x86_64": {signature, url} }`, `SHA256SUMS.txt` des quatre fichiers, notes avec une ligne par système (Linux : « rends le fichier exécutable une fois : `chmod +x Roster-Companion-x86_64.AppImage` »).

- [ ] **Step 1 : tests qui échouent** (`scripts/companion-release.test.mjs`, lance le script avec `spawnSync` dans un dossier temporaire contenant des faux fichiers et des signatures minisign factices base64 de `"untrusted comment: …"` de plus de 100 caractères)

```js
test("latest.json liste Windows et Linux", () => { /* --tag companion-v<version courante> --dir-windows A --dir-linux B --out C */
  assert.deepEqual(Object.keys(latest.platforms).sort(), ["linux-x86_64", "windows-x86_64"]);
  assert.match(latest.platforms["linux-x86_64"].url, /Roster-Companion_\d+\.\d+\.\d+_x86_64\.AppImage$/);
  assert.ok(existsSync(join(out, "assets", "Roster-Companion-x86_64.AppImage")));
  assert.equal(readFileSync(join(out, "assets", "SHA256SUMS.txt"), "utf8").trim().split("\n").length, 4);
});
test("release_sans_appimage_echoue", () => { /* --dir-linux vide */ assert.notEqual(r.status, 0); assert.match(r.stderr, /AppImage/); });
test("AppImage non signée refusée", () => { /* pas de .sig */ assert.notEqual(r.status, 0); assert.match(r.stderr, /\.sig/); });
```
- [ ] **Step 2 :** `node --test scripts/companion-release.test.mjs` → échoue.
- [ ] **Step 3 :** implémenter le script, puis le workflow.
- [ ] **Step 4 :** `node --test scripts/companion-release.test.mjs` passe ; `npx --yes @action-validator/cli .github/workflows/companion.yml` ou, si indisponible, `python3 -c "import yaml,sys;yaml.safe_load(open('.github/workflows/companion.yml'))"` → pas d'erreur.
- [ ] **Step 5 :** commit « Companion : Windows et Linux construits et publiés ensemble ».

### Task 7 : page Addon du site (après maquette)

**Files :**
- Modify : `apps/web/src/pages/AddonPage.tsx`, sa feuille de style si besoin, `apps/web/src/i18n/en.json`, `apps/web/src/news.ts`, `e2e/parcours.spec.ts` (bouton Linux présent)

**Interfaces :**
- `COMPANION_LINUX_URL = "https://github.com/Sleyvazh/forever-roster/releases/latest/download/Roster-Companion-x86_64.AppImage"`.

- [ ] **Step 1 :** maquette HTML de l'encadré « Roster Companion · facultatif » (deux boutons Windows / Linux, ligne `chmod +x`, avertissement SmartScreen limité au bouton Windows, texte « L'appli fait la synchro toute seule… » neutre), au thème du site (bleu nuit + or, Marcellus SC / Geist), clair et sombre ; l'envoyer à Flo et **attendre sa validation par la fenêtre de questions**.
- [ ] **Step 2 :** adapter le test e2e (lien Linux présent avec la bonne adresse) → échoue.
- [ ] **Step 3 :** implémenter selon la maquette validée ; textes anglais dans `en.json` ; nouveauté `n` = dernier + 1 (`kind: "site"`, titre « Roster Companion existe aussi pour Linux »).
- [ ] **Step 4 :** `node scripts/i18n-check.mjs`, `npm run typecheck -w apps/web`, tests web, e2e du parcours → passent.
- [ ] **Step 5 :** commit « Site : Roster Companion pour Linux sur la page Addon ».

### Task 8 : documentation et vérification de bout en bout

**Files :**
- Modify : `apps/companion/README.md`, `docs/operations.md`, `docs/architecture.md` (si Windows y est présenté comme seul système), `SECURITY.md` si le stockage du jeton y est décrit
- Projet : `claude/forever-roster-companion.md`, `claude/parcours-des-patchs.html` (relus juste avant d'écrire)

- [ ] **Step 1 :** README : installation Linux (`chmod +x`, lancement), où va le jeton, GNOME sans AppIndicator (relancer l'appli rouvre la fenêtre), dossiers trouvés tout seuls ; operations.md : une Release = deux systèmes, ce qui bloque la Release.
- [ ] **Step 2 :** vérification réelle sous Linux (AppImage de la Task 5, `xvfb-run`) : fenêtre de démarrage, appairage contre le site de test (exemple `live_check` existant ou parcours manuel), dossier de jeu factice sous `~/Games/battlenet/drive_c/…` trouvé tout seul, faux processus `Wow.exe` (script lancé avec `exec -a` et un argument `C:\Program Files (x86)\World of Warcraft\_forever_\Wow.exe`) vu comme jeu lancé, envoi après écriture de la sauvegarde, jeton dans le fichier privé sans coffre (droits 600), entrée autostart qui pointe sur l'AppImage, textes « Avec la session ». Captures dans le dossier de sortie.
- [ ] **Step 3 :** `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, `node --test scripts/companion-release.test.mjs` → tout passe.
- [ ] **Step 4 :** commit docs ; `git fetch --depth=50 origin main`, rebase sur `origin/main` ; pousser `claude/companion-linux` (`-c push.negotiate=true`) ; mettre à jour les docs du projet.
- [ ] **Step 5 :** donner à Flo la mise en service : PC Windows (PowerShell) `git fetch` / fusion de la branche / `git push`, puis `git tag companion-v0.4.0` et `git push origin companion-v0.4.0` ; serveur (bash) `bash scripts/deploy.sh` **après** la Release.
