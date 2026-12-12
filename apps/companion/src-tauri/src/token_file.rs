//! Jeton de l'appareil dans un fichier privé : secours sous Linux quand le coffre du bureau (Secret Service : GNOME
//! Trousseau, KWallet) ne répond pas. Fichier `token` lisible par l'utilisateur seul (droits 600, dossier 700), écrit
//! par un fichier temporaire renommé ; jamais journalisé. Sans dépendance à Tauri, pour être testé tel quel.

use std::fs;
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::Path;

const FILE: &str = "token";

/// Jeton du fichier, s'il y en a un valable (`rc_…`). Droits plus larges que 600 (fichier copié d'une sauvegarde) :
/// remis à 600.
pub fn read(dir: &Path) -> Option<String> {
    let path = dir.join(FILE);
    let meta = fs::metadata(&path).ok()?;
    if meta.permissions().mode() & 0o077 != 0
        && let Err(e) = fs::set_permissions(&path, fs::Permissions::from_mode(0o600))
    {
        tracing::warn!("droits du fichier privé du jeton non corrigés : {e}");
    }
    let text = fs::read_to_string(&path).ok()?;
    let token = text.trim();
    token.starts_with("rc_").then(|| token.to_string())
}

/// Écrit le jeton : dossier créé en 700, fichier temporaire créé directement en 600, puis renommé.
pub fn write(dir: &Path, token: &str) -> std::io::Result<()> {
    fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
    // Dossier déjà créé par Tauri (journal, données de la fenêtre), en 755 : resserré
    if fs::metadata(dir)?.permissions().mode() & 0o077 != 0 {
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    let tmp = dir.join(format!("{FILE}.tmp"));
    let _ = fs::remove_file(&tmp);
    let res = (|| {
        let mut f = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)?;
        f.write_all(token.as_bytes())?;
        f.sync_all()?;
        fs::rename(&tmp, dir.join(FILE))
    })();
    if res.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    res
}

/// Efface le fichier (absent : rien).
pub fn remove(dir: &Path) {
    match fs::remove_file(dir.join(FILE)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => tracing::error!("fichier privé du jeton non effacé : {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    fn mode(p: &Path) -> u32 {
        fs::metadata(p).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn ecrit_en_600_et_relit() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path().join("rc");
        write(&d, "rc_abc").unwrap();
        assert_eq!(mode(&d.join("token")), 0o600);
        assert_eq!(mode(&d), 0o700);
        assert_eq!(read(&d).as_deref(), Some("rc_abc"));
        // Aucun fichier temporaire laissé
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1);
    }

    /// Dossier déjà créé par Tauri (journal, données de la fenêtre) en 755 : resserré à 700 (vu le 12/12 sous Xvfb).
    #[test]
    fn dossier_existant_resserre_a_700() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path().join("rc");
        fs::create_dir(&d).unwrap();
        fs::set_permissions(&d, fs::Permissions::from_mode(0o755)).unwrap();
        write(&d, "rc_abc").unwrap();
        assert_eq!(mode(&d), 0o700);
    }

    #[test]
    fn droits_remis_a_600() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        fs::write(d.join("token"), "rc_x\n").unwrap();
        fs::set_permissions(d.join("token"), fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(read(d).as_deref(), Some("rc_x"));
        assert_eq!(mode(&d.join("token")), 0o600);
    }

    #[test]
    fn jeton_invalide_ignore() {
        let t = tempfile::tempdir().unwrap();
        fs::write(t.path().join("token"), "pas un jeton").unwrap();
        assert_eq!(read(t.path()), None);
        assert_eq!(read(&t.path().join("absent")), None);
    }

    #[test]
    fn efface() {
        let t = tempfile::tempdir().unwrap();
        write(t.path(), "rc_z").unwrap();
        remove(t.path());
        assert!(!t.path().join("token").exists());
        remove(t.path());
    }
}
