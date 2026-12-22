//! The application's state, and the background work that watches over it.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, SystemTime};

use serde::Serialize;
use snugg_core::crypto::VaultHeader;
use snugg_core::drive::{Account, Drive};
use snugg_core::library::Library;
use snugg_core::oauth::{Client, Endpoints, Session};
use snugg_core::sync::{self, Progress};
use snugg_core::{Error, Result, Vault};
use tauri::{AppHandle, Emitter, Manager};

use crate::device::{self, GoogleToken};

/// How often an idle, unlocked vault checks for changes from other devices.
const SYNC_EVERY: Duration = Duration::from_secs(5 * 60);
/// Groups a burst of edits into one sync.
const SYNC_AFTER_EDIT: Duration = Duration::from_secs(2);

#[derive(Clone, Debug, Default, Serialize)]
pub struct SyncStatus {
    /// off, idle, syncing, offline, not-connected or error
    pub state: &'static str,
    pub message: Option<String>,
    pub progress: Option<Progress>,
    pub last_synced: Option<i64>,
    pub damaged: usize,
}

/// A vault found somewhere else, waiting for its password.
pub enum Found {
    Drive(VaultHeader),
    Folder(PathBuf, VaultHeader),
}

impl Found {
    pub fn header(&self) -> &VaultHeader {
        match self {
            Found::Drive(header) | Found::Folder(_, header) => header,
        }
    }
}

pub struct App {
    pub library: Library,
    vault: Mutex<Option<Arc<Vault>>>,
    session: Mutex<Arc<Session>>,
    pub account: Mutex<Option<Account>>,
    pub found: Mutex<Vec<Found>>,
    pub dropped: Mutex<Vec<PathBuf>>,
    pub cancel_sign_in: AtomicBool,
    pub clipboard: AtomicU64,
    status: Mutex<SyncStatus>,
    last_active: Mutex<SystemTime>,
    /// Set while a system dialog or a long job should hold off auto-lock.
    busy: AtomicU64,
    sync_requested: (Mutex<bool>, Condvar),
}

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Holds off auto-lock until dropped.
pub struct Busy<'a>(&'a App);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.touch();
        self.0.busy.fetch_sub(1, Ordering::SeqCst);
    }
}

pub fn google_client(library: &Library) -> Client {
    let chosen = library.settings().google_client_id;
    if !chosen.trim().is_empty() {
        return Client { id: chosen.trim().into(), secret: device::google_secret() };
    }
    Client {
        id: option_env!("SNUGG_GOOGLE_CLIENT_ID").unwrap_or_default().into(),
        secret: option_env!("SNUGG_GOOGLE_CLIENT_SECRET").filter(|s| !s.is_empty()).map(Into::into),
    }
}

impl App {
    pub fn new(library: Library) -> Self {
        let session = Self::new_session(&library);
        Self {
            library,
            vault: Mutex::default(),
            session: Mutex::new(session),
            account: Mutex::default(),
            found: Mutex::default(),
            dropped: Mutex::default(),
            cancel_sign_in: AtomicBool::new(false),
            clipboard: AtomicU64::new(0),
            status: Mutex::new(SyncStatus { state: "off", ..SyncStatus::default() }),
            last_active: Mutex::new(SystemTime::now()),
            busy: AtomicU64::new(0),
            sync_requested: Default::default(),
        }
    }

    fn new_session(library: &Library) -> Arc<Session> {
        let client = google_client(library);
        Arc::new(Session::new(client, Endpoints::default(), Arc::new(GoogleToken)))
    }

    pub fn session(&self) -> Arc<Session> {
        lock(&self.session).clone()
    }

    pub fn reset_session(&self) {
        *lock(&self.session) = Self::new_session(&self.library);
        *lock(&self.account) = None;
    }

    pub fn vault(&self) -> Result<Arc<Vault>> {
        lock(&self.vault).clone().ok_or(Error::Locked)
    }

    /// Makes a vault the open one, closing whichever was open before.
    pub fn open(&self, handle: &AppHandle, vault: Vault) -> Result<()> {
        self.library.remember(&vault)?;
        let status = SyncStatus {
            state: if sync::enabled(&vault)? { "idle" } else { "off" },
            last_synced: sync::last_synced(&vault)?,
            ..SyncStatus::default()
        };
        if let Some(previous) = lock(&self.vault).replace(Arc::new(vault)) {
            previous.close();
        }
        self.touch();
        self.set_status(handle, status);
        self.request_sync();
        Ok(())
    }

    pub fn lock_vault(&self, handle: &AppHandle) {
        // Dropping the last reference wipes the keys.
        let Some(vault) = lock(&self.vault).take() else { return };
        vault.close();
        lock(&self.dropped).clear();
        lock(&self.found).clear();
        self.clear_clipboard();
        self.set_status(handle, SyncStatus { state: "off", ..SyncStatus::default() });
        let _ = handle.emit("locked", ());
    }

    // ------------------------------------------------------------ activity

    pub fn touch(&self) {
        *lock(&self.last_active) = SystemTime::now();
    }

    pub fn busy(&self) -> Busy<'_> {
        self.busy.fetch_add(1, Ordering::SeqCst);
        Busy(self)
    }

    /// Uses the wall clock, so time spent asleep counts.
    fn should_lock(&self) -> bool {
        let minutes = self.library.settings().auto_lock_minutes;
        if minutes == 0 || self.busy.load(Ordering::SeqCst) > 0 || lock(&self.vault).is_none() {
            return false;
        }
        let idle = SystemTime::now().duration_since(*lock(&self.last_active)).unwrap_or_default();
        idle >= Duration::from_secs(u64::from(minutes) * 60)
    }

    // ----------------------------------------------------------- clipboard

    /// Copies a secret and clears it later, unless something else was copied.
    pub fn copy(&self, handle: &AppHandle, text: &str) -> Result<()> {
        let failed = |e: arboard::Error| Error::Invalid(format!("Couldn't copy: {e}"));
        let mut clipboard = arboard::Clipboard::new().map_err(failed)?;
        let set = clipboard.set();
        #[cfg(target_os = "macos")]
        let set = arboard::SetExtApple::exclude_from_history(set);
        #[cfg(windows)]
        let set = arboard::SetExtWindows::exclude_from_history(set);
        #[cfg(target_os = "linux")]
        let set = arboard::SetExtLinux::exclude_from_history(set);
        set.text(text).map_err(failed)?;

        let stamp = self.clipboard.fetch_add(1, Ordering::SeqCst) + 1;
        *lock(&COPIED) = Some(zeroize::Zeroizing::new(text.to_owned()));
        let seconds = self.library.settings().clear_clipboard_seconds;
        if seconds > 0 {
            let handle = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(seconds.into()));
                let app = handle.state::<App>();
                if app.clipboard.load(Ordering::SeqCst) == stamp {
                    app.clear_clipboard();
                }
            });
        }
        Ok(())
    }

    pub fn clear_clipboard(&self) {
        let Some(ours) = lock(&COPIED).take() else { return };
        if let Ok(mut clipboard) = arboard::Clipboard::new()
            && clipboard.get_text().is_ok_and(|text| text == *ours)
        {
            let _ = clipboard.clear();
        }
    }

    // ---------------------------------------------------------------- sync

    pub fn status(&self) -> SyncStatus {
        lock(&self.status).clone()
    }

    fn set_status(&self, handle: &AppHandle, status: SyncStatus) {
        *lock(&self.status) = status.clone();
        let _ = handle.emit("sync", status);
    }

    pub fn request_sync(&self) {
        *lock(&self.sync_requested.0) = true;
        self.sync_requested.1.notify_one();
    }

    fn wait_for_sync(&self) {
        let (requested, wake) = &self.sync_requested;
        let guard = lock(requested);
        let waited = wake.wait_timeout_while(guard, SYNC_EVERY, |requested| !*requested);
        let (mut guard, timeout) = waited.unwrap_or_else(|p| p.into_inner());
        *guard = false;
        drop(guard);
        if !timeout.timed_out() {
            std::thread::sleep(SYNC_AFTER_EDIT);
            *lock(requested) = false;
        }
    }

    fn sync_once(&self, handle: &AppHandle) {
        let Ok(vault) = self.vault() else { return };
        if !sync::enabled(&vault).unwrap_or(false) {
            self.set_status(handle, SyncStatus { state: "off", ..SyncStatus::default() });
            return;
        }
        let before = sync::last_synced(&vault).ok().flatten();
        let working = SyncStatus { state: "syncing", last_synced: before, ..SyncStatus::default() };
        self.set_status(handle, working.clone());
        let keep = self.library.settings().keep_everything;
        let result = Drive::new(self.session(), vault.id()).and_then(|drive| {
            sync::sync(&vault, &drive, keep, &|progress| {
                self.set_status(handle, SyncStatus { progress: Some(progress), ..working.clone() });
            })
        });
        // The vault may have been locked or swapped while we were busy.
        if vault.ensure_open().is_err() {
            return;
        }
        let last_synced = sync::last_synced(&vault).ok().flatten();
        let status = match result {
            Ok(report) => {
                if report.changed || report.sent > 0 {
                    let _ = self.library.remember(&vault);
                    let _ = handle.emit("changed", ());
                }
                if before.is_none() {
                    let _ = handle.emit("first-sync", ());
                }
                SyncStatus {
                    state: "idle",
                    last_synced,
                    damaged: report.damaged,
                    ..SyncStatus::default()
                }
            }
            Err(error) => SyncStatus {
                state: match error {
                    Error::Offline => "offline",
                    Error::NotConnected | Error::AuthExpired => "not-connected",
                    _ => "error",
                },
                message: Some(error.to_string()),
                last_synced,
                ..SyncStatus::default()
            },
        };
        self.set_status(handle, status);
    }
}

/// The last secret we copied, so we never clear something that isn't ours.
static COPIED: Mutex<Option<zeroize::Zeroizing<String>>> = Mutex::new(None);

pub fn start_background_work(handle: &AppHandle) {
    let syncing = handle.clone();
    std::thread::spawn(move || {
        loop {
            let app = syncing.state::<App>();
            app.wait_for_sync();
            app.sync_once(&syncing);
        }
    });
    let locking = handle.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let app = locking.state::<App>();
            if app.should_lock() {
                app.lock_vault(&locking);
            }
        }
    });
}
