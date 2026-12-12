# Roster Companion sous Linux — design

Date : 12/12/2026. Appli : `apps/companion` (Tauri 2, cœur Rust `rc-core` + interface React), aujourd'hui en 0.3.3, Windows seul.

## Intention

Flo veut une version Linux de Roster Companion pour PC (pas spécialement pour la Steam Deck) et **des mises à jour liées** : un seul code, un seul numéro de version. Chaque tag `companion-v<version>` publie Windows et Linux ensemble, et chaque appli installée se met ensuite à jour toute seule par son bandeau, comme aujourd'hui sous Windows.

## Objectifs

- L'appli Linux fait tout ce que fait l'appli Windows : appairage par code, envoi automatique jeu → site, données du site déposées pour l'addon (`ForeverRoster_Data` et ses copies), jeu lancé détecté, icône près de l'horloge, démarrage avec la session (« Avec la session » / « Avec le jeu » / « À la main »), notifications, mises à jour automatiques.
- Une seule Release par tag, avec le `.exe` et l'AppImage ; `latest.json` liste les deux systèmes.
- **Aucune version ne prend d'avance** : si la construction Windows ou Linux échoue, la Release n'est pas créée.
- Les textes de l'appli ne parlent plus de Windows quand ils tournent ailleurs.

## Non-objectifs

- Le mode Jeu de la Steam Deck (pas d'icône ni de démarrage automatique là-bas) : rien de spécial. En mode Bureau, la Deck est un PC Linux comme un autre.
- Paquets `.deb`, `.rpm`, Flatpak, Snap ; macOS ; processeurs ARM.
- Traduire l'appli (elle reste en français, comme sous Windows).

## Anti-objectifs (échec même si ça « marche »)

- Une Release qui ne contient qu'un des deux systèmes, ou deux numéros de version différents.
- Un changement de comportement ou une régression de l'appli Windows (y compris les réglages déjà enregistrés).
- Un jeton lisible par d'autres utilisateurs du PC, ou écrit dans le journal.
- Une appli Linux qu'il faut relier au site après chaque redémarrage.

## Contraintes

- Le cœur est déjà portable (lecture Lua, écriture des données, surveillance `notify`) ; seuls quelques endroits sont propres à Windows.
- WoW tourne sous Wine ou Proton : le processus visible est celui de Wine, et les chemins vus par le jeu sont des chemins Windows (`C:\…`, `Z:\home\…`).
- Le système de fichiers Linux distingue les majuscules ; Wine, non.
- L'updater de Tauri ne met à jour sous Linux que les AppImage.
- La signature de l'updater (clé `40F7CF3E0E39DACB`, secrets `TAURI_SIGNING_PRIVATE_KEY` / `_PASSWORD`) reste la même pour les deux systèmes.
- Réglages déjà enregistrés : la valeur `startup: "windows"` du fichier d'état reste lue telle quelle (seul son libellé change).

## Approches envisagées

1. **AppImage seule** — retenue (choix de Flo). Un fichier pour toutes les distributions ; l'updater de Tauri sait le remplacer ; une seule Release porte le `.exe` et l'AppImage. Défaut : le rendre exécutable une fois.
2. **AppImage + `.deb`** — écartée : le `.deb` ne se met pas à jour par l'updater, ses utilisateurs devraient réinstaller à chaque version (casse les mises à jour liées).
3. **Flatpak** — écartée : Tauri ne sait ni le construire ni le mettre à jour.

## Décisions de Flo

- AppImage seule (x86_64).
- Jeton : coffre du bureau (Secret Service : GNOME Trousseau, KWallet). **Sans coffre : fichier privé** (droits 600) dans le dossier de données de l'appli (`~/.local/share/fr.sleyvazh.rostercompanion/`).
- Windows et Linux publiés ensemble par le même tag.

## Le design

### 1. Trouver le jeu (`core/src/wow.rs`, `candidate_roots`)
Sous Linux, en plus du dossier choisi à la main (déjà possible), chercher un dossier `World of Warcraft` (racine contenant des dossiers `_forever_`, `_retail_`…) dans :
- `~/Games/*/drive_c/Program Files (x86)/World of Warcraft` et `…/Program Files/…` (Lutris, dont `~/Games/battlenet`) ;
- `~/.wine/drive_c/…` ;
- `~/.local/share/Steam/steamapps/compatdata/*/pfx/drive_c/…` et l'équivalent du Steam Flatpak (`~/.var/app/com.valvesoftware.Steam/.local/share/Steam/…`) — Proton, NonSteamLaunchers compris ;
- `~/.var/app/com.usebottles.bottles/data/bottles/bottles/*/drive_c/…` (Bottles) ;
- `~/Games/World of Warcraft`, `~/games/World of Warcraft`.
Une seule étoile par chemin (pas de recherche récursive dans tout le dossier personnel).

### 2. Majuscules
Pour lire, trouver `Interface/AddOns`, `WTF/Account`, `SavedVariables` et `ForeverRoster.lua` sans tenir compte des majuscules (Wine accepte `interface/addons`). Pour créer, garder la casse habituelle. Sous Windows, rien ne change.

### 3. Jeu lancé (`src-tauri/src/runner.rs`, `is_inside`)
Sous Linux, un processus est « le jeu de ce dossier » si l'un de ses arguments (ou son nom) est un exécutable `Wow*.exe`, et que son chemin Windows est dans le dossier du jeu traduit en chemins Windows : `Z:\` + chemin Unix, et, pour un dossier sous `…/drive_c/`, `C:\` + la suite. En secours : le dossier courant du processus est dans le dossier du jeu. La comparaison Windows actuelle ne change pas.

### 4. Jeton (`src-tauri/src/secrets.rs`)
Linux : `keyring` avec le Secret Service à la place du trousseau du noyau (qui s'efface au redémarrage). Si le coffre ne répond pas : fichier `token` dans le dossier de données, créé avec les droits 600 (dossier 700), écrit de façon atomique, jamais journalisé. Effacé à la déliaison ou quand le site refuse le jeton. Le journal indique seulement « coffre du bureau » ou « fichier privé ». Windows et macOS : inchangés.

### 5. Heure locale (`src-tauri/src/ui.rs`, `local_offset_s`)
Aujourd'hui 0 hors Windows : l'infobulle afficherait l'heure UTC. Sous Linux, décalage réel (heure d'été comprise) via `localtime_r`.

### 6. Démarrage avec la session
Le plugin `autostart` écrit `~/.config/autostart/*.desktop`. Pour une AppImage, l'entrée doit lancer le fichier AppImage lui-même (variable `APPIMAGE`), pas le dossier monté temporairement : à vérifier, corriger si besoin. Une AppImage déplacée : l'entrée est réécrite au lancement suivant (réglage réappliqué au démarrage, comme aujourd'hui).

### 7. Icône près de l'horloge
Comme sous Windows. Sur un bureau GNOME sans extension AppIndicator, l'icône n'apparaît pas : relancer l'appli rouvre la fenêtre (instance unique, déjà en place). Le README le dit.

### 8. Textes de l'appli
Selon le système : « Avec Windows » → « Avec la session » sous Linux ; « Notifications Windows » → « Notifications » ; « Démarre avec Windows » → « Démarre avec la session » ; message d'updater « pas d'installateur Windows dans cette version » → « pas de version pour ce système dans cette mise à jour ». Sous Windows, les textes restent ceux d'aujourd'hui.

### 9. Mises à jour liées (CI et Release)
- `.github/workflows/companion.yml` : nouveau job **linux** (Ubuntu 22.04, pour la compatibilité avec les distributions plus anciennes), en parallèle du job windows, après `core` : dépendances WebKitGTK 4.1 / AppIndicator, `npm ci`, `tauri build --bundles appimage` (signé sur un tag, comme le `.exe`), artefact `roster-companion-linux`, puis `clippy --workspace -D warnings` (le code de la fenêtre est enfin compilé sous Linux en CI).
- Le job **release** attend **windows et linux** : si l'un échoue, pas de Release.
- `scripts/companion-release.mjs` : `latest.json` avec `windows-x86_64` (exe) et `linux-x86_64` (AppImage), chacun avec sa signature ; `SHA256SUMS.txt` des deux ; copies à nom fixe `Roster-Companion-setup.exe` et `Roster-Companion-x86_64.AppImage`.
- Version **0.4.0** (nouvelle plateforme), CHANGELOG.

### 10. Site (page Addon)
Encadré « Roster Companion · facultatif » : un second bouton « Linux (AppImage) » vers `releases/latest/download/Roster-Companion-x86_64.AppImage`, avec la commande `chmod +x` ; textes en français et en anglais. **Maquette avant de toucher à la page** (règle de Flo). Le texte « L'appli Windows fait la synchro… » devient neutre.

### 11. Documentation
README de l'appli (installation Linux, coffre, GNOME), `docs/operations.md` (Release à deux systèmes), `docs/architecture.md` si elle cite Windows comme seul système, doc du projet `claude/forever-roster-companion.md` et page du parcours des patchs.

## Calls de Claude (à vérifier par Flo)

- TLS sous Linux : rustls avec les certificats du système à la place d'OpenSSL (`native-tls` reste sous Windows), pour qu'une AppImage construite sur Ubuntu 22.04 ne dépende pas de la version d'OpenSSL de la distribution.
- Ubuntu 22.04 comme base de construction de l'AppImage.
- Liste des dossiers fouillés (section 1).
- Nom fixe `Roster-Companion-x86_64.AppImage`.
- Version 0.4.0.
- Une nouveauté sur le site (« Roster Companion existe aussi pour Linux »), au prochain numéro libre.

## Laissé au constructeur

- Les détails de la traduction des chemins Wine (section 3) et des tests qui la couvrent.
- La façon de rendre les textes dépendants du système (commande qui renvoie la plateforme, ou valeur dans l'état envoyé à l'interface).
- La vérification de l'AppImage sous Linux : lancement réel (Xvfb), appairage contre le site de test, jeu simulé lancé sous Wine (processus factice `Wow.exe`), mise à jour simulée.

## Livraison

Branche `claude/companion-linux` sur `Sleyvazh/forever-roster` (jamais `main`). Après l'application : tag `companion-v0.4.0` (PC Windows, PowerShell), qui publie les deux systèmes ; puis `bash scripts/deploy.sh` sur le serveur pour le bouton Linux du site, **après** la Release. La 0.3.3 Windows passe en 0.4.0 par son bandeau ; l'AppImage s'installe une première fois à la main.
