//! Everything the interface can ask for. Paths, keys and tokens never cross
//! this boundary: files are chosen in system dialogs opened from here.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::Ordering;

use serde::{Deserialize, Serialize};
use snugg_core::crypto::{self, RecoveryKey};
use snugg_core::drive::{self, Account, Drive};
use snugg_core::library::KnownVault;
use snugg_core::remote::Folder;
use snugg_core::store::Secret;
use snugg_core::sync::{self, Progress};
use snugg_core::vault::{
    Checkup, ImportReport, Item, ItemDetail, Overview, Patch, Query, Settle, Storage,
};
use snugg_core::{Error, Result, Vault};
use tauri::Theme;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

use crate::device;
use crate::failure::Outcome;
use crate::state::{Activity, App, Found, SyncStatus, google_client, lock};

type Hidden = Zeroizing<String>;

/// Runs slow work off the async runtime's own threads.
async fn blocking<T: Send + 'static>(
    handle: AppHandle,
    work: impl FnOnce(&AppHandle, &App) -> Result<T> + Send + 'static,
) -> Outcome<T> {
    let joined = tauri::async_runtime::spawn_blocking(move || {
        let app = handle.state::<App>();
        let _busy = app.busy();
        work(&handle, &app)
    });
    let result =
        joined.await.map_err(|_| Error::Invalid("Something went wrong inside Snugg.".into()));
    Ok(result??)
}

/// For changes to the open vault: does the work, then schedules a sync.
fn change<T>(app: &App, work: impl FnOnce(&Vault) -> Result<T>) -> Outcome<T> {
    let result = work(&*app.vault()?)?;
    app.request_sync();
    Ok(result)
}

// ------------------------------------------------------------------ start

/// Set by whoever publishes a build, as `https://github.com/owner/name`.
pub const REPOSITORY: Option<&str> = option_env!("SNUGG_REPOSITORY");

#[derive(Serialize)]
pub struct Launch {
    vaults: Vec<KnownVault>,
    last_vault: Option<String>,
    open: Option<String>,
    platform: &'static str,
    version: &'static str,
    /// Where this build came from, when it was built to know.
    repository: Option<&'static str>,
    updates: bool,
    preferences: Preferences,
}

#[tauri::command(async)]
pub fn launch(app: State<App>) -> Outcome<Launch> {
    Ok(Launch {
        vaults: app.library.vaults()?,
        last_vault: app.library.settings().last_vault,
        open: app.vault().ok().map(|v| v.id().to_owned()),
        platform: std::env::consts::OS,
        version: env!("CARGO_PKG_VERSION"),
        repository: REPOSITORY,
        updates: cfg!(feature = "updater"),
        preferences: read_preferences(&app),
    })
}

#[derive(Serialize)]
pub struct Strength {
    score: u8,
    hint: String,
}

#[tauri::command(async)]
pub fn password_strength(password: Hidden) -> Strength {
    let (score, hint) = crypto::password_strength(&password);
    Strength { score, hint }
}

#[tauri::command(async)]
pub fn generate_password(length: usize, symbols: bool) -> Hidden {
    crypto::generate_password(length, symbols)
}

#[tauri::command]
pub async fn create_vault(
    handle: AppHandle,
    name: String,
    password: Hidden,
    drive: bool,
) -> Outcome<Hidden> {
    blocking(handle, move |handle, app| {
        if drive && !app.session().is_connected() {
            return Err(Error::NotConnected);
        }
        let (vault, recovery) = Vault::create(&app.library.vaults_dir(), &name, &password)?;
        if drive {
            sync::enable(&vault)?;
        }
        app.open(handle, vault)?;
        Ok(recovery.display())
    })
    .await
}

/// Either a password, or a recovery key.
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Credential {
    Password(Hidden),
    Recovery(Hidden),
}

impl Credential {
    fn unlock(&self, header: &crypto::VaultHeader) -> Result<crypto::Keys> {
        match self {
            Self::Password(password) => header.unlock_with_password(password),
            Self::Recovery(key) => header.unlock_with_recovery(&RecoveryKey::parse(key)?),
        }
    }
}

#[tauri::command]
pub async fn unlock(handle: AppHandle, id: String, credential: Credential) -> Outcome<()> {
    blocking(handle, move |handle, app| {
        let dir = app.library.vault_dir(&id)?;
        let header = Vault::read_header(&dir)?;
        let keys = credential.unlock(&header)?;
        app.open(handle, Vault::open(&dir, header, keys)?)
    })
    .await
}

#[tauri::command]
pub async fn unlock_with_device(handle: AppHandle, id: String) -> Outcome<()> {
    blocking(handle, move |handle, app| {
        let dir = app.library.vault_dir(&id)?;
        let header = Vault::read_header(&dir)?;
        let keys = header.unlock_with_master(device::recall_key(&id)?)?;
        app.open(handle, Vault::open(&dir, header, keys)?)
    })
    .await
}

#[derive(Serialize)]
pub struct DeviceUnlock {
    available: bool,
    enabled: bool,
}

#[tauri::command(async)]
pub fn device_unlock(id: String) -> DeviceUnlock {
    let available = device::biometrics_available();
    DeviceUnlock { available, enabled: available && device::can_unlock(&id) }
}

#[tauri::command]
pub async fn set_device_unlock(handle: AppHandle, enabled: bool) -> Outcome<()> {
    blocking(handle, move |_, app| {
        let vault = app.vault()?;
        if enabled {
            device::remember_key(vault.id(), vault.keys().master())
        } else {
            device::forget_key(vault.id())
        }
    })
    .await
}

#[tauri::command(async)]
pub fn lock_vault(handle: AppHandle, app: State<App>) {
    app.lock_vault(&handle);
}

/// The interface reports real input here, so auto-lock measures idleness.
#[tauri::command(async)]
pub fn active(app: State<App>) {
    app.touch();
}

// ----------------------------------------------------- vaults found elsewhere

#[derive(Serialize)]
pub struct FoundVault {
    id: String,
    created_at: i64,
    on_this_device: bool,
}

fn announce(app: &App, found: Vec<Found>) -> Result<Vec<FoundVault>> {
    let known = app.library.vaults()?;
    let list = found
        .iter()
        .map(|f| f.header())
        .map(|h| FoundVault {
            id: h.vault_id.clone(),
            created_at: h.created_at,
            on_this_device: known.iter().any(|k| k.id == h.vault_id),
        })
        .collect();
    *lock(&app.found) = found;
    Ok(list)
}

#[tauri::command]
pub async fn find_in_drive(handle: AppHandle) -> Outcome<Vec<FoundVault>> {
    blocking(handle, |_, app| {
        let found = Drive::discover(&app.session())?;
        announce(app, found.into_iter().map(Found::Drive).collect())
    })
    .await
}

#[tauri::command]
pub async fn find_in_folder(handle: AppHandle) -> Outcome<Vec<FoundVault>> {
    blocking(handle, |handle, app| {
        let picked = pick_folder(handle, "Choose a Snugg backup")?;
        let found = Folder::discover(&picked);
        if found.is_empty() {
            return Err(Error::Invalid("There's no Snugg backup in that folder.".into()));
        }
        announce(app, found.into_iter().map(|(root, h)| Found::Folder(root, h)).collect())
    })
    .await
}

#[tauri::command]
pub async fn open_found(handle: AppHandle, id: String, credential: Credential) -> Outcome<()> {
    blocking(handle, move |handle, app| {
        let dir = app.library.vault_dir(&id)?;
        if dir.exists() {
            return Err(Error::Invalid(
                "This vault is already on this device. Unlock it from the vault list.".into(),
            ));
        }
        let (header, folder) = {
            let found = lock(&app.found);
            let found = found.iter().find(|f| f.header().vault_id == id).ok_or(Error::NotFound)?;
            let folder = match found {
                Found::Folder(root, _) => Some(root.clone()),
                Found::Drive(_) => None,
            };
            (found.header().clone(), folder)
        };
        let keys = credential.unlock(&header)?;
        let vault = Vault::install(&app.library.vaults_dir(), header, keys)?;
        let report = |progress: Progress| drop(handle.emit("opening", progress));
        let filled = match folder {
            Some(root) => sync::restore(&vault, &Folder::new(&root, &id), &report),
            // Names and thumbnails now. The files follow in the background.
            None => sync::adopt(&vault).and_then(|()| {
                sync::sync(&vault, &Drive::new(app.session(), &id)?, false, &report)
            }),
        };
        if let Err(error) = filled {
            drop(vault);
            app.library.remove(&id)?;
            return Err(error);
        }
        app.open(handle, vault)
    })
    .await
}

/// Removes this device's copy after checking the password.
#[tauri::command]
pub async fn remove_vault(handle: AppHandle, id: String, password: Hidden) -> Outcome<()> {
    blocking(handle, move |handle, app| {
        let header = Vault::read_header(&app.library.vault_dir(&id)?)?;
        header.unlock_with_password(&password)?;
        if app.vault().is_ok_and(|open| open.id() == id) {
            app.lock_vault(handle);
        }
        // Nothing usable is left behind, but don't fail the removal over it.
        let _ = device::forget_key(&id);
        app.library.remove(&id)
    })
    .await
}

// ----------------------------------------------------------------- browse

#[tauri::command(async)]
pub fn overview(app: State<App>) -> Outcome<Overview> {
    Ok(app.vault()?.overview()?)
}

#[tauri::command(async)]
pub fn list_items(app: State<App>, query: Query) -> Outcome<Vec<Item>> {
    Ok(app.vault()?.list(&query)?)
}

#[tauri::command(async)]
pub fn item(app: State<App>, id: String) -> Outcome<ItemDetail> {
    Ok(app.vault()?.detail(&id)?)
}

#[tauri::command(async)]
pub fn text_preview(app: State<App>, id: String) -> Outcome<String> {
    let vault = app.vault()?;
    fetch_missing(&app, &vault, std::slice::from_ref(&id))?;
    Ok(vault.text_preview(&id)?)
}

/// All of a secret's values, for the editor.
#[tauri::command(async)]
pub fn secret(app: State<App>, id: String) -> Outcome<Secret> {
    Ok(app.vault()?.secret(&id)?)
}

#[tauri::command(async)]
pub fn reveal(app: State<App>, id: String, field: usize) -> Outcome<Hidden> {
    Ok(app.vault()?.secret_value(&id, field)?)
}

/// Copies without the value ever reaching the interface.
#[tauri::command(async)]
pub fn copy_field(handle: AppHandle, app: State<App>, id: String, field: usize) -> Outcome<()> {
    let value = app.vault()?.secret_value(&id, field)?;
    Ok(app.copy(&handle, &value)?)
}

/// Used for the recovery key while it is on screen.
#[tauri::command(async)]
pub fn copy_text(handle: AppHandle, app: State<App>, text: Hidden) -> Outcome<()> {
    Ok(app.copy(&handle, &text)?)
}

// ----------------------------------------------------------------- change

#[tauri::command(async)]
pub fn update_item(app: State<App>, id: String, patch: Patch) -> Outcome<()> {
    change(&app, |v| v.update(&id, patch))
}

#[tauri::command(async)]
pub fn set_favorite(app: State<App>, ids: Vec<String>, favorite: bool) -> Outcome<()> {
    change(&app, |v| v.set_favorite(&ids, favorite))
}

#[tauri::command(async)]
pub fn trash_items(app: State<App>, ids: Vec<String>) -> Outcome<()> {
    change(&app, |v| v.trash(&ids))
}

#[tauri::command(async)]
pub fn restore_items(app: State<App>, ids: Vec<String>) -> Outcome<()> {
    change(&app, |v| v.restore(&ids))
}

#[tauri::command(async)]
pub fn purge_items(app: State<App>, ids: Vec<String>) -> Outcome<()> {
    change(&app, |v| v.purge(&ids))
}

#[tauri::command(async)]
pub fn empty_trash(app: State<App>) -> Outcome<()> {
    change(&app, |v| v.empty_trash())
}

#[tauri::command(async)]
pub fn create_note(
    app: State<App>,
    name: String,
    body: String,
    collection: Option<String>,
) -> Outcome<String> {
    change(&app, |v| v.create_note(&name, &body, collection.as_deref()))
}

#[tauri::command(async)]
pub fn save_note(
    app: State<App>,
    id: String,
    name: String,
    body: String,
    base: String,
) -> Outcome<String> {
    change(&app, |v| v.save_note(&id, &name, &body, &base))
}

#[tauri::command(async)]
pub fn create_secret(
    app: State<App>,
    name: String,
    secret: Secret,
    collection: Option<String>,
) -> Outcome<String> {
    change(&app, |v| v.create_secret(&name, secret, collection.as_deref()))
}

#[tauri::command(async)]
pub fn save_secret(
    app: State<App>,
    id: String,
    name: String,
    secret: Secret,
    base: String,
) -> Outcome<String> {
    change(&app, |v| v.save_secret(&id, &name, secret, &base))
}

/// Settles an item that was edited in two places at once.
#[tauri::command(async)]
pub fn settle(app: State<App>, id: String, version: String, how: Settle) -> Outcome<()> {
    change(&app, |v| v.settle(&id, &version, how))
}

#[tauri::command]
pub async fn duplicate_items(handle: AppHandle, ids: Vec<String>) -> Outcome<Vec<String>> {
    blocking(handle, move |_, app| {
        let vault = app.vault()?;
        fetch_missing(app, &vault, &ids)?;
        let copies = vault.duplicate(&ids)?;
        app.request_sync();
        Ok(copies)
    })
    .await
}

#[tauri::command(async)]
pub fn restore_version(app: State<App>, id: String, version: String) -> Outcome<()> {
    change(&app, |v| v.restore_version(&id, &version))
}

#[tauri::command(async)]
pub fn create_collection(app: State<App>, name: String) -> Outcome<String> {
    change(&app, |v| v.create_collection(&name))
}

#[tauri::command(async)]
pub fn rename_collection(app: State<App>, id: String, name: String) -> Outcome<()> {
    change(&app, |v| v.rename_collection(&id, &name))
}

#[tauri::command(async)]
pub fn delete_collection(app: State<App>, id: String) -> Outcome<()> {
    change(&app, |v| v.delete_collection(&id))
}

#[tauri::command(async)]
pub fn set_membership(
    app: State<App>,
    ids: Vec<String>,
    collection: String,
    member: bool,
) -> Outcome<()> {
    change(&app, |v| v.set_membership(&ids, &collection, member))
}

/// A picture of a video or HEIC photo, drawn by the webview.
#[tauri::command(async)]
pub fn set_thumbnail(app: State<App>, id: String, image: Vec<u8>) -> Outcome<()> {
    if image.len() > 4 * 1024 * 1024 {
        return Err(Error::Invalid("That thumbnail is too large.".into()).into());
    }
    change(&app, |v| v.set_thumbnail(&id, &image))
}

// ---------------------------------------------------------- files in and out

/// Downloads whatever these items need that isn't on this device.
fn fetch_missing(app: &App, vault: &Vault, ids: &[String]) -> Result<()> {
    let mut missing = Vec::new();
    for id in ids {
        missing.extend(vault.row(id)?.object.filter(|o| !vault.has_object(o)));
    }
    if missing.is_empty() || !sync::enabled(vault)? {
        return Ok(());
    }
    let drive = Drive::new(app.session(), vault.id())?;
    missing.iter().try_for_each(|object| sync::fetch(vault, &drive, object))
}

fn pick_folder(handle: &AppHandle, title: &str) -> Result<PathBuf> {
    let picked = handle.dialog().file().set_title(title).blocking_pick_folder();
    let picked = picked.ok_or(Error::Cancelled)?;
    picked.into_path().map_err(|_| Error::Invalid("That folder can't be used.".into()))
}

fn import(
    handle: &AppHandle,
    app: &App,
    paths: Vec<PathBuf>,
    collection: Option<String>,
) -> Result<ImportReport> {
    let vault = app.vault()?;
    let report = vault.import(&paths, collection.as_deref(), &|done, total| {
        let _ = handle.emit("importing", (done, total));
    })?;
    app.request_sync();
    Ok(report)
}

#[tauri::command]
pub async fn import_files(handle: AppHandle, collection: Option<String>) -> Outcome<ImportReport> {
    blocking(handle, move |handle, app| {
        app.vault()?;
        let picked = handle.dialog().file().set_title("Add to Snugg").blocking_pick_files();
        let paths = picked.ok_or(Error::Cancelled)?;
        let paths = paths.into_iter().filter_map(|p| p.into_path().ok()).collect();
        import(handle, app, paths, collection)
    })
    .await
}

#[tauri::command]
pub async fn import_folder(handle: AppHandle, collection: Option<String>) -> Outcome<ImportReport> {
    blocking(handle, move |handle, app| {
        app.vault()?;
        let folder = pick_folder(handle, "Add a folder to Snugg")?;
        import(handle, app, vec![folder], collection)
    })
    .await
}

#[tauri::command(async)]
pub fn cancel_import(app: State<App>) -> Outcome<()> {
    app.vault()?.cancel_import();
    Ok(())
}

/// Imports what was just dropped on the window. Rust saw the paths; the
/// interface only chooses the collection.
#[tauri::command]
pub async fn import_dropped(
    handle: AppHandle,
    collection: Option<String>,
) -> Outcome<ImportReport> {
    blocking(handle, move |handle, app| {
        let paths = std::mem::take(&mut *lock(&app.dropped));
        import(handle, app, paths, collection)
    })
    .await
}

#[tauri::command]
pub async fn export_items(handle: AppHandle, ids: Vec<String>) -> Outcome<usize> {
    blocking(handle, move |handle, app| {
        let vault = app.vault()?;
        let folder = pick_folder(handle, "Save a copy to…")?;
        for id in &ids {
            fetch_missing(app, &vault, std::slice::from_ref(id))?;
            vault.export(id, &folder)?;
        }
        Ok(ids.len())
    })
    .await
}

/// Returns how many files couldn't be included because they aren't here yet.
#[tauri::command]
pub async fn back_up(handle: AppHandle) -> Outcome<usize> {
    blocking(handle, |handle, app| {
        let vault = app.vault()?;
        let folder = pick_folder(handle, "Choose where to keep the backup")?;
        sync::back_up(&vault, &Folder::new(&folder, vault.id()), &|progress| {
            let _ = handle.emit("backing-up", progress);
        })
    })
    .await
}

// ---------------------------------------------------------------- storage

#[tauri::command(async)]
pub fn storage(app: State<App>) -> Outcome<Storage> {
    Ok(app.vault()?.storage()?)
}

/// Decrypts everything on this device to make sure it can be.
#[tauri::command]
pub async fn check_vault(handle: AppHandle) -> Outcome<Checkup> {
    blocking(handle, |handle, app| {
        app.vault()?.check(&|done, total| drop(handle.emit("checking", (done, total))))
    })
    .await
}

/// Chooses what stays on this device. `ids` are items, or one collection.
#[tauri::command(async)]
pub fn set_pinned(
    app: State<App>,
    ids: Vec<String>,
    collection: Option<String>,
    pinned: bool,
) -> Outcome<()> {
    let mut entities: Vec<String> = ids.iter().map(|id| format!("item:{id}")).collect();
    entities.extend(collection.map(|id| format!("collection:{id}")));
    change(&app, |v| v.set_pinned(&entities, pinned))
}

/// Removes local copies that Drive confirms it has. Returns the bytes freed.
#[tauri::command]
pub async fn free_up(handle: AppHandle, ids: Option<Vec<String>>) -> Outcome<u64> {
    blocking(handle, move |_, app| {
        let vault = app.vault()?;
        if !sync::enabled(&vault)? {
            return Err(Error::Invalid("This vault only exists on this computer.".into()));
        }
        sync::free_up(&vault, &Drive::new(app.session(), vault.id())?, ids.as_deref())
    })
    .await
}

#[tauri::command(async)]
pub fn show_vault_folder(handle: AppHandle, app: State<App>) -> Outcome<()> {
    let folder = app.library.vault_dir(app.vault()?.id())?;
    let shown = handle.opener().reveal_item_in_dir(folder);
    Ok(shown.map_err(|_| Error::Invalid("Couldn't show the folder.".into()))?)
}

// ------------------------------------------------------------------ links

/// Opens a link from a note in the browser. Nothing but web and mail
/// addresses, so a note can't start a program.
#[tauri::command(async)]
pub fn open_link(handle: AppHandle, address: String) -> Outcome<()> {
    if !safe_link(&address) {
        return Err(Error::Invalid("Snugg only opens web and email links.".into()).into());
    }
    let opened = handle.opener().open_url(address, None::<&str>);
    Ok(opened.map_err(|_| Error::Invalid("Couldn't open your browser.".into()))?)
}

fn safe_link(address: &str) -> bool {
    let scheme = address.split(':').next().unwrap_or_default().to_ascii_lowercase();
    matches!(scheme.as_str(), "https" | "http" | "mailto")
        && address.len() < 4096
        && !address.chars().any(|c| c.is_control() || c.is_whitespace())
}

#[cfg(feature = "updater")]
pub struct Feed(pub tauri::Url);

#[tauri::command(async)]
pub fn full_screen(window: tauri::Window, on: bool) -> Outcome<()> {
    let changed = window.set_fullscreen(on);
    Ok(changed.map_err(|_| Error::Invalid("Couldn't change the window.".into()))?)
}

/// Installs a signed update, if there is one. Only ever runs when asked.
#[cfg(feature = "updater")]
#[tauri::command]
pub async fn update_app(handle: AppHandle) -> Outcome<bool> {
    use tauri_plugin_updater::UpdaterExt;
    let failed = |e: tauri_plugin_updater::Error| Error::Invalid(format!("Couldn't update: {e}"));
    let feed = handle.state::<Feed>().0.clone();
    let updater = handle.updater_builder().endpoints(vec![feed]).map_err(failed)?;
    let found = updater.build().map_err(failed)?.check().await.map_err(failed)?;
    let Some(update) = found else { return Ok(false) };
    update.download_and_install(|_, _| {}, || {}).await.map_err(failed)?;
    handle.state::<App>().lock_vault(&handle);
    handle.restart()
}

#[cfg(not(feature = "updater"))]
#[tauri::command(async)]
pub fn update_app() -> Outcome<bool> {
    Err(Error::Invalid("This build doesn't update itself.".into()).into())
}

// ------------------------------------------------------------ Google Drive

#[derive(Serialize)]
pub struct Google {
    configured: bool,
    connected: bool,
    account: Option<Account>,
}

#[tauri::command]
pub async fn google(handle: AppHandle) -> Outcome<Google> {
    blocking(handle, |_, app| {
        let session = app.session();
        let connected = session.is_connected();
        if connected && lock(&app.account).is_none() {
            // Being offline shouldn't hide that an account is connected.
            *lock(&app.account) = drive::account(&session).ok();
        }
        Ok(Google {
            configured: !google_client(&app.library).id.is_empty(),
            connected,
            account: lock(&app.account).clone(),
        })
    })
    .await
}

#[tauri::command]
pub async fn connect_google(handle: AppHandle) -> Outcome<()> {
    blocking(handle, |handle, app| {
        app.cancel_sign_in.store(false, Ordering::SeqCst);
        let open = |address: &str| {
            let opened = handle.opener().open_url(address, None::<&str>);
            opened.map_err(|_| Error::Invalid("Couldn't open your browser.".into()))
        };
        app.session().connect(&open, &app.cancel_sign_in)?;
        *lock(&app.account) = None;
        app.request_sync();
        Ok(())
    })
    .await
}

#[tauri::command(async)]
pub fn cancel_google(app: State<App>) {
    app.cancel_sign_in.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn disconnect_google(handle: AppHandle) -> Outcome<()> {
    blocking(handle, |_, app| {
        app.session().disconnect()?;
        *lock(&app.account) = None;
        app.request_sync();
        Ok(())
    })
    .await
}

#[tauri::command(async)]
pub fn sync_status(app: State<App>) -> SyncStatus {
    app.status()
}

#[tauri::command(async)]
pub fn sync_activity(app: State<App>) -> Vec<Activity> {
    app.activity()
}

#[tauri::command(async)]
pub fn sync_now(app: State<App>) {
    device::ask_again();
    app.request_sync();
}

#[tauri::command(async)]
pub fn set_sync(app: State<App>, enabled: bool) -> Outcome<()> {
    let vault = app.vault()?;
    if !enabled {
        sync::disable(&vault)?;
    } else if !app.session().is_connected() {
        return Err(Error::NotConnected.into());
    } else if !sync::enabled(&vault)? {
        sync::enable(&vault)?;
    }
    app.request_sync();
    Ok(())
}

// --------------------------------------------------------------- settings

/// The part of the settings the interface may read and write.
#[derive(Serialize, Deserialize)]
pub struct Preferences {
    theme: String,
    auto_lock_minutes: u32,
    clear_clipboard_seconds: u32,
    keep_everything: bool,
    lock_on_sleep: bool,
    lock_with_screen: bool,
    lock_on_blur: bool,
    accent: String,
    start_place: String,
    sync_paused: bool,
    sync_minutes: u32,
    seen_tour: bool,
}

fn read_preferences(app: &App) -> Preferences {
    let s = app.library.settings();
    Preferences {
        theme: s.theme,
        auto_lock_minutes: s.auto_lock_minutes,
        clear_clipboard_seconds: s.clear_clipboard_seconds,
        keep_everything: s.keep_everything,
        lock_on_sleep: s.lock_on_sleep,
        lock_with_screen: s.lock_with_screen,
        lock_on_blur: s.lock_on_blur,
        accent: s.accent,
        start_place: s.start_place,
        sync_paused: s.sync_paused,
        sync_minutes: s.sync_minutes,
        seen_tour: s.seen_tour,
    }
}

/// The window's own frame, menus and file dialogs follow the app's appearance.
pub fn frame_theme(theme: &str) -> Option<Theme> {
    match theme {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    }
}

#[tauri::command(async)]
pub fn save_preferences(
    window: tauri::WebviewWindow,
    app: State<App>,
    preferences: Preferences,
) -> Outcome<()> {
    if !matches!(preferences.theme.as_str(), "system" | "light" | "dark") {
        return Err(Error::Invalid("That theme doesn't exist.".into()).into());
    }
    let mut settings = app.library.settings();
    let sync_soon = (preferences.keep_everything && !settings.keep_everything)
        || preferences.sync_paused != settings.sync_paused;
    settings.theme = preferences.theme;
    settings.auto_lock_minutes = preferences.auto_lock_minutes;
    settings.clear_clipboard_seconds = preferences.clear_clipboard_seconds;
    settings.keep_everything = preferences.keep_everything;
    settings.lock_on_sleep = preferences.lock_on_sleep;
    settings.lock_with_screen = preferences.lock_with_screen;
    settings.lock_on_blur = preferences.lock_on_blur;
    settings.accent = preferences.accent;
    settings.start_place = preferences.start_place;
    settings.sync_paused = preferences.sync_paused;
    settings.sync_minutes = preferences.sync_minutes;
    settings.seen_tour = preferences.seen_tour;
    app.library.save_settings(&settings)?;
    let _ = window.set_theme(frame_theme(&settings.theme));
    if sync_soon {
        app.request_sync();
    }
    Ok(())
}

#[tauri::command(async)]
pub fn google_client_id(app: State<App>) -> String {
    app.library.settings().google_client_id
}

/// For people who build Snugg themselves or bring their own Google project.
#[tauri::command(async)]
pub fn set_google_client(app: State<App>, id: String, secret: Hidden) -> Outcome<()> {
    // The old client's token is useless to the new one.
    app.session().disconnect()?;
    device::set_google_secret(&secret)?;
    let mut settings = app.library.settings();
    settings.google_client_id = id.trim().to_owned();
    app.library.save_settings(&settings)?;
    app.reset_session();
    Ok(())
}

#[tauri::command(async)]
pub fn rename_vault(app: State<App>, name: String) -> Outcome<()> {
    change(&app, |v| v.rename_vault(&name))?;
    Ok(app.library.remember(&*app.vault()?)?)
}

#[tauri::command]
pub async fn change_password(handle: AppHandle, current: Hidden, next: Hidden) -> Outcome<()> {
    blocking(handle, move |_, app| {
        app.vault()?.change_password(&current, &next)?;
        app.request_sync();
        Ok(())
    })
    .await
}

/// Offered right after unlocking with a recovery key.
#[tauri::command]
pub async fn reset_password(handle: AppHandle, recovery: Hidden, next: Hidden) -> Outcome<()> {
    blocking(handle, move |_, app| {
        app.vault()?.reset_password(&RecoveryKey::parse(&recovery)?, &next)?;
        app.request_sync();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn new_recovery_key(handle: AppHandle, password: Hidden) -> Outcome<Hidden> {
    blocking(handle, move |_, app| {
        let vault: Arc<Vault> = app.vault()?;
        let recovery = vault.new_recovery_key(&password)?;
        app.request_sync();
        Ok(recovery.display())
    })
    .await
}

/// Writes a recovery key to a text file the person chooses. Only a real key is
/// accepted, so the page can't use this to write anything else.
#[tauri::command]
pub async fn save_recovery_key(handle: AppHandle, key: Hidden) -> Outcome<()> {
    blocking(handle, move |handle, app| {
        let name = app.vault()?.name()?;
        let sheet = recovery_sheet(&name, &RecoveryKey::parse(&key)?);
        let dialog = handle.dialog().file().set_title("Save recovery key");
        let picked = dialog
            .set_file_name("Snugg recovery key.txt")
            .add_filter("Text", &["txt"])
            .blocking_save_file()
            .ok_or(Error::Cancelled)?;
        let path = picked
            .into_path()
            .map_err(|_| Error::Invalid("The key can't be saved there.".into()))?;
        Ok(write_private(&path, sheet.as_bytes())?)
    })
    .await
}

fn recovery_sheet(vault: &str, key: &RecoveryKey) -> Hidden {
    Zeroizing::new(format!(
        "Snugg recovery key\r\n\r\nVault: {vault}\r\n\r\n{}\r\n\r\n\
         Anyone with this key and a copy of the vault can open it. Print this file or\r\n\
         move it to a USB stick, then delete it from this computer.\r\n\r\n\
         To use it, choose \"Forgot the password?\" when Snugg asks for your password.\r\n",
        *key.display()
    ))
}

/// Writes a file that other accounts on this computer can't read.
fn write_private(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    // A file that was already there keeps its old permissions until now. Some
    // memory sticks have none to set, and that's no reason to fail.
    #[cfg(unix)]
    let _ = file.set_permissions(std::os::unix::fs::PermissionsExt::from_mode(0o600));
    file.write_all(data)?;
    file.sync_all()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_recovery_key_reads_back_and_is_private() {
        let key = RecoveryKey::generate();
        let path = std::env::temp_dir().join(format!("snugg-{}.txt", crypto::new_id()));
        std::fs::write(&path, "something longer that was here before".repeat(40)).unwrap();
        write_private(&path, recovery_sheet("Home", &key).as_bytes()).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        std::fs::remove_file(&path).unwrap();
        assert!(text.starts_with("Snugg recovery key") && text.contains("Vault: Home"));
        assert!(!text.contains("here before"));
        let line = text.lines().find(|l| l.matches('-').count() == 10).unwrap();
        assert_eq!(*RecoveryKey::parse(line).unwrap().display(), *key.display());
    }

    #[test]
    fn notes_can_only_open_harmless_links() {
        for good in ["https://example.com/a?b=c", "HTTP://example.com", "mailto:a@example.com"] {
            assert!(safe_link(good), "{good}");
        }
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "/bin/sh", "", "https://a b", "x"]
        {
            assert!(!safe_link(bad), "{bad}");
        }
    }
}
