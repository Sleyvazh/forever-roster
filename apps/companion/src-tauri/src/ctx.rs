//! Contexte partagé de l'appli : état enregistré, client du site, jeton, état en cours (jeu lancé, appairage…).

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use rc_core::api::{Client, PairStart};
use rc_core::state::AppState;
use rc_core::wow::{Game, Install, preferred};
use tokio::sync::Notify;

/// Jeux synchronisés pour l'instant : Retail attend son addon (R3).
pub const GAMES: [Game; 1] = [Game::Forever];

pub struct Ctx {
    pub version: String,
    pub state_path: PathBuf,
    pub log_dir: PathBuf,
    pub client: Client,
    state: Mutex<AppState>,
    /// Une seule opération de synchro à la fois (boucle de fond ou bouton de l'interface). Toute modification de
    /// `AppState::games` hors de la boucle se fait sous ce verrou (voir `runner::sync_game`).
    pub sync_lock: tokio::sync::Mutex<()>,
    /// Réveille la boucle de fond (fichier modifié, « Synchroniser maintenant »…).
    pub wake: Notify,
    pub live: Mutex<Live>,
    /// Génération de l'état de synchro : avance quand `games` est remis à zéro (appareil oublié, nouvel appairage).
    /// Une passe commencée sous une autre génération ne réinscrit pas son résultat.
    pub generation: AtomicU64,
    token: Mutex<Option<Option<String>>>,
    /// Dernière lecture du coffre restée illisible (verrouillé, invite refusée) : relue au plus toutes les 2 minutes.
    vault_failed_at: Mutex<Option<std::time::Instant>>,
}

/// Délai entre deux lectures d'un coffre illisible.
const VAULT_RETRY: std::time::Duration = std::time::Duration::from_secs(120);

/// Faut-il relire le coffre ? Oui sans échec récent, sinon 2 minutes après le dernier.
fn vault_retry_due(failed_at: Option<std::time::Instant>, now: std::time::Instant) -> bool {
    failed_at.is_none_or(|t| now.duration_since(t) >= VAULT_RETRY)
}

/// Ce qui n'est pas enregistré : recalculé en continu.
#[derive(Default)]
pub struct Live {
    pub installs: Vec<Install>,
    pub installs_at: i64,
    /// Jeux lancés en ce moment.
    pub running: Vec<Game>,
    /// Depuis quand chaque jeu lancé tourne.
    pub started_at: BTreeMap<Game, i64>,
    /// Jeu fermé sans avoir réécrit sa sauvegarde (plantage) : depuis quand il tournait. Effacé dès qu'une
    /// sauvegarde change.
    pub closed_without_save: BTreeMap<Game, i64>,
    /// Dernière fois que le jeu tournait (mode « Avec le jeu » : l'icône reste un peu après).
    pub last_running_at: i64,
    pub pairing: Option<Pairing>,
    /// Addon de données créé pendant que le jeu tournait : relancer le jeu une fois.
    pub restart_needed: Vec<Game>,
    /// « Synchroniser maintenant » demandé pour ces jeux : la prochaine passe relit les sauvegardes, ignore le délai
    /// d'attente réseau et relève le site. Consommé par la passe elle-même (voir `runner::sync_game`).
    pub sync_requested: Vec<Game>,
    /// Une passe de synchro est en cours.
    pub syncing: bool,
    /// Demande de code en cours (deux demandes en même temps donneraient deux codes différents).
    pub pairing_busy: bool,
}

#[derive(Clone)]
pub struct Pairing {
    pub start: PairStart,
    pub started_at: i64,
    pub status: String,
    pub message: Option<String>,
}

impl Ctx {
    pub fn new(version: String, state_path: PathBuf, log_dir: PathBuf, client: Client) -> Self {
        let state = AppState::load(&state_path);
        Ctx {
            version,
            state_path,
            log_dir,
            client,
            state: Mutex::new(state),
            sync_lock: tokio::sync::Mutex::new(()),
            wake: Notify::new(),
            live: Mutex::new(Live::default()),
            generation: AtomicU64::new(0),
            token: Mutex::new(None),
            vault_failed_at: Mutex::new(None),
        }
    }

    /// « Synchroniser maintenant » : demande notée pour tous les jeux, boucle réveillée. Si une passe est en
    /// cours, la demande reste notée et une nouvelle passe suit aussitôt (le réveil est gardé par `Notify`).
    pub fn request_sync(&self) {
        let mut live = self.live();
        for g in GAMES {
            if !live.sync_requested.contains(&g) {
                live.sync_requested.push(g);
            }
        }
        drop(live);
        self.wake.notify_one();
    }

    /// L'état de synchro repart de zéro : les passes en cours ne réinscriront pas leur résultat.
    pub fn reset_games(&self) {
        self.state().games.clear();
        self.generation.fetch_add(1, Ordering::SeqCst);
    }

    /// Réinscrit l'état d'un jeu travaillé en copie (sous `sync_lock`), sauf si l'état a été remis à zéro entre-temps
    /// (`generation` : valeur lue au début du travail). Renvoie true si l'état a été enregistré.
    pub fn store_game(&self, game: Game, gs: rc_core::sync::GameState, generation: u64) -> bool {
        if self.generation.load(Ordering::SeqCst) != generation {
            tracing::info!("synchro {} : résultat écarté, l'appareil a changé entre-temps", game.label());
            return false;
        }
        self.state().games.insert(game, gs);
        self.save();
        true
    }

    /// État enregistré (verrou court : jamais pendant une requête au site).
    pub fn state(&self) -> MutexGuard<'_, AppState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn live(&self) -> MutexGuard<'_, Live> {
        self.live.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn save(&self) {
        let s = self.state().clone();
        if let Err(e) = s.save(&self.state_path) {
            tracing::error!("état non enregistré : {e}");
        }
    }

    /// Jeton de l'appareil (lu une fois dans le coffre du système, ou le fichier privé sous Linux, puis gardé en
    /// mémoire). Coffre momentanément illisible : rien n'est gardé, la lecture est retentée au prochain appel.
    pub fn token(&self) -> Option<String> {
        self.load_token().0
    }

    /// Jeton et résultat de la lecture (le démarrage ne délie l'appareil que sur une absence certaine).
    pub fn load_token(&self) -> (Option<String>, crate::secrets::Loaded) {
        use crate::secrets::Loaded;
        let mut cache = self.token.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(known) = cache.clone() {
            let loaded = known.clone().map_or(Loaded::Absent, Loaded::Token);
            return (known, loaded);
        }
        let mut failed_at = self.vault_failed_at.lock().unwrap_or_else(|e| e.into_inner());
        let now = std::time::Instant::now();
        if !vault_retry_due(*failed_at, now) {
            return (None, Loaded::Unreadable);
        }
        let loaded = crate::secrets::load();
        match &loaded {
            Loaded::Token(t) => *cache = Some(Some(t.clone())),
            Loaded::Absent => *cache = Some(None),
            Loaded::Unreadable => *failed_at = Some(now),
        }
        let token = if let Loaded::Token(t) = &loaded { Some(t.clone()) } else { None };
        (token, loaded)
    }

    pub fn set_token(&self, token: Option<&str>) {
        match token {
            Some(t) => crate::secrets::store(t),
            None => crate::secrets::clear(),
        }
        *self.vault_failed_at.lock().unwrap_or_else(|e| e.into_inner()) = None;
        *self.token.lock().unwrap_or_else(|e| e.into_inner()) = Some(token.map(str::to_string));
    }

    /// Dossier du jeu utilisé pour un jeu : celui choisi, sinon le premier trouvé par ordre de préférence
    /// (`_forever_` ou `_retail_` avant une bêta ou un serveur de test).
    pub fn install_for(&self, game: Game) -> Option<Install> {
        let chosen = self.state().settings.folders.get(&game).cloned();
        let live = self.live();
        match chosen {
            Some(path) => live.installs.iter().find(|i| i.path == path).cloned().or_else(|| {
                // Dossier choisi mais plus détecté (disque débranché…) : on le garde tel quel
                Some(Install {
                    dir_name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                    path,
                    product: None,
                    version: None,
                    game: Some(game),
                    test: false,
                })
            }),
            None => preferred(&live.installs, game).cloned(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Coffre illisible : relu au plus toutes les 2 minutes (une invite du coffre ne revient pas toutes les 5 s)
    #[test]
    fn coffre_illisible_relu_toutes_les_2_min() {
        let t0 = std::time::Instant::now();
        assert!(vault_retry_due(None, t0));
        assert!(!vault_retry_due(Some(t0), t0 + std::time::Duration::from_secs(5)));
        assert!(!vault_retry_due(Some(t0), t0 + std::time::Duration::from_secs(119)));
        assert!(vault_retry_due(Some(t0), t0 + std::time::Duration::from_secs(120)));
    }
}
