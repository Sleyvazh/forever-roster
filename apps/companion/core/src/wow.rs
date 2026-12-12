//! Installations de WoW sur le PC : dossiers de jeu (`_forever_`, `_classic_beta_`, `_retail_`…), produit et version
//! (fichier `.build.info` du launcher, sinon `.flavor.info` du dossier), comptes de `WTF`, addons installés, et jeu
//! lancé ou non.
//!
//! Forever : produit `wowf`, dossier `_forever_` (jeu de sortie, vu à la préinstallation du 2/11) ; la bêta était
//! `wow_classic_beta` en version 1.60 (`_classic_beta_`).
//! Retail : produit `wow` (et ses PTR / bêtas).

use std::fs;
use std::path::{Path, PathBuf};

use crate::datafile::{MAIN_ADDON, data_addon_complete, toc_field};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Game {
    Forever,
    Retail,
}

impl Game {
    pub fn key(self) -> &'static str {
        match self {
            Game::Forever => "forever",
            Game::Retail => "retail",
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Game::Forever => "Forever",
            Game::Retail => "Retail",
        }
    }
}

/// Une ligne de `.build.info` (fichier texte du launcher, colonnes séparées par « | », en-tête « Nom!TYPE:taille »).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BuildInfoRow {
    pub product: String,
    pub version: String,
    pub active: bool,
}

pub fn parse_build_info(text: &str) -> Vec<BuildInfoRow> {
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let Some(head) = lines.next() else { return vec![] };
    let cols: Vec<String> = head.split('|').map(|c| c.split('!').next().unwrap_or("").trim().to_ascii_lowercase()).collect();
    let idx = |name: &str| cols.iter().position(|c| c == name);
    let (Some(ip), Some(iv)) = (idx("product"), idx("version")) else {
        return vec![];
    };
    let ia = idx("active");
    lines
        .filter_map(|l| {
            let f: Vec<&str> = l.split('|').collect();
            Some(BuildInfoRow {
                product: f.get(ip)?.trim().to_string(),
                version: f.get(iv)?.trim().to_string(),
                active: ia.and_then(|i| f.get(i)).is_none_or(|v| v.trim() != "0"),
            })
        })
        .filter(|r| !r.product.is_empty())
        .collect()
}

/// Dossier d'un produit du launcher : wow → _retail_, wowt → _ptr_, wowxptr → _xptr_, wowf → _forever_, wow_X → _X_.
pub fn folder_of_product(product: &str) -> String {
    match product {
        "wow" => "_retail_".into(),
        "wowf" => "_forever_".into(),
        "wowt" => "_ptr_".into(),
        "wowxptr" => "_xptr_".into(),
        p => format!("_{}_", p.strip_prefix("wow_").unwrap_or(p)),
    }
}

/// Jeu d'un produit et de sa version ; None : jeu que l'appli ne gère pas (Classic Era, MoP Classic…).
pub fn classify(product: &str, version: &str) -> Option<Game> {
    // Forever en jeu de sortie : produit à lui (wowf), quelle que soit la version
    if product.starts_with("wowf") {
        return Some(Game::Forever);
    }
    let mut v = version.split('.').map(|n| n.parse::<u32>().unwrap_or(0));
    let (major, minor) = (v.next().unwrap_or(0), v.next().unwrap_or(0));
    if product.starts_with("wow_classic") && major == 1 && minor >= 60 {
        return Some(Game::Forever);
    }
    if matches!(product, "wow" | "wowt" | "wowxptr" | "wow_beta") {
        return Some(Game::Retail);
    }
    None
}

/// Produit écrit par le launcher dans le dossier du jeu (`_forever_\.flavor.info` : « Product Flavor!STRING:0 » puis
/// « wowf ») : sert quand `.build.info` n'a pas de ligne pour ce dossier.
pub fn flavor_of(game_dir: &Path) -> Option<String> {
    let text = fs::read_to_string(game_dir.join(".flavor.info")).ok()?;
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let head = lines.next()?;
    if !head.to_ascii_lowercase().starts_with("product flavor") {
        return None;
    }
    lines
        .next()
        .filter(|p| p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
        .map(str::to_string)
}

/// Un dossier de jeu (`…\World of Warcraft\_forever_`).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Install {
    pub path: PathBuf,
    pub dir_name: String,
    pub product: Option<String>,
    pub version: Option<String>,
    pub game: Option<Game>,
    /// Bêta ou serveur de test (pas le jeu « normal »).
    pub test: bool,
}

impl Install {
    pub fn addons_dir(&self) -> PathBuf {
        child_ci(&child_ci(&self.path, "Interface"), "AddOns")
    }
    /// Rang de préférence quand plusieurs dossiers du même jeu existent : le jeu « normal » (`_forever_`,
    /// `_retail_`) avant une bêta (`_classic_beta_`, `_beta_`), avant un serveur de test (`_ptr_`, `_xptr_`).
    pub fn preference(&self) -> u8 {
        let name = self.dir_name.to_ascii_lowercase();
        let product = self.product.as_deref().unwrap_or("").to_ascii_lowercase();
        if name.contains("xptr") || product == "wowxptr" {
            3
        } else if name.contains("ptr") || product == "wowt" || product.contains("ptr") {
            2
        } else if name.contains("beta") || product.contains("beta") {
            1
        } else {
            0
        }
    }
    /// Version de l'addon Forever Roster installé (champ Version du .toc).
    pub fn addon_version(&self) -> Option<String> {
        let toc = fs::read_to_string(self.addons_dir().join(MAIN_ADDON).join(format!("{MAIN_ADDON}.toc"))).ok()?;
        toc_field(&toc, "Version")
    }
    /// ForeverRoster_Data et ses copies chargées à la demande sont tous en place.
    pub fn data_addon_installed(&self) -> bool {
        data_addon_complete(&self.addons_dir())
    }
    /// Sauvegardes de l'addon, une par compte WoW (`WTF\Account\<compte>\SavedVariables\ForeverRoster.lua`).
    /// Les dossiers de compte sans sauvegarde sont listés aussi : l'addon peut l'écrire plus tard.
    pub fn accounts(&self) -> Vec<Account> {
        let root = child_ci(&child_ci(&self.path, "WTF"), "Account");
        let Ok(rd) = fs::read_dir(&root) else { return vec![] };
        let mut out: Vec<Account> = rd
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                // « SavedVariables » à la racine de Account : réglages communs, pas un compte
                if name.eq_ignore_ascii_case("SavedVariables") {
                    return None;
                }
                let sv = child_ci(&e.path(), "SavedVariables");
                Some(Account {
                    file: child_ci(&sv, &format!("{MAIN_ADDON}.lua")),
                    dir: sv,
                    name,
                })
            })
            .collect();
        out.sort_by(|a, b| a.name.cmp(&b.name));
        out
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub name: String,
    /// Dossier SavedVariables (surveillé : le jeu y réécrit les fichiers en entier).
    pub dir: PathBuf,
    pub file: PathBuf,
}

/// Dossiers de jeu sous un dossier « World of Warcraft » (ou le dossier de jeu lui-même).
pub fn scan_root(root: &Path) -> Vec<Install> {
    // Dossier de jeu donné directement (…\_forever_) : on remonte à la racine
    if let Some(name) = root.file_name().and_then(|n| n.to_str())
        && is_game_dir_name(name)
        && let Some(parent) = root.parent()
    {
        return scan_root(parent).into_iter().filter(|i| i.dir_name == name).collect();
    }
    let rows = fs::read_to_string(root.join(".build.info")).map(|t| parse_build_info(&t)).unwrap_or_default();
    let Ok(rd) = fs::read_dir(root) else { return vec![] };
    let mut out: Vec<Install> = rd
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let dir_name = e.file_name().to_string_lossy().into_owned();
            if !is_game_dir_name(&dir_name) {
                return None;
            }
            let path = e.path();
            // Un vrai dossier de jeu a Interface ou WTF (sinon : reste d'une désinstallation)
            if !child_ci(&path, "Interface").is_dir() && !child_ci(&path, "WTF").is_dir() {
                return None;
            }
            let row = rows.iter().find(|r| folder_of_product(&r.product).eq_ignore_ascii_case(&dir_name));
            // Pas de ligne pour ce dossier (launcher d'une autre version, produit retiré) : produit du dossier
            let product = row.map(|r| r.product.clone()).or_else(|| flavor_of(&path));
            let version = row.map(|r| r.version.clone());
            let game = product.as_deref().and_then(|p| classify(p, version.as_deref().unwrap_or("")));
            let test = product
                .as_deref()
                .is_some_and(|p| p.contains("beta") || p.contains("ptr") || p == "wowt" || p == "wowxptr");
            Some(Install {
                path,
                dir_name,
                product,
                version,
                game,
                test,
            })
        })
        .collect();
    sort_by_preference(&mut out);
    out
}

/// Dossiers rangés par préférence (jeu normal, bêta, serveur de test), puis par nom.
pub fn sort_by_preference(installs: &mut [Install]) {
    installs.sort_by(|a, b| a.preference().cmp(&b.preference()).then_with(|| a.dir_name.cmp(&b.dir_name)));
}

/// Dossier à utiliser pour un jeu quand aucun n'est choisi : le premier par ordre de préférence.
pub fn preferred(installs: &[Install], game: Game) -> Option<&Install> {
    installs
        .iter()
        .filter(|i| i.game == Some(game))
        .min_by(|a, b| a.preference().cmp(&b.preference()).then_with(|| a.dir_name.cmp(&b.dir_name)))
}

fn is_game_dir_name(name: &str) -> bool {
    name.len() > 2 && name.starts_with('_') && name.ends_with('_') && name[1..name.len() - 1].chars().all(|c| c.is_ascii_lowercase() || c == '_')
}

/// Racines possibles : registre de Blizzard, puis emplacements habituels sur chaque disque.
pub fn candidate_roots() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    {
        use winreg::RegKey;
        use winreg::enums::HKEY_LOCAL_MACHINE;
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        for key in [
            r"SOFTWARE\WOW6432Node\Blizzard Entertainment\World of Warcraft",
            r"SOFTWARE\Blizzard Entertainment\World of Warcraft",
        ] {
            if let Ok(k) = hklm.open_subkey(key)
                && let Ok(p) = k.get_value::<String, _>("InstallPath")
            {
                // InstallPath pointe sur un dossier de jeu (…\_retail_\) : sa racine nous intéresse
                let p = PathBuf::from(p.trim_end_matches(['\\', '/']));
                let root = match p.file_name().and_then(|n| n.to_str()) {
                    Some(n) if is_game_dir_name(n) => p.parent().map(Path::to_path_buf).unwrap_or(p),
                    _ => p,
                };
                out.push(root);
            }
        }
        for drive in b'C'..=b'Z' {
            let d = format!("{}:\\", drive as char);
            if !Path::new(&d).exists() {
                continue;
            }
            for sub in [
                "Program Files (x86)\\World of Warcraft",
                "Program Files\\World of Warcraft",
                "World of Warcraft",
                "Games\\World of Warcraft",
                "Jeux\\World of Warcraft",
                "Battle.net\\World of Warcraft",
                "Blizzard\\World of Warcraft",
            ] {
                out.push(PathBuf::from(format!("{d}{sub}")));
            }
        }
    }
    #[cfg(target_os = "linux")]
    if let Some(home) = std::env::var_os("HOME").filter(|h| !h.is_empty()) {
        out.extend(linux_roots(Path::new(&home)));
    }
    let mut seen = std::collections::HashSet::new();
    // Casse ignorée seulement sous Windows : sous Linux, ~/Games et ~/games sont deux dossiers
    out.retain(|p| {
        let key = p.to_string_lossy().into_owned();
        p.is_dir() && seen.insert(if cfg!(windows) { key.to_lowercase() } else { key })
    });
    out
}

/// Racines possibles sous Linux, dans le dossier personnel : WoW sous Wine (Lutris, `~/.wine`), Proton (Steam, aussi
/// en Flatpak, NonSteamLaunchers compris), Bottles, ou dossier posé à la main. Une seule étoile par motif : un seul
/// niveau de dossier lu, jamais de recherche dans tout le dossier personnel. Rendues telles quelles (existantes ou
/// non) : `candidate_roots` garde celles qui existent.
pub fn linux_roots(home: &Path) -> Vec<PathBuf> {
    const PREFIXES: [&str; 5] = [
        "Games/*",
        ".wine",
        ".local/share/Steam/steamapps/compatdata/*/pfx",
        ".var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps/compatdata/*/pfx",
        ".var/app/com.usebottles.bottles/data/bottles/bottles/*",
    ];
    let mut out = Vec::new();
    for prefix in PREFIXES {
        let bases: Vec<PathBuf> = match prefix.split_once("/*") {
            Some((head, tail)) => {
                let Ok(rd) = fs::read_dir(home.join(head)) else { continue };
                let mut dirs: Vec<PathBuf> = rd
                    .flatten()
                    .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                    .map(|e| {
                        let p = e.path();
                        let tail = tail.trim_start_matches('/');
                        if tail.is_empty() { p } else { p.join(tail) }
                    })
                    .collect();
                dirs.sort();
                dirs
            }
            None => vec![home.join(prefix)],
        };
        for base in bases {
            for pf in ["Program Files (x86)", "Program Files"] {
                out.push(base.join("drive_c").join(pf).join("World of Warcraft"));
            }
        }
    }
    out.push(home.join("Games").join("World of Warcraft"));
    out.push(home.join("games").join("World of Warcraft"));
    out
}

/// Entrée `name` de `parent` sans tenir compte des majuscules (Wine accepte `interface/addons`, le système de
/// fichiers de Linux non) ; sinon `parent/name`, la casse habituelle pour créer. Windows : `parent/name` directement.
pub fn child_ci(parent: &Path, name: &str) -> PathBuf {
    #[cfg(not(windows))]
    {
        let exact = parent.join(name);
        if exact.exists() {
            return exact;
        }
        if let Ok(rd) = fs::read_dir(parent) {
            let mut found: Vec<PathBuf> = rd
                .flatten()
                .filter(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(name))
                .map(|e| e.path())
                .collect();
            found.sort();
            if let Some(p) = found.into_iter().next() {
                return p;
            }
        }
        exact
    }
    #[cfg(windows)]
    {
        parent.join(name)
    }
}

/// Toutes les installations trouvées (racines connues + dossiers ajoutés à la main), sans doublon.
pub fn detect(extra_roots: &[PathBuf]) -> Vec<Install> {
    detect_from(extra_roots, candidate_roots())
}

/// Installations de `first` (dossiers choisis à la main), puis de `then` (racines trouvées toutes seules). Un même
/// dossier trouvé par deux chemins (lien, jonction) n'est listé qu'une fois, sous le chemin choisi à la main : c'est
/// celui que les options enregistrent.
pub fn detect_from(first: &[PathBuf], then: Vec<PathBuf>) -> Vec<Install> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for r in first.iter().cloned().chain(then) {
        for i in scan_root(&r) {
            // Chemin réel (liens résolus) ; casse ignorée seulement sous Windows (Linux distingue Games et games)
            let key = fs::canonicalize(&i.path).unwrap_or_else(|_| i.path.clone()).to_string_lossy().into_owned();
            let key = if cfg!(windows) { key.to_lowercase() } else { key };
            if seen.insert(key) {
                out.push(i);
            }
        }
    }
    out
}

/// Le jeu tourne-t-il depuis ce dossier ? (un exécutable lancé dont le chemin est dans le dossier du jeu)
pub fn is_inside(exe: &Path, folder: &Path) -> bool {
    // Insensible à la casse et aux séparateurs ; préfixe des chemins longs de Windows (\\?\) ignoré
    let norm = |p: &Path| {
        p.to_string_lossy()
            .replace('/', "\\")
            .trim_start_matches("\\\\?\\")
            .trim_end_matches('\\')
            .to_lowercase()
    };
    let (e, f) = (norm(exe), norm(folder));
    e.len() > f.len() && e.starts_with(&f) && e.as_bytes()[f.len()] == b'\\'
}

/// Le dossier du jeu tel qu'un programme Wine le voit : `Z:\…` (toute l'arborescence de Linux) et, pour un dossier
/// sous `…/drive_c/`, `C:\…` (le disque C: du préfixe). Deux préfixes différents donnent le même `C:\…\_forever_` :
/// accepté, un seul Forever tourne à la fois en pratique.
pub fn wine_views(folder: &Path) -> Vec<String> {
    let unix = folder.to_string_lossy().trim_end_matches('/').to_string();
    let mut out = vec![format!("Z:{}", unix.replace('/', "\\"))];
    let parts: Vec<&str> = unix.split('/').collect();
    if let Some(i) = parts.iter().position(|p| *p == "drive_c") {
        out.push(format!("C:\\{}", parts[i + 1..].join("\\")));
    }
    out
}

/// Exécutable du jeu (`Wow.exe`, `WowClassic.exe`, `WowT.exe`…), sans tenir compte des majuscules ni du chemin.
fn is_wow_exe(s: &str) -> bool {
    let base = s.rsplit(['\\', '/']).next().unwrap_or(s).to_ascii_lowercase();
    base.starts_with("wow") && base.ends_with(".exe")
}

/// Sous Linux, ce processus est-il le jeu de ce dossier ? Le processus visible est celui de Wine : on regarde son nom
/// et sa ligne de commande (chemin Windows de `Wow*.exe`, comparé aux vues Wine du dossier), puis, en secours, son
/// dossier courant.
pub fn is_game_process(name: &str, cmd: &[String], cwd: Option<&Path>, folder: &Path) -> bool {
    // Dossier choisi par un lien : Wine et le système voient le vrai chemin
    let real = fs::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf());
    let folder = real.as_path();
    let views = wine_views(folder);
    let mut wow = is_wow_exe(name);
    for arg in cmd {
        if is_wow_exe(arg) {
            wow = true;
            if views.iter().any(|v| is_inside(Path::new(arg), Path::new(v))) {
                return true;
            }
        }
    }
    wow && cwd.is_some_and(|c| {
        let (c, f) = (c.to_string_lossy(), folder.to_string_lossy());
        let (c, f) = (c.trim_end_matches('/'), f.trim_end_matches('/'));
        c == f || c.starts_with(&format!("{f}/"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUILD_INFO: &str = "Branch!STRING:0|Active!DEC:1|Build Key!HEX:16|CDN Key!HEX:16|Install Key!HEX:16|IM Size!DEC:4|CDN Path!STRING:0|CDN Hosts!STRING:0|CDN Servers!STRING:0|Tags!STRING:0|Armadillo!STRING:0|Last Activated!STRING:0|Version!STRING:0|KeyRing!HEX:16|Product!STRING:0\n\
eu|1|aa|bb|cc||tpr/wow|eu.cdn|http://eu.cdn|Windows x86_64 EU? enUS speech?:Windows x86_64 EU? enUS text?|||1.60.1.70170|dd|wow_classic_beta\n\
eu|1|aa|bb|cc||tpr/wow|eu.cdn|http://eu.cdn|tags|||12.1.0.63000|dd|wow\n\
eu|1|aa|bb|cc||tpr/wow|eu.cdn|http://eu.cdn|tags|||1.15.7.61000|dd|wow_classic_era\n";

    #[test]
    fn lit_build_info() {
        let rows = parse_build_info(BUILD_INFO);
        assert_eq!(rows.len(), 3);
        assert_eq!(
            rows[0],
            BuildInfoRow {
                product: "wow_classic_beta".into(),
                version: "1.60.1.70170".into(),
                active: true
            }
        );
        assert!(parse_build_info("").is_empty());
        assert!(parse_build_info("Colonne!STRING:0\nx").is_empty());
    }

    #[test]
    fn produit_dossier_et_jeu() {
        assert_eq!(folder_of_product("wow"), "_retail_");
        assert_eq!(folder_of_product("wow_classic_beta"), "_classic_beta_");
        assert_eq!(folder_of_product("wowt"), "_ptr_");
        assert_eq!(folder_of_product("wowf"), "_forever_");
        assert_eq!(classify("wowf", "1.60.1.70707"), Some(Game::Forever));
        assert_eq!(classify("wowf", ""), Some(Game::Forever), "version inconnue (produit lu dans .flavor.info)");
        assert_eq!(classify("wow_classic_beta", "1.60.1.70170"), Some(Game::Forever));
        assert_eq!(classify("wow_classic", "1.60.2.71000"), Some(Game::Forever));
        assert_eq!(classify("wow_classic", "5.5.1.60000"), None);
        assert_eq!(classify("wow_classic_era", "1.15.7.61000"), None);
        assert_eq!(classify("wow", "12.1.0.63000"), Some(Game::Retail));
    }

    #[test]
    fn detecte_les_dossiers_et_les_comptes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("World of Warcraft");
        for d in [
            "_classic_beta_/Interface/AddOns/ForeverRoster",
            "_classic_beta_/WTF/Account/123#1/SavedVariables",
            "_classic_beta_/WTF/Account/SavedVariables",
            "_retail_/Interface",
            "_classic_era_/WTF",
            "_vide_",
            "Data",
        ] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        fs::write(root.join(".build.info"), BUILD_INFO).unwrap();
        fs::write(
            root.join("_classic_beta_/Interface/AddOns/ForeverRoster/ForeverRoster.toc"),
            "## Interface: 16001\n## Version: 1.3.1\n",
        )
        .unwrap();
        let all = scan_root(&root);
        let names: Vec<_> = all.iter().map(|i| (i.dir_name.as_str(), i.game)).collect();
        assert_eq!(
            names,
            vec![
                ("_classic_era_", None),
                ("_retail_", Some(Game::Retail)),
                ("_classic_beta_", Some(Game::Forever)),
            ],
            "le jeu normal avant la bêta"
        );
        let forever = preferred(&all, Game::Forever).unwrap();
        assert_eq!(forever.dir_name, "_classic_beta_");
        assert!(forever.test);
        assert_eq!(forever.version.as_deref(), Some("1.60.1.70170"));
        assert_eq!(forever.addon_version().as_deref(), Some("1.3.1"));
        assert!(!forever.data_addon_installed());
        let accounts = forever.accounts();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].name, "123#1");
        assert!(accounts[0].file.ends_with("SavedVariables/ForeverRoster.lua"));
        // Dossier de jeu donné directement
        let direct = scan_root(&root.join("_retail_"));
        assert_eq!(direct.len(), 1);
        assert_eq!(direct[0].game, Some(Game::Retail));
        assert_eq!(detect(&[root.clone(), root.join("_retail_")]).len(), 3);
    }

    /// `.build.info` relevé chez Flo à la préinstallation (2/11) : la ligne de la bêta a disparu, Forever est « wowf ».
    const BUILD_INFO_SORTIE: &str = "Branch!STRING:0|Active!DEC:1|Build Key!HEX:16|CDN Key!HEX:16|Install Key!HEX:16|IM Size!DEC:4|CDN Path!STRING:0|CDN Hosts!STRING:0|CDN Servers!STRING:0|Tags!STRING:0|Armadillo!STRING:0|Last Activated!STRING:0|Version!STRING:0|KeyRing!HEX:16|Product!STRING:0\n\
eu|1|aa|bb|cc||tpr/wow|eu.cdn|http://eu.cdn|tags|||12.1.5.70688|dd|wow\n\
eu|1|aa|bb|cc||tpr/wow|eu.cdn|http://eu.cdn|tags|||1.60.1.70707|dd|wowf\n";

    #[test]
    fn jeu_de_sortie_dans_forever() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("World of Warcraft");
        for d in [
            "_forever_/Interface/AddOns/ForeverRoster",
            "_classic_beta_/Interface/AddOns",
            "_classic_/WTF",
            "_retail_/Interface",
        ] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        fs::write(root.join(".build.info"), BUILD_INFO_SORTIE).unwrap();
        fs::write(root.join("_forever_/.flavor.info"), "Product Flavor!STRING:0\nwowf\n").unwrap();
        let all = scan_root(&root);
        let forever = preferred(&all, Game::Forever).expect("_forever_ reconnu");
        assert_eq!(forever.dir_name, "_forever_");
        assert_eq!(forever.product.as_deref(), Some("wowf"));
        assert_eq!(forever.version.as_deref(), Some("1.60.1.70707"));
        assert!(!forever.test);
        let beta = all.iter().find(|i| i.dir_name == "_classic_beta_").unwrap();
        assert_eq!(beta.game, None, "plus de ligne pour la bêta : dossier laissé de côté");
        let classic = all.iter().find(|i| i.dir_name == "_classic_").unwrap();
        assert_eq!(classic.game, None, "_classic_ (Mists Classic) n'est pas Forever");
        // Dossier « _forever_ » choisi à la main : c'est lui, pas un autre dossier de la racine
        let direct = scan_root(&root.join("_forever_"));
        assert_eq!(direct.len(), 1);
        assert_eq!(direct[0].game, Some(Game::Forever));
        // Sans ligne dans .build.info (autre launcher) : le produit du dossier suffit
        fs::write(root.join(".build.info"), "").unwrap();
        let all = scan_root(&root);
        let forever = preferred(&all, Game::Forever).expect("reconnu par .flavor.info");
        assert_eq!(
            (forever.dir_name.as_str(), forever.product.as_deref(), forever.version.as_deref()),
            ("_forever_", Some("wowf"), None)
        );
        assert_eq!(flavor_of(&root.join("_retail_")), None);
        fs::write(root.join("_forever_/.flavor.info"), "autre chose\nwowf\n").unwrap();
        assert_eq!(flavor_of(&root.join("_forever_")), None, "en-tête inconnu : ignoré");
    }

    #[test]
    fn plusieurs_dossiers_du_meme_jeu_le_normal_d_abord() {
        let inst = |dir_name: &str, product: &str, game: Game| Install {
            path: PathBuf::from(format!("C:/WoW/{dir_name}")),
            dir_name: dir_name.into(),
            product: Some(product.into()),
            version: None,
            game: Some(game),
            test: product.contains("beta") || product.contains("ptr") || product == "wowt" || product == "wowxptr",
        };
        let mut all = vec![
            inst("_classic_beta_", "wow_classic_beta", Game::Forever),
            inst("_forever_", "wowf", Game::Forever),
            inst("_ptr_", "wowt", Game::Retail),
            inst("_beta_", "wow_beta", Game::Retail),
            inst("_xptr_", "wowxptr", Game::Retail),
            inst("_retail_", "wow", Game::Retail),
        ];
        assert_eq!(preferred(&all, Game::Forever).unwrap().dir_name, "_forever_");
        assert_eq!(preferred(&all, Game::Retail).unwrap().dir_name, "_retail_");
        sort_by_preference(&mut all);
        let names: Vec<&str> = all.iter().map(|i| i.dir_name.as_str()).collect();
        assert_eq!(names, vec!["_forever_", "_retail_", "_beta_", "_classic_beta_", "_ptr_", "_xptr_"]);
        // Sans le jeu normal : la bêta avant le serveur de test
        all.retain(|i| i.dir_name != "_retail_");
        assert_eq!(preferred(&all, Game::Retail).unwrap().dir_name, "_beta_");
        all.retain(|i| i.dir_name != "_beta_");
        assert_eq!(preferred(&all, Game::Retail).unwrap().dir_name, "_ptr_");
        assert_eq!(preferred(&all, Game::Forever).unwrap().dir_name, "_forever_");
        // Dossier choisi à la main, sans produit connu : le nom suffit
        let mut unknown = inst("_classic_ptr_", "", Game::Forever);
        unknown.product = None;
        assert_eq!(unknown.preference(), 2);
    }

    #[test]
    fn jeu_lance_depuis_le_dossier() {
        let f = Path::new("C:\\Games\\World of Warcraft\\_classic_beta_");
        assert!(is_inside(Path::new("C:\\Games\\World of Warcraft\\_classic_beta_\\WowClassicB.exe"), f));
        assert!(is_inside(Path::new("c:/games/world of warcraft/_classic_beta_/Wow.exe"), f));
        assert!(!is_inside(Path::new("C:\\Games\\World of Warcraft\\_classic_beta_2\\Wow.exe"), f));
        assert!(!is_inside(Path::new("C:\\Games\\World of Warcraft\\_retail_\\Wow.exe"), f));
        assert!(
            is_inside(Path::new("\\\\?\\C:\\Games\\World of Warcraft\\_classic_beta_\\Wow.exe"), f),
            "chemin long de Windows"
        );
    }

    /* ---------- Linux : racines, majuscules, doublons ---------- */

    fn mkd(p: &Path) {
        std::fs::create_dir_all(p).unwrap();
    }

    #[test]
    fn racines_linux_lutris_proton_bottles() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        mkd(&h.join("Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/Interface"));
        mkd(&h.join(".local/share/Steam/steamapps/compatdata/123/pfx/drive_c/Program Files (x86)/World of Warcraft/_retail_/WTF"));
        // Pas de « games » en minuscules ici : sous Windows (NTFS, casse ignorée), il tomberait dans « Games »
        mkd(&h.join(".wine/drive_c/Program Files/World of Warcraft/_forever_/WTF"));
        let roots: Vec<PathBuf> = linux_roots(h).into_iter().filter(|p| p.is_dir()).collect();
        assert_eq!(roots.len(), 3, "{roots:?}");
        assert!(
            roots
                .iter()
                .any(|p| p.ends_with("Games/battlenet/drive_c/Program Files (x86)/World of Warcraft"))
        );
        assert!(roots.iter().any(|p| p.ends_with(".wine/drive_c/Program Files/World of Warcraft")));
    }

    #[cfg(not(windows))]
    #[test]
    fn dossiers_en_minuscules() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("World of Warcraft");
        mkd(&root.join("_forever_/interface/addons"));
        mkd(&root.join("_forever_/wtf/account/COMPTE/savedvariables"));
        std::fs::write(
            root.join("_forever_/wtf/account/COMPTE/savedvariables/ForeverRoster.lua"),
            "ForeverRosterDB = {}",
        )
        .unwrap();
        let installs = scan_root(&root);
        let i = &installs[0];
        assert!(i.addons_dir().ends_with("interface/addons"), "{:?}", i.addons_dir());
        let acc = i.accounts();
        assert_eq!(acc.len(), 1);
        assert!(acc[0].file.is_file(), "{:?}", acc[0].file);
    }

    #[cfg(unix)]
    #[test]
    fn detect_sans_doublon_par_lien() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("World of Warcraft");
        mkd(&root.join("_forever_/WTF"));
        let link = dir.path().join("lien");
        std::os::unix::fs::symlink(&root, &link).unwrap();
        let found = detect(&[root.clone(), link, root.clone()]);
        let mine = found.iter().filter(|i| i.path.starts_with(dir.path())).count();
        assert_eq!(mine, 1, "{found:?}");
    }

    /* ---------- Jeu lancé sous Wine ---------- */

    const LUTRIS: &str = "/home/flo/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_";

    #[test]
    fn vues_wine_z_et_c() {
        let v = wine_views(Path::new(LUTRIS));
        assert!(
            v.contains(&r"Z:\home\flo\Games\battlenet\drive_c\Program Files (x86)\World of Warcraft\_forever_".to_string()),
            "{v:?}"
        );
        assert!(v.contains(&r"C:\Program Files (x86)\World of Warcraft\_forever_".to_string()), "{v:?}");
        assert_eq!(wine_views(Path::new("/home/deck/games/World of Warcraft/_forever_")).len(), 1);
    }

    #[test]
    fn jeu_lance_sous_wine() {
        let f = Path::new(LUTRIS);
        let cmd = vec![r"C:\Program Files (x86)\World of Warcraft\_forever_\Wow.exe".to_string(), "-launch".to_string()];
        assert!(is_game_process("Wow.exe", &cmd, None, f));
        let cmd = vec![r"Z:\home\deck\games\World of Warcraft\_forever_\Wow.exe".to_string()];
        assert!(is_game_process(
            "wine64-preloader",
            &cmd,
            None,
            Path::new("/home/deck/games/World of Warcraft/_forever_")
        ));
        // Secours : dossier courant du processus
        assert!(is_game_process("Wow.exe", &[], Some(f), f));
    }

    #[test]
    fn autre_prefixe_pas_le_meme_jeu() {
        let f = Path::new(LUTRIS);
        let cmd = vec![r"C:\Program Files (x86)\World of Warcraft\_retail_\Wow.exe".to_string()];
        assert!(!is_game_process("Wow.exe", &cmd, Some(Path::new("/home/flo/autre")), f));
        assert!(!is_game_process("Battle.net.exe", &[], Some(f), f));
        assert!(!is_game_process("bash", &["/usr/bin/tail".to_string()], Some(f), f));
    }

    /// Même dossier trouvé tout seul et choisi à la main par un autre chemin (lien, jonction) : le chemin choisi gagne,
    /// sinon le dossier enregistré dans les options ne correspond plus à aucune installation listée
    #[cfg(unix)]
    #[test]
    fn dossier_choisi_a_la_main_gagne() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("World of Warcraft");
        mkd(&root.join("_forever_/WTF"));
        let link = dir.path().join("mon-wow");
        std::os::unix::fs::symlink(&root, &link).unwrap();
        let found = detect_from(std::slice::from_ref(&link), vec![root]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, link.join("_forever_"));
    }

    /// Dossier du jeu choisi par un lien (~/mon-wow → préfixe Lutris) : Wine voit le vrai chemin (C:\… du préfixe)
    #[cfg(unix)]
    #[test]
    fn jeu_lance_par_un_lien() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("pfx/drive_c/Program Files (x86)/World of Warcraft");
        mkd(&real.join("_forever_"));
        let link = dir.path().join("mon-wow");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let cmd = vec![r"C:\Program Files (x86)\World of Warcraft\_forever_\Wow.exe".to_string()];
        assert!(is_game_process("Wow.exe", &cmd, None, &link.join("_forever_")));
        assert!(is_game_process("Wow.exe", &[], Some(&real.join("_forever_")), &link.join("_forever_")));
    }
}
