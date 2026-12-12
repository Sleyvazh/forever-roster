//! Jeton de l'appareil, rangé dans le coffre du système : Gestionnaire d'identification de Windows, Secret Service
//! sous Linux (GNOME Trousseau, KWallet), trousseau de macOS ; jamais dans le journal. Sous Linux, sans coffre qui
//! réponde : fichier privé (droits 600) dans le dossier de données de l'appli (voir token_file.rs).

const SERVICE: &str = "Roster Companion";
const ACCOUNT: &str = "jeton-appareil";

fn entry() -> Option<keyring::Entry> {
    keyring::Entry::new(SERVICE, ACCOUNT)
        .map_err(|e| tracing::error!("coffre du système indisponible : {e}"))
        .ok()
}

/// Jeton du coffre : Ok(None) s'il n'y en a pas, Err si le coffre ne répond pas ou refuse (verrouillé, invite fermée).
fn vault_load() -> Result<Option<String>, String> {
    let Some(e) = entry() else {
        return Err("coffre du système indisponible".into());
    };
    match e.get_password() {
        Ok(t) if t.starts_with("rc_") => Ok(Some(t)),
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => {
            tracing::error!("jeton illisible dans le coffre du système : {e}");
            Err(e.to_string())
        }
    }
}

/// Résultat de la lecture du jeton. Illisible (coffre verrouillé, invite refusée) n'est pas absent : l'appli ne se
/// délie que sur une absence certaine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Loaded {
    Token(String),
    Absent,
    Unreadable,
}

/// Au démarrage : appareil relié mais jeton absent pour de bon (coffre vidé, autre session) → nouvel appairage.
/// Un coffre momentanément illisible ne délie rien : la lecture est retentée plus tard.
pub fn should_forget(device_linked: bool, loaded: &Loaded) -> bool {
    device_linked && *loaded == Loaded::Absent
}

fn from_vault(r: Result<Option<String>, String>) -> Loaded {
    match r {
        Ok(Some(t)) => Loaded::Token(t),
        Ok(None) => Loaded::Absent,
        Err(_) => Loaded::Unreadable,
    }
}

fn vault_store(token: &str) -> bool {
    let Some(e) = entry() else { return false };
    match e.set_password(token) {
        Ok(()) => true,
        Err(err) => {
            tracing::error!("jeton non enregistré dans le coffre du système : {err}");
            false
        }
    }
}

fn vault_clear() {
    if let Some(e) = entry() {
        match e.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(err) => tracing::error!("jeton non effacé du coffre du système : {err}"),
        }
    }
}

/// Où le jeton a été rangé.
#[cfg(target_os = "linux")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Where {
    Vault,
    File,
    Nowhere,
}

/// Dossier de données de l'appli sous Linux : `$XDG_DATA_HOME`, sinon `~/.local/share`, puis l'identifiant de l'appli.
#[cfg(target_os = "linux")]
fn data_dir() -> Option<std::path::PathBuf> {
    let base = std::env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .filter(|v| !v.is_empty())
                .map(|h| std::path::Path::new(&h).join(".local").join("share"))
        })?;
    Some(base.join("fr.sleyvazh.rostercompanion"))
}

/// Fichier privé d'abord (il n'existe que si le dernier enregistrement y est allé : un enregistrement réussi dans le
/// coffre l'efface), puis coffre.
#[cfg(target_os = "linux")]
fn load_with(vault: impl FnOnce() -> Result<Option<String>, String>, dir: &std::path::Path) -> Loaded {
    if let Some(t) = crate::token_file::read(dir) {
        return Loaded::Token(t);
    }
    from_vault(vault())
}

/// Coffre d'abord (un ancien fichier privé est alors effacé) ; sinon fichier privé.
#[cfg(target_os = "linux")]
fn store_with(vault: impl FnOnce(&str) -> bool, dir: &std::path::Path, token: &str) -> Where {
    if vault(token) {
        crate::token_file::remove(dir);
        tracing::info!("jeton rangé dans le coffre du bureau");
        return Where::Vault;
    }
    match crate::token_file::write(dir, token) {
        Ok(()) => {
            tracing::info!("jeton rangé dans un fichier privé (coffre du bureau indisponible)");
            Where::File
        }
        Err(e) => {
            tracing::error!("jeton non enregistré dans le fichier privé : {e}");
            Where::Nowhere
        }
    }
}

pub fn load() -> Loaded {
    #[cfg(target_os = "linux")]
    if let Some(dir) = data_dir() {
        return load_with(vault_load, &dir);
    }
    from_vault(vault_load())
}

pub fn store(token: &str) {
    #[cfg(target_os = "linux")]
    if let Some(dir) = data_dir() {
        store_with(vault_store, &dir, token);
        return;
    }
    vault_store(token);
}

pub fn clear() {
    vault_clear();
    #[cfg(target_os = "linux")]
    if let Some(dir) = data_dir() {
        crate::token_file::remove(&dir);
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use crate::token_file;

    /// La boucle de fond lit le jeton depuis une tâche tokio : le coffre ne doit pas y lancer son propre runtime
    /// (panique « Cannot start a runtime from within a runtime » vue le 12/12 avec la feature tokio de keyring).
    #[tokio::test(flavor = "multi_thread")]
    async fn coffre_lu_depuis_tokio() {
        let r = tokio::task::spawn(async { vault_load() }).await;
        assert!(r.is_ok(), "le coffre a paniqué dans une tâche tokio");
    }

    #[test]
    fn store_bascule_sur_le_fichier() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(store_with(|_| false, t.path(), "rc_y"), Where::File);
        assert_eq!(token_file::read(t.path()).as_deref(), Some("rc_y"));
    }

    #[test]
    fn coffre_ok_efface_le_fichier() {
        let t = tempfile::tempdir().unwrap();
        token_file::write(t.path(), "rc_old").unwrap();
        assert_eq!(store_with(|_| true, t.path(), "rc_new"), Where::Vault);
        assert!(!t.path().join("token").exists());
    }

    #[test]
    fn load_fichier_puis_coffre() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(load_with(|| Ok(Some("rc_v".into())), t.path()), Loaded::Token("rc_v".into()));
        // Fichier présent : le dernier enregistrement y est allé (un enregistrement réussi dans le coffre l'efface),
        // il passe avant un vieux jeton resté dans le coffre
        token_file::write(t.path(), "rc_f").unwrap();
        assert_eq!(load_with(|| Ok(Some("rc_vieux".into())), t.path()), Loaded::Token("rc_f".into()));
        assert_eq!(load_with(|| Ok(Some("pas un jeton".into())), t.path()), Loaded::Token("rc_f".into()));
    }

    /// Coffre verrouillé ou invite refusée au démarrage : illisible, pas absent (sinon l'appli se délie)
    #[test]
    fn coffre_illisible_n_est_pas_absent() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(load_with(|| Err("verrouillé".into()), t.path()), Loaded::Unreadable);
        assert_eq!(load_with(|| Ok(None), t.path()), Loaded::Absent);
        assert!(!should_forget(true, &Loaded::Unreadable));
        assert!(should_forget(true, &Loaded::Absent));
        assert!(!should_forget(false, &Loaded::Absent));
        assert!(!should_forget(true, &Loaded::Token("rc_x".into())));
    }
}
