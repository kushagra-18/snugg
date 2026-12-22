//! An unlocked vault.

use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, Row, params_from_iter};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::crypto::{self, Decryptor, Keys, Kind, RecoveryKey, VaultHeader, new_id};
use crate::error::{Error, Result};
use crate::media;
use crate::search::{self, Found, Search, Subject};
use crate::store::{self, Operation, Secret, Set, Version};

const KEPT_VERSIONS: usize = 20;
const EDIT_RUN: i64 = 5 * 60 * 1000;
const RECENT: i64 = 30 * 24 * 60 * 60 * 1000;

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

pub struct Vault {
    dir: PathBuf,
    id: String,
    pub(crate) keys: Keys,
    header: Mutex<VaultHeader>,
    db: Mutex<Connection>,
    device: String,
    closed: AtomicBool,
    stop_import: AtomicBool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CloudState {
    /// This vault doesn't sync.
    Local,
    Pending,
    Synced,
    /// Known, but the file itself isn't on this device.
    CloudOnly,
}

#[derive(Clone, Debug, Serialize)]
pub struct Item {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub mime: String,
    pub size: u64,
    pub favorite: bool,
    pub tags: Vec<String>,
    pub excerpt: String,
    pub created_at: i64,
    pub modified_at: i64,
    pub trashed_at: Option<i64>,
    /// Changes whenever the thumbnail does, so it doubles as a cache key.
    pub thumb: Option<String>,
    pub cloud: CloudState,
    /// Edited in two places at once, and nobody has chosen yet.
    pub conflict: bool,
    pub expires: Option<String>,
    /// Kept on this device even when other files stay in the cloud.
    pub pinned: bool,
    /// Set in search results.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub found: Option<Found>,
    #[serde(skip)]
    pub object: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ItemDetail {
    #[serde(flatten)]
    pub item: Item,
    pub note: String,
    pub body: Option<String>,
    /// Concealed values are blank here. They are read one at a time.
    pub secret: Option<Secret>,
    pub collections: Vec<String>,
    pub versions: Vec<VersionInfo>,
    /// The version on screen. Saving names it, so an edit that arrived in the
    /// meantime is noticed instead of replaced.
    pub version: Option<String>,
    pub conflicts: Vec<Conflict>,
    pub attachments: Vec<Item>,
}

/// The other side of a conflict.
#[derive(Debug, Serialize)]
pub struct Conflict {
    pub version: String,
    pub at: i64,
    pub body: Option<String>,
    /// Which fields of a secret differ. Values stay hidden.
    pub differs: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Settle {
    /// Keep what's current. The other version stays in history.
    Mine,
    /// Switch to the other version. The current one stays in history.
    Theirs,
    /// Keep the current one here and give the other its own item.
    Both,
}

#[derive(Debug, Default, Serialize)]
pub struct Storage {
    pub files: u64,
    pub bytes: u64,
    /// Files this vault refers to that aren't on this device.
    pub elsewhere: u64,
}

#[derive(Debug, Default, Serialize)]
pub struct Checkup {
    pub checked: usize,
    /// Names of items whose stored data failed its check.
    pub damaged: Vec<String>,
    pub elsewhere: usize,
}

#[derive(Debug, Serialize)]
pub struct VersionInfo {
    pub id: String,
    pub at: i64,
    pub size: u64,
    pub current: bool,
}

#[derive(Debug, Serialize)]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub count: u64,
    pub pinned: bool,
}

#[derive(Debug, Serialize)]
pub struct Overview {
    pub name: String,
    pub counts: BTreeMap<String, u64>,
    pub collections: Vec<Collection>,
    pub tags: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Query {
    pub view: String,
    pub collection: Option<String>,
    pub tag: Option<String>,
    pub search: String,
    pub sort: String,
    pub descending: bool,
    /// image, video, audio, pdf, text, note or secret.
    pub kind: Option<String>,
    /// Only things added in the last this many days.
    pub days: Option<u32>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Patch {
    pub name: Option<String>,
    pub favorite: Option<bool>,
    pub tags: Option<Vec<String>>,
    pub note: Option<String>,
}

#[derive(Debug, Default, Serialize)]
pub struct ImportReport {
    pub added: Vec<String>,
    pub failed: Vec<(String, String)>,
    pub cancelled: bool,
}

fn view_clause(view: &str) -> &'static str {
    match view {
        "media" => {
            "trashed_at IS NULL AND kind = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%')"
        }
        "documents" => {
            "trashed_at IS NULL AND kind = 'file'
             AND mime NOT LIKE 'image/%' AND mime NOT LIKE 'video/%'"
        }
        "notes" => "trashed_at IS NULL AND kind = 'note'",
        "secrets" => "trashed_at IS NULL AND kind = 'secret'",
        "favorites" => "trashed_at IS NULL AND favorite",
        "recent" => "trashed_at IS NULL AND created_at > :since",
        "trash" => "trashed_at IS NOT NULL",
        "conflicts" => "trashed_at IS NULL AND conflict",
        "expiring" => "trashed_at IS NULL AND expires <= date('now', 'localtime', '+30 days')",
        _ => "trashed_at IS NULL",
    }
}

fn clean_name(name: &str) -> Result<String> {
    let name: String = name.trim().chars().filter(|c| !c.is_control()).take(255).collect();
    if name.is_empty() { Err(Error::invalid("Give it a name first.")) } else { Ok(name) }
}

fn item(id: &str) -> String {
    format!("item:{id}")
}

fn set(entity: &str, field: impl Into<String>, value: impl Into<Value>) -> Set {
    (entity.to_owned(), field.into(), value.into())
}

pub(crate) fn write_atomically(path: &Path, bytes: &[u8]) -> Result<()> {
    let temporary = path.with_extension(format!("{}.tmp", &new_id()[..8]));
    let mut file = File::create(&temporary)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&temporary, path)?;
    Ok(())
}

impl Vault {
    // ------------------------------------------------------------ lifecycle

    pub fn create(root: &Path, name: &str, password: &str) -> Result<(Self, RecoveryKey)> {
        let name = clean_name(name)?;
        let (header, keys, recovery) = VaultHeader::create(password, now())?;
        let vault = Self::install(root, header, keys)?;
        vault.commit(vec![set("vault", "name", name)])?;
        Ok((vault, recovery))
    }

    /// Writes a verified header into `root` and opens the vault there.
    pub fn install(root: &Path, header: VaultHeader, keys: Keys) -> Result<Self> {
        header.verify(&keys)?;
        let dir = root.join(&header.vault_id);
        fs::create_dir_all(dir.join("objects"))?;
        write_atomically(&dir.join("vault.header"), &header.to_bytes())?;
        Self::open(&dir, header, keys)
    }

    pub fn read_header(dir: &Path) -> Result<VaultHeader> {
        VaultHeader::parse(&fs::read(dir.join("vault.header"))?)
    }

    pub fn open(dir: &Path, header: VaultHeader, keys: Keys) -> Result<Self> {
        let db = store::open(&dir.join("index.db"), &keys.database)?;
        fs::create_dir_all(dir.join("objects"))?;
        for entry in fs::read_dir(dir.join("objects"))?.flatten() {
            // Leftovers from an interrupted write. Finished objects never end in .tmp.
            if entry.path().extension().is_some_and(|e| e == "tmp") {
                fs::remove_file(entry.path())?;
            }
        }
        let device = store::meta(&db, "device")?.ok_or(Error::Tampered)?;
        Ok(Self {
            dir: dir.to_owned(),
            id: header.vault_id.clone(),
            keys,
            header: Mutex::new(header),
            db: Mutex::new(db),
            device,
            closed: AtomicBool::new(false),
            stop_import: AtomicBool::new(false),
        })
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn keys(&self) -> &Keys {
        &self.keys
    }

    /// Makes background work stop at its next step. Keys are wiped when the
    /// last reference is dropped.
    pub fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
    }

    pub fn ensure_open(&self) -> Result<()> {
        if self.closed.load(Ordering::SeqCst) { Err(Error::Locked) } else { Ok(()) }
    }

    pub(crate) fn db(&self) -> Result<MutexGuard<'_, Connection>> {
        self.ensure_open()?;
        Ok(self.db.lock().unwrap_or_else(|poisoned| poisoned.into_inner()))
    }

    pub fn header(&self) -> VaultHeader {
        self.header.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    pub fn replace_header(&self, next: VaultHeader) -> Result<()> {
        if next.vault_id != self.id {
            return Err(Error::Tampered);
        }
        next.verify(&self.keys)?;
        let mut current = self.header.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        write_atomically(&self.dir.join("vault.header"), &next.to_bytes())?;
        *current = next;
        Ok(())
    }

    pub fn change_password(&self, current: &str, next: &str) -> Result<()> {
        let header = self.header();
        header.unlock_with_password(current)?;
        self.replace_header(header.with_password(&self.keys, next)?)
    }

    /// For someone who has just unlocked with their recovery key.
    pub fn reset_password(&self, recovery: &RecoveryKey, next: &str) -> Result<()> {
        let header = self.header();
        header.unlock_with_recovery(recovery)?;
        self.replace_header(header.with_password(&self.keys, next)?)
    }

    pub fn new_recovery_key(&self, password: &str) -> Result<RecoveryKey> {
        let header = self.header();
        header.unlock_with_password(password)?;
        let (next, recovery) = header.with_new_recovery(&self.keys);
        self.replace_header(next)?;
        Ok(recovery)
    }

    // --------------------------------------------------------------- writes

    pub(crate) fn commit(&self, sets: Vec<Set>) -> Result<()> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        let operation = Operation {
            v: 1,
            device: self.device.clone(),
            lamport: store::lamport(&tx)? + 1,
            sets,
        };
        store::apply(&tx, &operation)?;
        if store::meta(&tx, "sync")?.is_some() {
            let id = new_id();
            let plain = Zeroizing::new(serde_json::to_vec(&operation)?);
            let data = crypto::encrypt_bytes(&self.keys, Kind::Operation, &id, &plain)?;
            tx.execute("INSERT INTO outbox (id, data) VALUES (?1, ?2)", (&id, data))?;
            for (entity, ..) in &operation.sets {
                tx.execute("INSERT OR IGNORE INTO dirty VALUES (?1, ?2)", [&id, entity])?;
            }
        }
        tx.commit()?;
        let garbage = Self::garbage(&db)?;
        self.remove_local(&garbage);
        // The list is for telling the cloud. A vault that has never been
        // there only needs to remember files it couldn't remove yet.
        if store::meta(&db, "ever_synced")?.is_none() {
            for object in garbage.iter().filter(|o| !self.has_object(o)) {
                db.execute("DELETE FROM garbage WHERE object = ?1", [object])?;
            }
        }
        Ok(())
    }

    pub(crate) fn garbage(db: &Connection) -> Result<Vec<String>> {
        let mut statement = db.prepare_cached("SELECT object FROM garbage")?;
        Ok(statement.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
    }

    pub fn remove_local(&self, objects: &[String]) {
        for object in objects {
            // Already gone is fine, and anything else is retried on the next write.
            let _ = fs::remove_file(self.object_path(object));
        }
    }

    pub fn rename_vault(&self, name: &str) -> Result<()> {
        self.commit(vec![set("vault", "name", clean_name(name)?)])
    }

    pub fn name(&self) -> Result<String> {
        let name = store::register(&*self.db()?, "vault", "name")?;
        Ok(name.and_then(|r| r.0.as_str().map(str::to_owned)).unwrap_or_else(|| "Vault".into()))
    }

    pub fn update(&self, id: &str, patch: Patch) -> Result<()> {
        self.row(id)?;
        let entity = item(id);
        let mut sets = Vec::new();
        if let Some(name) = patch.name {
            sets.push(set(&entity, "name", clean_name(&name)?));
        }
        if let Some(tags) = patch.tags {
            let mut clean: Vec<String> = Vec::new();
            for tag in tags {
                let tag: String = tag.trim().trim_start_matches('#').chars().take(40).collect();
                if !tag.is_empty() && !clean.iter().any(|t| t.eq_ignore_ascii_case(&tag)) {
                    clean.push(tag);
                }
            }
            sets.push(set(&entity, "tags", clean));
        }
        if let Some(note) = patch.note {
            sets.push(set(&entity, "note", note));
        }
        if !sets.is_empty() {
            sets.push(set(&entity, "modified_at", now()));
        }
        // Starring something isn't an edit, so it leaves the date alone.
        if let Some(favorite) = patch.favorite {
            sets.push(set(&entity, "favorite", favorite));
        }
        if sets.is_empty() { Ok(()) } else { self.commit(sets) }
    }

    pub fn set_favorite(&self, ids: &[String], favorite: bool) -> Result<()> {
        self.commit(ids.iter().map(|id| set(&item(id), "favorite", favorite)).collect())
    }

    pub fn trash(&self, ids: &[String]) -> Result<()> {
        self.commit(ids.iter().map(|id| set(&item(id), "trashed_at", now())).collect())
    }

    pub fn restore(&self, ids: &[String]) -> Result<()> {
        self.commit(ids.iter().map(|id| set(&item(id), "trashed_at", Value::Null)).collect())
    }

    /// Permanently deletes items. Only things already in the trash qualify.
    pub fn purge(&self, ids: &[String]) -> Result<()> {
        for id in ids {
            if self.row(id)?.trashed_at.is_none() {
                return Err(Error::invalid("Move it to the trash first."));
            }
        }
        self.commit(ids.iter().map(|id| set(&item(id), "deleted", true)).collect())
    }

    pub fn empty_trash(&self) -> Result<()> {
        let query = Query { view: "trash".into(), ..Query::default() };
        let ids: Vec<String> = self.list(&query)?.into_iter().map(|i| i.id).collect();
        if ids.is_empty() { Ok(()) } else { self.purge(&ids) }
    }

    pub fn create_collection(&self, name: &str) -> Result<String> {
        let id = new_id();
        let entity = format!("collection:{id}");
        self.commit(vec![
            set(&entity, "name", clean_name(name)?),
            set(&entity, "created_at", now()),
        ])?;
        Ok(id)
    }

    pub fn rename_collection(&self, id: &str, name: &str) -> Result<()> {
        self.commit(vec![set(&format!("collection:{id}"), "name", clean_name(name)?)])
    }

    /// Items in the collection stay in the vault.
    pub fn delete_collection(&self, id: &str) -> Result<()> {
        self.commit(vec![set(&format!("collection:{id}"), "deleted", true)])
    }

    pub fn set_membership(&self, ids: &[String], collection: &str, member: bool) -> Result<()> {
        let field = format!("in:{collection}");
        self.commit(ids.iter().map(|id| set(&item(id), field.as_str(), member)).collect())
    }

    /// Copies items, contents included. Each copy is encrypted under its own
    /// id, so deleting one never affects the other.
    pub fn duplicate(&self, ids: &[String]) -> Result<Vec<String>> {
        let mut copies = Vec::new();
        for id in ids {
            let row = self.row(id)?;
            let (versions, current) = self.versions_of(id)?;
            let mut version = versions
                .into_iter()
                .find(|v| Some(&v.0) == current.as_ref())
                .ok_or(Error::NotFound)?
                .1;
            (version.at, version.began) = (now(), now());
            (version.parent, version.merged) = (Some(String::new()), Vec::new());
            if let Some(object) = &version.object {
                version.object = Some(self.copy_object(object, version.size)?);
            }
            let (copy, mut sets) =
                self.new_item(&row.kind, &copy_name(&row.name), &row.mime, version);
            let (from, to) = (item(id), item(&copy));
            if let Some(thumb) = row.thumb.filter(|t| self.has_object(t)) {
                let mut picture = Vec::new();
                self.open_object(&thumb)?.read_to_end(&mut picture).map_err(crypto::unwrap_io)?;
                let object = new_id();
                self.write_object(&object, picture.len() as u64, &mut &picture[..])?;
                sets.push(set(&to, "thumb", object));
            }
            sets.push(set(&to, "tags", row.tags));
            {
                let db = self.db()?;
                if let Some((note, ..)) = store::register(&db, &from, "note")? {
                    sets.push(set(&to, "note", note));
                }
                let mut statement =
                    db.prepare_cached("SELECT collection FROM membership WHERE item = ?1")?;
                for collection in statement.query_map([id], |r| r.get::<_, String>(0))? {
                    sets.push(set(&to, format!("in:{}", collection?), true));
                }
            }
            self.commit(sets)?;
            copies.push(copy);
        }
        Ok(copies)
    }

    fn copy_object(&self, object: &str, len: u64) -> Result<String> {
        let copy = new_id();
        self.write_object(&copy, len, &mut self.open_object(object)?)?;
        Ok(copy)
    }

    fn new_item(&self, kind: &str, name: &str, mime: &str, version: Version) -> (String, Vec<Set>) {
        let id = new_id();
        let entity = item(&id);
        let version_id = new_id();
        let sets = vec![
            set(&entity, "kind", kind),
            set(&entity, "name", name),
            set(&entity, "mime", mime),
            set(&entity, "created_at", version.at),
            set(&entity, "modified_at", version.at),
            set(&entity, format!("v:{version_id}"), json!(version)),
            set(&entity, "current", version_id),
        ];
        (id, sets)
    }

    pub fn create_note(&self, name: &str, body: &str, collection: Option<&str>) -> Result<String> {
        self.create_written("note", "text/markdown", name, Some(body.into()), None, collection)
    }

    pub fn create_secret(
        &self,
        name: &str,
        secret: Secret,
        collection: Option<&str>,
    ) -> Result<String> {
        let mime = "application/x-secret";
        self.create_written("secret", mime, name, None, Some(secret), collection)
    }

    fn create_written(
        &self,
        kind: &str,
        mime: &str,
        name: &str,
        body: Option<String>,
        secret: Option<Secret>,
        collection: Option<&str>,
    ) -> Result<String> {
        let version = written(now(), now(), body, secret);
        let (id, mut sets) = self.new_item(kind, &clean_name(name)?, mime, version);
        if let Some(collection) = collection {
            sets.push(set(&item(&id), format!("in:{collection}"), true));
        }
        self.commit(sets)?;
        Ok(id)
    }

    /// `base` is the version the edit started from. Returns the version that is
    /// now current, which is the base of the next edit.
    pub fn save_note(&self, id: &str, name: &str, body: &str, base: &str) -> Result<String> {
        self.save_written(id, "note", name, Some(body.into()), None, base)
    }

    pub fn save_secret(&self, id: &str, name: &str, secret: Secret, base: &str) -> Result<String> {
        self.save_written(id, "secret", name, None, Some(secret), base)
    }

    fn save_written(
        &self,
        id: &str,
        kind: &str,
        name: &str,
        body: Option<String>,
        secret: Option<Secret>,
        base: &str,
    ) -> Result<String> {
        let row = self.row(id)?;
        if row.kind != kind {
            return Err(Error::NotFound);
        }
        let entity = item(id);
        let name = clean_name(name)?;
        let mut sets = Vec::new();
        if name != row.name {
            sets.push(set(&entity, "name", name));
        }
        let (versions, _) = self.versions_of(id)?;
        let mut result = base.to_owned();
        let previous = versions.iter().find(|v| v.0 == base);
        let unchanged = previous.is_some_and(|(_, v, _)| v.body == body && v.secret == secret);
        if !unchanged {
            let at = now();
            let continues =
                previous.filter(|(_, v, device)| *device == self.device && at - v.began < EDIT_RUN);
            let began = continues.map_or(at, |(_, v, _)| v.began);
            let version_id = new_id();
            let mut version = written(at, began, body, secret);
            // Replacing a version means standing where it stood.
            (version.parent, version.merged) = match continues {
                Some((_, v, _)) => (Some(v.parent.clone().unwrap_or_default()), v.merged.clone()),
                None => (Some(base.to_owned()), Vec::new()),
            };
            sets.push(set(&entity, format!("v:{version_id}"), json!(version)));
            sets.push(set(&entity, "current", version_id.as_str()));
            result = version_id;
            let replaced = continues.map(|v| v.0.clone());
            if let Some(replaced) = &replaced {
                sets.push(set(&entity, format!("v:{replaced}"), Value::Null));
            }
            // History is trimmed from its oldest end. The other side of an
            // unsettled conflict isn't part of it yet, so it stays.
            let line = store::ancestry(&versions, base);
            let unlinked = versions.iter().filter(|v| v.1.parent.is_none()).map(|v| &v.0);
            let unlinked: Vec<&String> = unlinked.filter(|id| !line.contains(id)).collect();
            let history = line.iter().chain(unlinked).filter(|id| Some(*id) != replaced.as_ref());
            let history = history.filter(|id| versions.iter().any(|v| v.0 == **id));
            for old in history.skip(KEPT_VERSIONS - 1) {
                sets.push(set(&entity, format!("v:{old}"), Value::Null));
            }
        }
        if sets.is_empty() {
            return Ok(result);
        }
        sets.push(set(&entity, "modified_at", now()));
        self.commit(sets)?;
        Ok(result)
    }

    /// Restoring writes a new version with the old content, so everything that
    /// came after it stays in history.
    pub fn restore_version(&self, id: &str, version: &str) -> Result<()> {
        let (versions, current) = self.versions_of(id)?;
        let old = versions.iter().find(|v| v.0 == version).ok_or(Error::NotFound)?;
        if current.as_deref() == Some(version) {
            return Ok(());
        }
        self.write_version(id, old.1.clone(), current, Vec::new())
    }

    fn write_version(
        &self,
        id: &str,
        mut version: Version,
        parent: Option<String>,
        merged: Vec<String>,
    ) -> Result<()> {
        let at = now();
        (version.at, version.began) = (at, at);
        (version.parent, version.merged) = (parent, merged);
        let (entity, version_id) = (item(id), new_id());
        self.commit(vec![
            set(&entity, format!("v:{version_id}"), json!(version)),
            set(&entity, "current", version_id),
            set(&entity, "modified_at", at),
        ])
    }

    /// Settles one conflicting version. Whichever way it goes, both stay in
    /// history.
    pub fn settle(&self, id: &str, other: &str, how: Settle) -> Result<()> {
        let row = self.row(id)?;
        let (versions, current) = self.versions_of(id)?;
        let find = |id: &str| versions.iter().find(|v| v.0 == id).map(|v| v.1.clone());
        let theirs = find(other).ok_or(Error::NotFound)?;
        let current = current.ok_or(Error::NotFound)?;
        let mine = find(&current).ok_or(Error::NotFound)?;
        if how == Settle::Both {
            let mut copy = theirs.clone();
            (copy.parent, copy.merged) = (Some(String::new()), Vec::new());
            let (_, sets) = self.new_item(&row.kind, &copy_name(&row.name), &row.mime, copy);
            self.commit(sets)?;
        }
        let kept = if how == Settle::Theirs { theirs } else { mine };
        self.write_version(id, kept, Some(current), vec![other.to_owned()])
    }

    // --------------------------------------------------------------- import

    /// Encrypts files into the vault. Originals are never touched. A folder
    /// becomes a collection unless one is already chosen.
    pub fn import(
        &self,
        paths: &[PathBuf],
        collection: Option<&str>,
        progress: &dyn Fn(usize, usize),
    ) -> Result<ImportReport> {
        self.stop_import.store(false, Ordering::SeqCst);
        let mut files: Vec<(PathBuf, Option<String>)> = Vec::new();
        for path in paths {
            if path.is_dir() {
                let mut found = Vec::new();
                walk(path, &mut found, 0);
                if found.is_empty() {
                    continue;
                }
                let target = match (collection, path.file_name()) {
                    (Some(chosen), _) => Some(chosen.to_owned()),
                    (None, Some(name)) => Some(self.create_collection(&name.to_string_lossy())?),
                    (None, None) => None,
                };
                files.extend(found.into_iter().map(|file| (file, target.clone())));
            } else {
                files.push((path.clone(), collection.map(str::to_owned)));
            }
        }
        let mut report = ImportReport::default();
        for (index, (path, target)) in files.iter().enumerate() {
            progress(index, files.len());
            match self.import_file(path, target.as_deref()) {
                Ok(id) => report.added.push(id),
                Err(Error::Locked) => return Err(Error::Locked),
                Err(_) if self.stop_import.load(Ordering::SeqCst) => {
                    report.cancelled = true;
                    break;
                }
                Err(error) => {
                    let name = path.file_name().unwrap_or_default().to_string_lossy();
                    report.failed.push((name.into_owned(), error.to_string()));
                }
            }
        }
        progress(files.len(), files.len());
        Ok(report)
    }

    /// Stops a running import, even partway through a large file. Files that
    /// were already finished stay.
    pub fn cancel_import(&self) {
        self.stop_import.store(true, Ordering::SeqCst);
    }

    fn import_file(&self, path: &Path, collection: Option<&str>) -> Result<String> {
        self.ensure_open()?;
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        let name = clean_name(&name)?;
        let file = File::open(path)?;
        let info = file.metadata()?;
        if !info.is_file() {
            return Err(Error::invalid("Only regular files can be added."));
        }
        let mime = media::mime_for(&name);
        let object = new_id();
        let mut source = Stoppable(BufReader::new(file), &self.stop_import);
        self.write_object(&object, info.len(), &mut source)?;

        let mut version = written(now(), now(), None, None);
        version.size = info.len();
        version.object = Some(object.clone());
        let (id, mut sets) = self.new_item("file", &name, mime, version);
        if mime.starts_with("image/") {
            let thumb = File::open(path).ok().and_then(|f| media::thumbnail(BufReader::new(f)));
            if let Some(thumb) = thumb {
                let thumb_id = new_id();
                self.write_object(&thumb_id, thumb.len() as u64, &mut &thumb[..])?;
                sets.push(set(&item(&id), "thumb", thumb_id));
            }
        }
        if let Some(collection) = collection {
            sets.push(set(&item(&id), format!("in:{collection}"), true));
        }
        if let Err(error) = self.commit(sets) {
            self.remove_local(&[object]);
            return Err(error);
        }
        Ok(id)
    }

    /// Stores a thumbnail the interface drew, for formats only the webview can
    /// decode. The image is decoded and re-encoded here, never stored as given.
    pub fn set_thumbnail(&self, id: &str, image: &[u8]) -> Result<()> {
        if self.row(id)?.thumb.is_some() {
            return Ok(());
        }
        let thumb = media::thumbnail(std::io::Cursor::new(image))
            .ok_or_else(|| Error::invalid("That thumbnail isn't an image."))?;
        let object = new_id();
        self.write_object(&object, thumb.len() as u64, &mut &thumb[..])?;
        self.commit(vec![set(&item(id), "thumb", object)])
    }

    // -------------------------------------------------------------- objects

    pub(crate) fn object_path(&self, object: &str) -> PathBuf {
        debug_assert!(crypto::is_id(object));
        self.dir.join("objects").join(format!("{object}.enc"))
    }

    pub fn has_object(&self, object: &str) -> bool {
        self.object_path(object).exists()
    }

    fn write_object(&self, object: &str, len: u64, source: &mut dyn Read) -> Result<()> {
        self.receive_object(object, |file| {
            crypto::encrypt(&self.keys, Kind::Object, object, len, source, file)
        })
    }

    /// Writes ciphertext to a temporary file, checks it opens, then moves it
    /// into place. A half-written or corrupt object is never visible.
    pub(crate) fn receive_object(
        &self,
        object: &str,
        write: impl FnOnce(&mut dyn Write) -> Result<()>,
    ) -> Result<()> {
        if !crypto::is_id(object) {
            return Err(Error::Tampered);
        }
        let path = self.object_path(object);
        let temporary = path.with_extension("tmp");
        let result = (|| {
            let mut file = std::io::BufWriter::new(File::create(&temporary)?);
            write(&mut file)?;
            let file = file.into_inner().map_err(|e| Error::Io(e.into_error()))?;
            file.sync_all()?;
            drop(file);
            Decryptor::open(&self.keys, Kind::Object, object, File::open(&temporary)?)?
                .verify_all()?;
            self.ensure_open()?;
            fs::rename(&temporary, &path)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        result
    }

    pub fn open_object(&self, object: &str) -> Result<Decryptor<File>> {
        self.ensure_open()?;
        if !crypto::is_id(object) {
            return Err(Error::NotFound);
        }
        let file = File::open(self.object_path(object)).map_err(|error| match error.kind() {
            std::io::ErrorKind::NotFound => Error::NotDownloaded,
            _ => Error::Io(error),
        })?;
        Decryptor::open(&self.keys, Kind::Object, object, file)
    }

    /// Every object the vault still refers to.
    pub(crate) fn live_objects(&self) -> Result<Vec<String>> {
        let db = self.db()?;
        let mut statement = db.prepare(
            "SELECT json_extract(value, '$.object') FROM registers
               WHERE field >= 'v:' AND field < 'v;' AND value <> 'null'
             UNION SELECT json_extract(value, '$') FROM registers WHERE field = 'thumb'",
        )?;
        let rows = statement.query_map([], |r| r.get::<_, Option<String>>(0))?;
        let mut out = Vec::new();
        for row in rows {
            out.extend(row?.filter(|id| crypto::is_id(id)));
        }
        Ok(out)
    }

    /// What to download when files otherwise stay in the cloud: thumbnails,
    /// and whatever was asked to be kept here.
    pub(crate) fn kept_objects(&self) -> Result<Vec<String>> {
        let db = self.db()?;
        let mut statement = db.prepare(
            "SELECT thumb FROM items WHERE thumb IS NOT NULL
             UNION SELECT object FROM items WHERE object IS NOT NULL AND (
                 'item:' || id IN (SELECT entity FROM pins) OR id IN (
                     SELECT item FROM membership WHERE 'collection:' || collection IN
                         (SELECT entity FROM pins)))",
        )?;
        Ok(statement.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
    }

    /// Asks for items and collections to be kept on this device, or not. This
    /// is about the device, so it never syncs.
    pub fn set_pinned(&self, entities: &[String], pinned: bool) -> Result<()> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        for entity in entities {
            let sql = if pinned {
                "INSERT OR IGNORE INTO pins VALUES (?1)"
            } else {
                "DELETE FROM pins WHERE entity = ?1"
            };
            tx.execute(sql, [entity])?;
        }
        Ok(tx.commit()?)
    }

    pub fn storage(&self) -> Result<Storage> {
        let mut storage = Storage::default();
        for entry in fs::read_dir(self.dir.join("objects"))?.flatten() {
            storage.files += 1;
            storage.bytes += entry.metadata().map_or(0, |m| m.len());
        }
        let live = self.live_objects()?;
        storage.elsewhere = live.iter().filter(|o| !self.has_object(o)).count() as u64;
        Ok(storage)
    }

    /// Decrypts and authenticates everything stored here, and changes nothing.
    pub fn check(&self, progress: &dyn Fn(usize, usize)) -> Result<Checkup> {
        let mut checkup = Checkup::default();
        {
            let db = self.db()?;
            let mut statement = db.prepare("PRAGMA cipher_integrity_check")?;
            let bad = statement.query_map([], |r| r.get::<_, String>(0))?.count();
            let fine: String = db.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
            if bad > 0 || fine != "ok" {
                checkup.damaged.push("The vault's index".into());
            }
        }
        let live = self.live_objects()?;
        for (done, object) in live.iter().enumerate() {
            self.ensure_open()?;
            progress(done, live.len());
            if !self.has_object(object) {
                checkup.elsewhere += 1;
                continue;
            }
            checkup.checked += 1;
            if let Err(error) = self.open_object(object).and_then(|mut o| o.verify_all()) {
                if matches!(error, Error::Locked) {
                    return Err(error);
                }
                let owner = self
                    .db()?
                    .query_row(
                        "SELECT name FROM items WHERE object = ?1 OR thumb = ?1",
                        [object],
                        |r| r.get(0),
                    )
                    .optional()?;
                checkup.damaged.push(owner.unwrap_or_else(|| "An earlier version".into()));
            }
        }
        Ok(checkup)
    }

    // ---------------------------------------------------------------- reads

    fn read_row(&self, row: &Row, syncing: bool) -> rusqlite::Result<Item> {
        let id: String = row.get("id")?;
        let object: Option<String> = row.get("object")?;
        let present = object.as_ref().is_none_or(|o| self.has_object(o));
        let cloud = if !present {
            CloudState::CloudOnly
        } else if !syncing {
            CloudState::Local
        } else if row.get("pending")? {
            CloudState::Pending
        } else {
            CloudState::Synced
        };
        Ok(Item {
            id,
            kind: row.get("kind")?,
            name: row.get("name")?,
            mime: row.get("mime")?,
            size: row.get::<_, i64>("size")? as u64,
            favorite: row.get("favorite")?,
            tags: serde_json::from_str(&row.get::<_, String>("tags")?).unwrap_or_default(),
            excerpt: row.get("excerpt")?,
            created_at: row.get("created_at")?,
            modified_at: row.get("modified_at")?,
            trashed_at: row.get("trashed_at")?,
            thumb: row.get("thumb")?,
            cloud,
            conflict: row.get("conflict")?,
            expires: row.get("expires")?,
            pinned: row.get("pinned")?,
            found: None,
            object,
        })
    }

    const SELECT: &str = "SELECT *, (
        EXISTS (SELECT 1 FROM dirty WHERE entity = 'item:' || items.id)
        OR (object IS NOT NULL AND object NOT IN (SELECT object FROM uploaded))
    ) AS pending, ('item:' || id IN (SELECT entity FROM pins)) AS pinned FROM items";

    pub fn row(&self, id: &str) -> Result<Item> {
        let db = self.db()?;
        let syncing = store::meta(&db, "sync")?.is_some();
        db.prepare_cached(&format!("{} WHERE id = ?1", Self::SELECT))?
            .query_row([id], |row| self.read_row(row, syncing))
            .optional()?
            .ok_or(Error::NotFound)
    }

    pub fn list(&self, query: &Query) -> Result<Vec<Item>> {
        let db = self.db()?;
        let syncing = store::meta(&db, "sync")?.is_some();
        let mut values: Vec<rusqlite::types::Value> = Vec::new();
        let mut sql = format!("{} WHERE {}", Self::SELECT, view_clause(&query.view));
        sql = sql.replace(":since", &(now() - RECENT).to_string());
        if let Some(collection) = &query.collection {
            sql += " AND id IN (SELECT item FROM membership WHERE collection = ?)";
            values.push(collection.clone().into());
        }
        if let Some(tag) = &query.tag {
            sql += " AND EXISTS (SELECT 1 FROM json_each(items.tags) WHERE value = ?)";
            values.push(tag.clone().into());
        }
        sql += match query.kind.as_deref() {
            Some("image") => " AND mime LIKE 'image/%'",
            Some("video") => " AND mime LIKE 'video/%'",
            Some("audio") => " AND mime LIKE 'audio/%'",
            Some("pdf") => " AND mime = 'application/pdf'",
            Some("text") => " AND kind = 'file' AND mime LIKE 'text/%'",
            Some("note") => " AND kind = 'note'",
            Some("secret") => " AND kind = 'secret'",
            _ => "",
        };
        if let Some(days) = query.days {
            sql += &format!(" AND created_at > {}", now() - i64::from(days) * 86_400_000);
        }
        let column = match query.sort.as_str() {
            "name" => "name COLLATE NOCASE",
            "size" => "size",
            "kind" => "kind, mime",
            "modified" => "modified_at",
            _ => "created_at",
        };
        let direction = if query.descending { "DESC" } else { "ASC" };
        sql += &format!(
            " ORDER BY {}, name COLLATE NOCASE, id",
            column.split(", ").map(|c| format!("{c} {direction}")).collect::<Vec<_>>().join(", ")
        );
        let mut statement = db.prepare_cached(&sql)?;
        let values = params_from_iter(values);
        let Some(search) = Search::new(&query.search) else {
            let rows = statement.query_map(values, |r| self.read_row(r, syncing))?;
            return Ok(rows.collect::<rusqlite::Result<_>>()?);
        };
        let collections = Self::collection_names(&db)?;
        let mut rows = statement.query(values)?;
        let mut items = Vec::new();
        while let Some(row) = rows.next()? {
            let id: String = row.get("id")?;
            let (name, text): (String, String) = (row.get("name")?, row.get("search")?);
            let tags: Vec<String> =
                serde_json::from_str(&row.get::<_, String>("tags")?).unwrap_or_default();
            let (kind, mime): (String, String) = (row.get("kind")?, row.get("mime")?);
            let found = search.find(&Subject {
                name: &name,
                tags: &tags,
                collections: collections.get(&id).map_or(&[], Vec::as_slice),
                // The name comes first in the searchable text.
                text: text.split_once('\n').map_or("", |t| t.1),
                kind: if kind == "file" { mime.trim_start_matches("application/") } else { "" },
            });
            if let Some(found) = found {
                items.push((found, self.read_row(row, syncing)?));
            }
        }
        search::settle(&mut items, |i| &i.0);
        Ok(items.into_iter().map(|(f, item)| Item { found: Some(f), ..item }).collect())
    }

    /// The names of the collections each item is in.
    fn collection_names(db: &Connection) -> Result<HashMap<String, Vec<String>>> {
        let mut statement = db.prepare_cached(
            "SELECT m.item, json_extract(r.value, '$') FROM membership m JOIN registers r
             ON r.entity = 'collection:' || m.collection AND r.field = 'name'",
        )?;
        let mut names: HashMap<String, Vec<String>> = HashMap::new();
        for row in statement.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))? {
            let (item, name) = row?;
            names.entry(item).or_default().push(name);
        }
        Ok(names)
    }

    /// How many items have changes the cloud hasn't seen.
    pub fn waiting(&self) -> Result<u64> {
        let sql = format!("SELECT count(*) FROM ({}) WHERE pending", Self::SELECT);
        let count: i64 = self.db()?.prepare_cached(&sql)?.query_row([], |r| r.get(0))?;
        Ok(count as u64)
    }

    pub fn overview(&self) -> Result<Overview> {
        let name = self.name()?;
        let db = self.db()?;
        let mut counts = BTreeMap::new();
        for view in [
            "all",
            "media",
            "documents",
            "notes",
            "secrets",
            "favorites",
            "recent",
            "trash",
            "conflicts",
            "expiring",
        ] {
            let clause = view_clause(view).replace(":since", &(now() - RECENT).to_string());
            let count: i64 = db
                .prepare_cached(&format!("SELECT count(*) FROM items WHERE {clause}"))?
                .query_row([], |r| r.get(0))?;
            counts.insert(view.to_owned(), count as u64);
        }
        let mut statement = db.prepare_cached(
            "SELECT substr(r.entity, 12), json_extract(r.value, '$'),
                    (SELECT count(*) FROM membership m JOIN items i ON i.id = m.item
                     WHERE m.collection = substr(r.entity, 12) AND i.trashed_at IS NULL),
                    r.entity IN (SELECT entity FROM pins)
             FROM registers r WHERE r.entity LIKE 'collection:%' AND r.field = 'name'
             ORDER BY 2 COLLATE NOCASE",
        )?;
        let collections = statement
            .query_map([], |r| {
                let count: i64 = r.get(2)?;
                Ok(Collection {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    count: count as u64,
                    pinned: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        let mut statement = db.prepare_cached(
            "SELECT DISTINCT t.value FROM items, json_each(items.tags) t
             WHERE trashed_at IS NULL ORDER BY t.value COLLATE NOCASE",
        )?;
        let tags = statement.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(Overview { name, counts, collections, tags })
    }

    fn versions_of(&self, id: &str) -> Result<(Vec<store::Authored>, Option<String>)> {
        let db = self.db()?;
        let versions = store::versions(&db, id)?;
        let current = store::register(&db, &item(id), "current")?
            .and_then(|r| r.0.as_str().map(str::to_owned))
            .filter(|c| versions.iter().any(|v| v.0 == *c))
            .or_else(|| versions.first().map(|v| v.0.clone()));
        Ok((versions, current))
    }

    pub fn detail(&self, id: &str) -> Result<ItemDetail> {
        let row = self.row(id)?;
        let (versions, current) = self.versions_of(id)?;
        let shown = versions.iter().find(|v| Some(&v.0) == current.as_ref()).map(|v| &v.1);
        let mut secret = shown.and_then(|v| v.secret.clone());
        for field in secret.iter_mut().flat_map(|s| &mut s.fields) {
            if field.concealed {
                field.value.clear();
            }
        }
        let body = shown.and_then(|v| v.body.clone());
        let others = current.as_ref().map(|c| store::conflicts(&versions, c)).unwrap_or_default();
        let conflicts = versions
            .iter()
            .filter(|v| others.contains(&v.0))
            .map(|(id, v, _)| Conflict {
                version: id.clone(),
                at: v.at,
                body: v.body.clone(),
                differs: differing(shown.and_then(|s| s.secret.as_ref()), v.secret.as_ref()),
            })
            .collect();
        // Something attached may have been deleted since.
        let attached = secret.as_ref().map(|s| s.attachments.clone()).unwrap_or_default();
        let attachments = attached.iter().filter_map(|id| self.row(id).ok()).collect();
        let db = self.db()?;
        let note = store::register(&db, &item(id), "note")?;
        let note = note.and_then(|r| r.0.as_str().map(str::to_owned)).unwrap_or_default();
        let collections = db
            .prepare_cached("SELECT collection FROM membership WHERE item = ?1")?
            .query_map([id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(ItemDetail {
            item: row,
            note,
            body,
            secret,
            collections,
            conflicts,
            attachments,
            version: current.clone(),
            versions: versions
                .iter()
                .map(|(id, v, _)| VersionInfo {
                    id: id.clone(),
                    at: v.at,
                    size: v.size,
                    current: Some(id) == current.as_ref(),
                })
                .collect(),
        })
    }

    pub fn secret(&self, id: &str) -> Result<Secret> {
        let (versions, current) = self.versions_of(id)?;
        versions
            .into_iter()
            .find(|v| Some(&v.0) == current.as_ref())
            .and_then(|v| v.1.secret)
            .ok_or(Error::NotFound)
    }

    pub fn secret_value(&self, id: &str, field: usize) -> Result<Zeroizing<String>> {
        let mut secret = self.secret(id)?;
        let field = secret.fields.get_mut(field).ok_or(Error::NotFound)?;
        Ok(Zeroizing::new(std::mem::take(&mut field.value)))
    }

    /// The start of a text file, for previews.
    pub fn text_preview(&self, id: &str) -> Result<String> {
        const LIMIT: u64 = 256 * 1024;
        let row = self.row(id)?;
        if !media::is_text(&row.mime) {
            return Err(Error::invalid("There's no text preview for this file."));
        }
        let object = row.object.ok_or(Error::NotFound)?;
        let mut bytes = Vec::new();
        self.open_object(&object)?
            .take(LIMIT)
            .read_to_end(&mut bytes)
            .map_err(crypto::unwrap_io)?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    // --------------------------------------------------------------- export

    /// Writes a decrypted copy into `folder` and returns where it went.
    /// Existing files are never overwritten.
    pub fn export(&self, id: &str, folder: &Path) -> Result<PathBuf> {
        let row = self.row(id)?;
        let safe = safe_file_name(&row.name);
        let (stem, ext) = match row.kind.as_str() {
            "note" => (safe.as_str(), Some("md")),
            "secret" => (safe.as_str(), Some("txt")),
            _ => match safe.rsplit_once('.') {
                Some((stem, ext)) if !stem.is_empty() => (stem, Some(ext)),
                _ => (safe.as_str(), None),
            },
        };
        let mut source: Box<dyn Read> = match row.kind.as_str() {
            "note" => {
                let body = self.detail(id)?.body.unwrap_or_default();
                Box::new(std::io::Cursor::new(body.into_bytes()))
            }
            "secret" => {
                let Secret { fields, expires, .. } = self.secret(id)?;
                let mut lines: String =
                    fields.iter().map(|f| format!("{}: {}\n", f.label, f.value)).collect();
                if let Some(date) = expires {
                    lines += &format!("Expires: {date}\n");
                }
                Box::new(std::io::Cursor::new(lines.into_bytes()))
            }
            _ => Box::new(self.open_object(&row.object.ok_or(Error::NotFound)?)?),
        };
        let (path, mut file) = create_unique(folder, stem, ext)?;
        let copied = std::io::copy(&mut source, &mut file).and_then(|_| file.sync_all());
        if let Err(error) = copied {
            let _ = fs::remove_file(&path);
            return Err(crypto::unwrap_io(error));
        }
        Ok(path)
    }
}

/// A reader that fails as soon as someone presses Cancel.
struct Stoppable<'a, R>(R, &'a AtomicBool);

impl<R: Read> Read for Stoppable<'_, R> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        if self.1.load(Ordering::SeqCst) {
            return Err(std::io::Error::other("cancelled"));
        }
        self.0.read(buffer)
    }
}

/// "Plan.pdf" becomes "Plan copy.pdf".
fn copy_name(name: &str) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && ext.len() <= 8 && !ext.contains(' ') => {
            format!("{stem} copy.{ext}")
        }
        _ => format!("{name} copy"),
    }
}

/// Two field lists compared by label, without giving any value away.
fn differing(a: Option<&Secret>, b: Option<&Secret>) -> Vec<String> {
    let (Some(a), Some(b)) = (a, b) else { return Vec::new() };
    let mut out = Vec::new();
    for field in a.fields.iter().chain(&b.fields) {
        let value =
            |s: &Secret| s.fields.iter().find(|f| f.label == field.label).map(|f| f.value.clone());
        if value(a) != value(b) && !out.contains(&field.label) {
            out.push(field.label.clone());
        }
    }
    out
}

fn written(at: i64, began: i64, body: Option<String>, secret: Option<Secret>) -> Version {
    let size = body.as_ref().map_or(0, String::len)
        + secret.iter().flat_map(|s| &s.fields).map(|f| f.value.len()).sum::<usize>();
    Version {
        at,
        began,
        size: size as u64,
        object: None,
        body,
        secret,
        parent: Some(String::new()),
        merged: vec![],
    }
}

/// Regular, visible files under a folder. Symlinks are not followed.
fn walk(dir: &Path, found: &mut Vec<PathBuf>, depth: usize) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        if entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        match entry.file_type() {
            Ok(kind) if kind.is_file() => found.push(entry.path()),
            Ok(kind) if kind.is_dir() && depth < 32 => walk(&entry.path(), found, depth + 1),
            _ => {}
        }
    }
}

/// Item names can come from another device, so they never become paths as-is.
pub(crate) fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { '-' } else { c })
        .take(180)
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').trim();
    let stem = cleaned.split('.').next().unwrap_or_default().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.ends_with(|c: char| c.is_ascii_digit()));
    match (cleaned.is_empty(), reserved) {
        (true, _) => "Untitled".into(),
        (_, true) => format!("_{cleaned}"),
        _ => cleaned.into(),
    }
}

fn create_unique(folder: &Path, stem: &str, ext: Option<&str>) -> Result<(PathBuf, File)> {
    let ext = ext.map(|e| format!(".{e}")).unwrap_or_default();
    for n in 1..10_000 {
        let name = if n == 1 { format!("{stem}{ext}") } else { format!("{stem} {n}{ext}") };
        let path = folder.join(name);
        match File::options().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((path, file)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.into()),
        }
    }
    Err(Error::invalid("There are too many files with that name in the folder."))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub const PASSWORD: &str = "walnut lantern orbit meadow";

    pub fn vault() -> (tempfile::TempDir, Vault, RecoveryKey) {
        let dir = tempfile::tempdir().unwrap();
        let (vault, recovery) = Vault::create(dir.path(), "Home", PASSWORD).unwrap();
        (dir, vault, recovery)
    }

    fn view(vault: &Vault, view: &str) -> Vec<Item> {
        vault.list(&Query { view: view.into(), ..Query::default() }).unwrap()
    }

    fn search(vault: &Vault, words: &str) -> usize {
        vault.list(&Query { search: words.into(), ..Query::default() }).unwrap().len()
    }

    /// Saves on top of whatever is current, as an up-to-date editor would.
    pub fn save(vault: &Vault, id: &str, body: &str) -> String {
        let detail = vault.detail(id).unwrap();
        vault.save_note(id, &detail.item.name, body, &detail.version.unwrap()).unwrap()
    }

    fn login() -> Secret {
        let field = |label: &str, value: &str, concealed| SecretField {
            label: label.into(),
            value: value.into(),
            concealed,
        };
        Secret {
            template: "login".into(),
            fields: vec![field("Username", "robin", false), field("Password", "hunter2", true)],
            ..Secret::default()
        }
    }
    use crate::store::SecretField;

    #[test]
    fn a_vault_survives_being_closed_and_reopened() {
        let (dir, vault, recovery) = vault();
        vault.create_note("Packing list", "socks", None).unwrap();
        let path = dir.path().join(vault.id());
        drop(vault);

        let header = Vault::read_header(&path).unwrap();
        let keys = header.unlock_with_password(PASSWORD).unwrap();
        let vault = Vault::open(&path, header.clone(), keys).unwrap();
        assert_eq!(vault.name().unwrap(), "Home");
        assert_eq!(view(&vault, "notes")[0].name, "Packing list");

        vault.reset_password(&recovery, "brand new phrase for snugg").unwrap();
        assert!(Vault::read_header(&path).unwrap().unlock_with_password(PASSWORD).is_err());
    }

    #[test]
    fn nothing_readable_reaches_the_disk() {
        let (dir, vault, _) = vault();
        let source = dir.path().join("diary-of-robin.txt");
        fs::write(&source, "MARKER-CONTENT ".repeat(1000)).unwrap();
        vault.import(std::slice::from_ref(&source), None, &|_, _| {}).unwrap();
        vault.create_note("MARKER-TITLE", "MARKER-BODY", None).unwrap();
        vault.create_secret("MARKER-SECRET", login(), None).unwrap();
        fs::remove_file(source).unwrap();

        let mut files = Vec::new();
        walk(dir.path(), &mut files, 0);
        assert!(files.len() >= 3);
        for file in files {
            let bytes = fs::read(&file).unwrap();
            for needle in ["MARKER", "diary-of", "hunter2", "SQLite format"] {
                let hit = bytes.windows(needle.len()).any(|w| w == needle.as_bytes());
                assert!(!hit, "{needle} found in {}", file.display());
            }
        }
    }

    #[test]
    fn importing_and_exporting_preserves_every_byte() {
        let (dir, vault, _) = vault();
        let folder = dir.path().join("Trip");
        fs::create_dir_all(folder.join("day two")).unwrap();
        let big: Vec<u8> = (0..2_500_000u32).map(|i| (i % 253) as u8).collect();
        fs::write(folder.join("clip.mp4"), &big).unwrap();
        fs::write(folder.join("day two/empty.txt"), b"").unwrap();
        fs::write(folder.join(".hidden"), b"x").unwrap();

        let missing = dir.path().join("missing.txt");
        let report = vault.import(&[folder, missing], None, &|_, _| {}).unwrap();
        assert_eq!((report.added.len(), report.failed.len()), (2, 1));
        assert_eq!(vault.overview().unwrap().collections[0].name, "Trip");
        assert_eq!(vault.overview().unwrap().collections[0].count, 2);

        let out = dir.path().join("out");
        fs::create_dir(&out).unwrap();
        let clip = &view(&vault, "media")[0];
        assert_eq!(clip.size, big.len() as u64);
        let first = vault.export(&clip.id, &out).unwrap();
        let second = vault.export(&clip.id, &out).unwrap();
        assert!(fs::read(first).unwrap() == big);
        assert_eq!(second.file_name().unwrap(), "clip 2.mp4");
    }

    #[test]
    fn exported_names_cannot_escape_the_folder() {
        assert_eq!(safe_file_name("../../etc/passwd"), "-..-etc-passwd");
        assert_eq!(safe_file_name("con.txt"), "_con.txt");
        assert_eq!(safe_file_name("..."), "Untitled");
        assert_eq!(safe_file_name("Tax: 2026?.pdf"), "Tax- 2026-.pdf");
    }

    #[test]
    fn organising_and_searching() {
        let (_dir, vault, _) = vault();
        let note = vault.create_note("Café plans", "Meet by the river", None).unwrap();
        let secret = vault.create_secret("Mail", login(), None).unwrap();
        let home = vault.create_collection("Home stuff").unwrap();
        vault.set_membership(std::slice::from_ref(&note), &home, true).unwrap();
        let tags = Some(vec!["#fun".into(), "Fun".into(), " ".into(), "100%".into()]);
        vault.update(&note, Patch { tags, ..Patch::default() }).unwrap();
        vault.set_favorite(std::slice::from_ref(&note), true).unwrap();

        assert_eq!(vault.row(&note).unwrap().tags, ["fun", "100%"]);
        assert_eq!(view(&vault, "favorites").len(), 1);
        assert_eq!(search(&vault, "RIVER café"), 1);
        assert_eq!(search(&vault, "robin"), 1);
        assert_eq!(search(&vault, "hunter2"), 0, "concealed values stay out of search");
        assert_eq!(search(&vault, "%"), 1, "wildcards are literal");

        let detail = vault.detail(&secret).unwrap();
        assert_eq!(detail.secret.unwrap().fields[1].value, "");
        assert_eq!(*vault.secret_value(&secret, 1).unwrap(), "hunter2");
        assert!(vault.secret_value(&secret, 9).is_err());

        vault.delete_collection(&home).unwrap();
        assert!(vault.overview().unwrap().collections.is_empty());
        assert!(vault.row(&note).is_ok());
        assert!(
            vault.update(&note, Patch { name: Some("  ".into()), ..Patch::default() }).is_err()
        );
    }

    #[test]
    fn deleting_takes_two_steps_and_removes_the_file() {
        let (dir, vault, _) = vault();
        let source = dir.path().join("a.bin");
        fs::write(&source, b"data").unwrap();
        let id = vault.import(&[source], None, &|_, _| {}).unwrap().added.remove(0);
        let object = vault.row(&id).unwrap().object.unwrap();
        assert!(vault.purge(std::slice::from_ref(&id)).is_err());
        vault.trash(std::slice::from_ref(&id)).unwrap();
        assert!(view(&vault, "all").is_empty());
        vault.restore(std::slice::from_ref(&id)).unwrap();
        assert_eq!(view(&vault, "all").len(), 1);
        vault.trash(std::slice::from_ref(&id)).unwrap();
        vault.empty_trash().unwrap();
        assert!(matches!(vault.row(&id), Err(Error::NotFound)));
        assert!(!vault.has_object(&object));
        assert!(Vault::garbage(&vault.db().unwrap()).unwrap().is_empty());
    }

    #[test]
    fn history_keeps_real_edits_and_folds_rapid_ones() {
        let (_dir, vault, _) = vault();
        let id = vault.create_note("Draft", "one", None).unwrap();
        let base = save(&vault, &id, "one two");
        assert_eq!(save(&vault, &id, "one two"), base, "nothing new to save");
        assert_eq!(vault.detail(&id).unwrap().versions.len(), 1, "one run of typing");

        for n in 0..25 {
            // Age the current version so each save starts a new run.
            let (versions, current) = vault.versions_of(&id).unwrap();
            let (vid, mut v, _) =
                versions.into_iter().find(|v| Some(&v.0) == current.as_ref()).unwrap();
            v.began -= EDIT_RUN + 1;
            vault.commit(vec![set(&item(&id), format!("v:{vid}"), json!(v))]).unwrap();
            save(&vault, &id, &format!("edit {n}"));
        }
        let detail = vault.detail(&id).unwrap();
        assert_eq!(detail.versions.len(), KEPT_VERSIONS);
        assert_eq!(detail.body.as_deref(), Some("edit 24"));
        let old = detail.versions.iter().find(|v| !v.current).unwrap().id.clone();
        vault.restore_version(&id, &old).unwrap();
        assert_ne!(vault.detail(&id).unwrap().body.as_deref(), Some("edit 24"));
        let detail = vault.detail(&id).unwrap();
        assert_eq!(detail.versions.len(), KEPT_VERSIONS + 1, "going back is itself a version");
        assert!(detail.conflicts.is_empty() && !detail.item.conflict);
    }

    #[test]
    fn an_edit_that_arrives_while_typing_is_never_replaced() {
        let (_dir, vault, _) = vault();
        let id = vault.create_note("Plan", "start", None).unwrap();
        let base = vault.detail(&id).unwrap().version.unwrap();
        // Another device's edit lands while the editor still shows `base`.
        let mut arrived = written(now(), now(), Some("from elsewhere".into()), None);
        arrived.parent = Some(base.clone());
        vault
            .commit(vec![
                set(&item(&id), "v:0123456789abcdef0123456789abcdef", json!(arrived)),
                set(&item(&id), "current", "0123456789abcdef0123456789abcdef"),
            ])
            .unwrap();
        let mine = vault.save_note(&id, "Plan", "typed here", &base).unwrap();
        // Typing on doesn't make the question go away.
        vault.save_note(&id, "Plan", "typed here, more", &mine).unwrap();
        let detail = vault.detail(&id).unwrap();
        assert!(detail.item.conflict);
        assert_eq!(view(&vault, "conflicts").len(), 1);
        assert_eq!(detail.body.as_deref(), Some("typed here, more"));
        assert_eq!(detail.conflicts[0].body.as_deref(), Some("from elsewhere"));

        vault.settle(&id, &detail.conflicts[0].version, Settle::Both).unwrap();
        let detail = vault.detail(&id).unwrap();
        assert!(!detail.item.conflict && detail.body.as_deref() == Some("typed here, more"));
        let copy = view(&vault, "notes").into_iter().find(|i| i.id != id).unwrap();
        assert_eq!((copy.name.as_str(), copy.excerpt.as_str()), ("Plan copy", "from elsewhere"));
    }

    #[test]
    fn copies_are_independent() {
        let (dir, vault, _) = vault();
        let path = dir.path().join("deed.bin");
        fs::write(&path, [5; 3000]).unwrap();
        let folder = vault.create_collection("Papers").unwrap();
        let id = vault.import(&[path], Some(&folder), &|_, _| {}).unwrap().added.remove(0);
        let copy = vault.duplicate(std::slice::from_ref(&id)).unwrap().remove(0);
        vault.trash(std::slice::from_ref(&id)).unwrap();
        vault.empty_trash().unwrap();
        assert_eq!(vault.row(&copy).unwrap().name, "deed copy.bin");
        assert_eq!(vault.detail(&copy).unwrap().collections, [folder]);
        assert_eq!(fs::read(vault.export(&copy, dir.path()).unwrap()).unwrap(), [5; 3000]);
        assert_eq!(copy_name("v1.2 final notes"), "v1.2 final notes copy");
    }

    #[test]
    fn filters_expiry_and_search_by_type_or_collection() {
        let (dir, vault, _) = vault();
        let paths: Vec<PathBuf> =
            ["a.pdf", "b.mp3", "c.txt"].iter().map(|n| dir.path().join(n)).collect();
        paths.iter().for_each(|p| fs::write(p, b"x").unwrap());
        let folder = vault.create_collection("Paperwork").unwrap();
        vault.import(&paths[..1], Some(&folder), &|_, _| {}).unwrap();
        vault.import(&paths[1..], None, &|_, _| {}).unwrap();
        let soon = Secret { expires: Some("2020-01-31".into()), ..login() };
        vault.create_secret("Old card", soon, None).unwrap();
        let later = Secret { expires: Some("2999-01-31".into()), ..login() };
        vault.create_secret("New card", later, None).unwrap();
        for (kind, count) in [("pdf", 1), ("audio", 1), ("text", 1), ("secret", 2), ("image", 0)] {
            let query = Query { kind: Some(kind.into()), days: Some(7), ..Query::default() };
            assert_eq!(vault.list(&query).unwrap().len(), count, "{kind}");
        }
        assert_eq!(view(&vault, "expiring")[0].name, "Old card");
        assert_eq!(vault.overview().unwrap().counts["expiring"], 1);
        assert_eq!((search(&vault, "paperwork"), search(&vault, "audio")), (1, 1));
        assert_eq!(search(&vault, "application"), 0);
        assert_eq!((search(&vault, "papework"), search(&vault, "audoi")), (1, 0));
    }

    #[test]
    fn searching_forgives_typos_but_never_reaches_concealed_values() {
        let (_dir, vault, _) = vault();
        vault.create_note("Passport details", "Kept in the blue drawer", None).unwrap();
        vault.create_note("Letters", "", None).unwrap();
        vault.create_secret("Mail", login(), None).unwrap();
        let find = |words: &str| {
            let query = Query { search: words.into(), sort: "name".into(), ..Query::default() };
            vault.list(&query).unwrap()
        };
        let found = find("pasport");
        assert_eq!((found.len(), found[0].name.as_str()), (1, "Passport details"));
        assert!(found[0].found.as_ref().unwrap().close);
        let snippet = find("drawer")[0].found.clone().unwrap().snippet.unwrap();
        assert_eq!(snippet, "Kept in the blue drawer");
        assert_eq!(find("robn").len(), 1, "visible fields count");
        assert!(find("huntr2").is_empty() && find("hunter").is_empty());
        assert!(find("").iter().all(|i| i.found.is_none()));
    }

    /// Not a benchmark, only a guard against something accidentally quadratic.
    #[test]
    fn searching_a_full_vault_is_quick() {
        let (_dir, vault, _) = vault();
        let body = "Meet by the river and bring the blue teapot. ".repeat(40);
        let sets = (0..5000)
            .flat_map(|n| {
                let entity = format!("item:{n:032x}");
                let version = written(now(), now(), Some(body.clone()), None);
                vec![
                    set(&entity, "kind", "note"),
                    set(&entity, "name", format!("Entry {n}")),
                    set(&entity, "v:a", json!(version)),
                    set(&entity, "current", "a"),
                ]
            })
            .collect();
        vault.commit(sets).unwrap();
        let started = std::time::Instant::now();
        assert_eq!(search(&vault, "teapto"), 5000);
        let took = started.elapsed();
        eprintln!("5000 notes, 9 MB of text: {took:?}");
        assert!(took.as_secs() < 20, "{took:?}");
    }

    #[test]
    fn a_checkup_finds_exactly_what_is_damaged() {
        let (dir, vault, _) = vault();
        let paths: Vec<PathBuf> = ["good.bin", "bad.bin"].map(|n| dir.path().join(n)).into();
        paths.iter().for_each(|p| fs::write(p, [1; 5000]).unwrap());
        let ids = vault.import(&paths, None, &|_, _| {}).unwrap().added;
        assert!(vault.check(&|_, _| {}).unwrap().damaged.is_empty());
        let path = vault.object_path(&vault.row(&ids[1]).unwrap().object.unwrap());
        let mut bytes = fs::read(&path).unwrap();
        bytes[200] ^= 1;
        fs::write(&path, bytes).unwrap();
        let checkup = vault.check(&|_, _| {}).unwrap();
        assert_eq!((checkup.checked, checkup.damaged), (2, vec!["bad.bin".to_owned()]));
    }

    #[test]
    fn an_import_can_be_stopped_and_leaves_nothing_half_done() {
        let (dir, vault, _) = vault();
        let paths: Vec<PathBuf> = (0..4).map(|n| dir.path().join(format!("{n}.bin"))).collect();
        paths.iter().for_each(|p| fs::write(p, [1; 5000]).unwrap());
        let stop = |done, _| {
            if done == 2 {
                vault.cancel_import();
            }
        };
        let report = vault.import(&paths, None, &stop).unwrap();
        assert_eq!((report.added.len(), report.failed.len(), report.cancelled), (2, 0, true));
        assert_eq!(vault.storage().unwrap().files, 2);
        assert!(!vault.import(&paths, None, &|_, _| {}).unwrap().cancelled);
    }

    #[test]
    fn a_vault_from_the_first_release_is_upgraded_in_place() {
        let (_dir, vault, _) = vault();
        vault.create_note("Kept", "body", None).unwrap();
        vault
            .db()
            .unwrap()
            .execute_batch(
                "ALTER TABLE items DROP COLUMN conflict; ALTER TABLE items DROP COLUMN expires;
                 DROP TABLE pins; PRAGMA user_version = 1;",
            )
            .unwrap();
        let (path, header) = (vault.dir.clone(), vault.header());
        let keys = header.unlock_with_master(vault.keys.master().clone()).unwrap();
        drop(vault);
        let vault = Vault::open(&path, header, keys).unwrap();
        vault.set_pinned(&["item:x".into()], true).unwrap();
        assert_eq!(view(&vault, "notes")[0].name, "Kept");
    }

    #[test]
    fn a_damaged_index_is_refused() {
        let (_dir, vault, _) = vault();
        let (path, header) = (vault.dir.clone(), vault.header());
        let keys = header.unlock_with_master(vault.keys.master().clone()).unwrap();
        drop(vault);
        let mut bytes = fs::read(path.join("index.db")).unwrap();
        bytes[100] ^= 1;
        fs::write(path.join("index.db"), bytes).unwrap();
        assert!(Vault::open(&path, header, keys).is_err());
    }

    /// A disk that fills up after a while.
    struct Full(usize);
    impl Write for Full {
        fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
            if self.0 < data.len() {
                return Err(std::io::ErrorKind::StorageFull.into());
            }
            self.0 -= data.len();
            Ok(data.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn a_full_disk_is_an_error_and_not_a_broken_file() {
        let (_dir, vault, _) = vault();
        let id = new_id();
        let result = vault.receive_object(&id, |_| {
            let mut disk = Full(1000);
            crypto::encrypt(vault.keys(), Kind::Object, &id, 9000, &mut &[1; 9000][..], &mut disk)
        });
        assert!(matches!(result, Err(Error::Io(_))));
        assert!(!vault.has_object(&id) && vault.storage().unwrap().files == 0);
    }

    #[test]
    fn a_closed_vault_answers_nothing() {
        let (_dir, vault, _) = vault();
        vault.close();
        assert!(matches!(vault.list(&Query::default()), Err(Error::Locked)));
        assert!(matches!(vault.create_note("a", "b", None), Err(Error::Locked)));
    }
}
