# Roster Companion

Appli de bureau (en option) qui fait la synchro entre l'addon Forever Roster et le site, sans copier-coller, pour Windows et Linux (0.4.0). Le copier-coller reste la voie par défaut.

- **Du jeu vers le site** : dès que le jeu écrit la sauvegarde de l'addon (`/reload`, déconnexion), l'appli la lit (sans l'exécuter) et envoie les persos, le relevé de chaque guilde (0.3.1, addon 1.6.2) et le bilan du chef de raid à `POST /api/sync/upload`. Un perso que le site ne connaît pas attend la réponse du joueur (« Créer la fiche » ou « Ignorer »).
- **Du site vers le jeu** : toutes les minutes pendant que le jeu tourne, sinon toutes les 5 minutes (1, 5 ou 15 au choix), `GET /api/sync/frg` avec ETag ; les données sont écrites dans l'addon `ForeverRoster_Data` (lu à la connexion) et dans 20 copies chargées à la demande (`ForeverRoster_Data1` à `20`) : l'addon 1.5 en charge une aux moments utiles (fenêtre, avant un raid, appel, entrée en raid) ou à la demande, sans `/reload`. Notification « nouveautés prêtes » en option (ce qui a changé : `core/src/frg.rs`).
- **Appairage** par code validé sur le site (aucun mot de passe dans l'appli) ; jeton de l'appareil dans le coffre du système (Gestionnaire d'identification de Windows ; sous Linux, Secret Service : GNOME Trousseau, KWallet), jamais dans le journal. Sous Linux sans coffre : fichier privé `~/.local/share/fr.sleyvazh.rostercompanion/token` (droits 600).

Formats : [docs/addon-format.md](../../docs/addon-format.md), section Roster Companion. Sécurité : [SECURITY.md](../../SECURITY.md).

## Organisation

```
apps/companion/
  core/          rc-core : tout ce qui se teste sans fenêtre (Rust)
    src/lua.rs       lecteur de SavedVariables (données seulement, profondeur bornée, jamais exécutées)
    src/outbox.rs    blocs à envoyer rangés par l'addon (ForeverRosterDB.outbox)
    src/datafile.rs  ForeverRoster_Data et ses copies (chaînes Lua échappées octet par octet, écriture atomique)
    src/frg.rs       ce qui a changé entre deux relevés (notification « nouveautés prêtes »)
    src/wow.rs       dossiers du jeu (.build.info, registre de Blizzard, disques ; sous Linux : Lutris, Wine, Proton, Bottles),
                     comptes, addon installé, jeu lancé sous Wine
    src/api.rs       client HTTP du site (TLS du système sous Windows, rustls sous Linux ; proxy du système ; HTTPS obligatoire
                     hors tests)
    src/sync.rs      moteur : file d'envoi, accusés, persos inconnus, nouvel essai progressif, relevé avec ETag
    src/state.rs     état et options (state.json, écrit de façon atomique ; un fichier abîmé est mis de côté)
    tests/roundtrip.rs  aller-retour avec l'addon simulé (addon/tests/wow_sim.lua, Lua 5.1)
    examples/live_check.rs  bout en bout contre un vrai site de test
  src-tauri/     l'appli (Tauri 2) : icône près de l'horloge, fenêtre, boucle de fond, commandes de l'interface
  src/           l'interface (React 19), avec un faux backend pour les aperçus (?ecran=…)
```

La boucle de fond (`src-tauri/src/runner.rs`) tourne toutes les 5 secondes et dès qu'une sauvegarde de l'addon change (surveillance du dossier `SavedVariables`) : dossiers du jeu relus chaque minute, jeu lancé ou non, puis envoi, relevé si dû, écriture de `ForeverRoster_Data` si son contenu a changé (ou toutes les 12 h). Rien n'est envoyé ni écrit avant la fin de l'installation (« Installer et terminer »). Une passe travaille sur une copie de l'état puis la réinscrit : toute autre modification de l'état de synchro passe par le même verrou, et « Synchroniser maintenant » est une demande que la passe suivante prend (l'en-tête de `runner.rs` explique).

## 0.3.0

Ce qui change pour toi (fiabilité) :

- **Un bloc que le site refuse n'est plus renvoyé en boucle.** Un perso ou un bilan resté sans réponse du site (export illisible, lot trop gros…) attend avant d'être renvoyé (30 s, 1 min, 2… jusqu'à 15 min) et la raison s'affiche dans « Vers le site », avec l'heure du prochain essai. Les envois sont découpés par 50 persos (limite du site). « Dernier envoi » n'avance que quand le site a reçu quelque chose.
- **Sauvegarde illisible :** l'appli ne la relit plus toutes les 5 secondes. Une sauvegarde en cours d'écriture est relue au passage suivant sans rien dire ; une sauvegarde vraiment abîmée est signalée une fois (« Elle sera relue quand le jeu la réécrira ») et relue dès que le jeu l'écrit de nouveau. Avec plusieurs comptes WoW, la boîte Addon montre une ligne par compte (dernière sauvegarde lue, erreur éventuelle).
- **« Synchroniser maintenant », « Ne plus ignorer », « Créer la fiche » ne sont plus perdus** quand une synchro est en cours : le bouton dit « En attente de la synchro en cours… » et la demande est prise juste après.
- **Moins de fausses alertes :** un `Data.lua` verrouillé un instant par le jeu est simplement réessayé 5 s plus tard (erreur seulement après trois échecs de suite, effacée dès que l'écriture réussit). Si WoW se ferme sans avoir écrit sa sauvegarde (plantage), la boîte Addon le dit : ce qui a été fait en jeu partira à la prochaine déconnexion normale. « Jusqu'à demain » (pause) se termine à 6 h, heure du PC.
- Plusieurs dossiers du même jeu : `_forever_` / `_retail_` sont préférés aux dossiers bêta et PTR tant que tu n'en as pas choisi un (0.3.2 : Forever est le produit `wowf` du launcher, dans `_forever_`).

## Tests

```bash
cd apps/companion
cargo test -p rc-core            # cœur + aller-retour avec l'addon (lua5.1 requis sur la CI)
cargo clippy --workspace --all-targets -- -D warnings
npm ci && npx tsc --noEmit -p .  # interface
npm run dev                      # aperçus sans Tauri : http://localhost:1420/?ecran=principal (appairage, dossiers, probleme, inconnus, maj, options, journal)
```

Bout en bout contre le site de test (`node e2e/start.mjs` à la racine) : `RC_SITE=http://localhost:4173 RC_RAID=<id d'un raid> RC_GROUP=<nom du groupe> cargo run -p rc-core --example live_check`, puis valider le code affiché sur le site.

En version de développement, `ROSTER_COMPANION_FOREVER` et `ROSTER_COMPANION_RETAIL` changent l'adresse des sites (ignorées dans la version publiée).

## Installateur Windows

La CI (`.github/workflows/companion.yml`) construit l'installateur sur Windows à chaque changement de `apps/companion` ou de l'addon : onglet **Actions** du dépôt, run « Roster Companion », section **Artifacts**, `roster-companion-windows` (zip contenant `Roster Companion_x.y.z_x64-setup.exe`). Installation pour l'utilisateur seulement (pas besoin d'être administrateur), WebView2 installé si besoin. Pendant la bêta, l'installateur n'est pas signé : Windows SmartScreen affiche « Windows a protégé votre ordinateur » → « Informations complémentaires » → « Exécuter quand même ».

Construire sur son PC (Windows) :

1. [Rust](https://rustup.rs) (toolchain MSVC) et les **Build Tools de Visual Studio** (charge de travail « Développement Desktop en C++ ») ;
2. Node 24 ;
3. dans `apps\companion` : `npm ci`, puis `npx tauri build --bundles nsis` ; l'installateur est dans `target\release\bundle\nsis\`.

Pour développer avec l'appli réelle : `npx tauri dev` (interface rechargée à chaud, journal dans `%LOCALAPPDATA%\fr.sleyvazh.rostercompanion\logs`, état dans `%APPDATA%\fr.sleyvazh.rostercompanion\state.json`).

## AppImage Linux

La même CI construit l'AppImage sur Ubuntu 22.04 (job `linux`, artefact `roster-companion-linux` : `Roster Companion_x.y.z_amd64.AppImage`). Un seul fichier, pour toutes les distributions x86_64 récentes (Ubuntu, Debian, Fedora, Arch, Mint, SteamOS en mode Bureau…) :

```bash
chmod +x Roster-Companion-x86_64.AppImage   # une fois
./Roster-Companion-x86_64.AppImage
```

- **Jeu trouvé tout seul** sous Linux (`core/src/wow.rs`, `linux_roots`) : `~/Games/*/drive_c/Program Files (x86)/World of Warcraft` (Lutris, dont `~/Games/battlenet`), `~/.wine/drive_c/…`, préfixes Proton de Steam (`~/.local/share/Steam/steamapps/compatdata/*/pfx/drive_c/…`, Steam Flatpak compris, NonSteamLaunchers aussi), Bottles (`~/.var/app/com.usebottles.bottles/data/bottles/bottles/*/drive_c/…`), `~/Games/World of Warcraft` et `~/games/World of Warcraft`. Ailleurs : Options › Dossier du jeu › Changer. Les dossiers `Interface`, `AddOns`, `WTF`… sont trouvés sans tenir compte des majuscules (Wine les accepte en minuscules).
- **Jeu lancé** : sous Wine, le processus visible est celui de Wine ; l'appli lit sa ligne de commande (`C:\…\_forever_\Wow.exe` ou `Z:\home\…\Wow.exe`) et, en secours, son dossier courant (`is_game_process`).
- **Jeton** : Secret Service (GNOME Trousseau, KWallet) ; sans coffre qui réponde (bureau léger, i3…) : fichier privé `~/.local/share/fr.sleyvazh.rostercompanion/token` (droits 600, dossier 700). Le journal dit seulement où il est rangé.
- **Icône près de l'horloge** : sur un GNOME sans l'extension AppIndicator (Fedora, GNOME « pur »), l'icône n'apparaît pas ; relancer l'AppImage rouvre la fenêtre (une seule instance).
- **Démarrage avec la session** : entrée `~/.config/autostart/Roster Companion.desktop`, qui lance le fichier AppImage lui-même (chemin entre guillemets s'il contient des espaces). Une AppImage déplacée : l'entrée est réécrite au lancement suivant.
- Journal dans `~/.local/share/fr.sleyvazh.rostercompanion/logs`, état dans `~/.config/fr.sleyvazh.rostercompanion/state.json`.

Construire sous Linux : Rust, Node 24, et `sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf` (Debian/Ubuntu) ; dans `apps/companion` : `npm ci`, puis `npx tauri build --bundles appimage` (AppImage dans `target/release/bundle/appimage/`).

## Mises à jour

L'appli se met à jour depuis les GitHub Releases du dépôt (`src-tauri/src/update.rs`, plugin `tauri-plugin-updater`, bandeau et bloc des options dans `src/Update.tsx`) : 20 s après le démarrage (installation terminée) puis une fois par jour, elle lit `latest.json` de la dernière Release (`tauri.conf.json`, `plugins > updater`) ; rien n'est envoyé, seul GitHub est contacté (`github.com` et son stockage de fichiers `objects.githubusercontent.com`). Version plus récente : notification (si activées) et bandeau « Version X disponible — Installer » ; l'installateur n'est téléchargé que sur un clic, vérifié avec la clé publique de signature (`plugins > updater > pubkey`) avant d'être lancé, jamais pendant que le jeu tourne ni pendant une synchro ; « Plus tard » cache le bandeau jusqu'au prochain démarrage. Tant que la clé publique n'est pas dans `tauri.conf.json`, l'appli ne vérifie rien et le dit dans ses options.

Windows et Linux sortent ensemble : une Release porte l'installateur et l'AppImage, `latest.json` liste `windows-x86_64` et `linux-x86_64`, et si l'un des deux builds échoue, il n'y a pas de Release. Sous Linux, l'updater remplace le fichier AppImage puis relance l'appli.

Publier : version dans `Cargo.toml`, `src-tauri/tauri.conf.json` et `package.json`, section `## <version>` dans `CHANGELOG.md`, puis tag `companion-v<version>` : la CI signe l'installateur et l'AppImage (secrets `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, clé privée générée sur le PC de Flo) et crée la Release avec `scripts/companion-release.mjs`. Le build local (`npx tauri build --bundles nsis`) ne signe rien et n'a pas besoin des secrets. Clés, secrets, vérifications : [docs/operations.md](../../docs/operations.md), « Mises à jour de Roster Companion ». Aperçu du bandeau sans Tauri : `http://localhost:1420/?ecran=maj`.
