//! Synchronisation. The order of steps is part of the protocol; see docs/SYNC_PROTOCOL.md.

use std::collections::HashSet;
use std::fs::File;
use std::io::Cursor;

use serde::Serialize;
use zeroize::Zeroizing;

use crate::crypto::{Kind, VaultHeader, decrypt_bytes, encrypt_bytes, new_id};
use crate::error::{Error, Result};
use crate::remote::{Area, Listing, Remote};
use crate::store::{self, Operation, Snapshot};
use crate::vault::{Vault, now};

const COMPACT_AT: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Phase {
    Checking,
    Receiving,
    Sending,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Progress {
    pub phase: Phase,
    pub done: usize,
    pub total: usize,
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Report {
    /// Whether anything visible changed on this device.
    pub changed: bool,
    pub received: usize,
    pub sent: usize,
    /// Remote files that failed their integrity check. They are left alone.
    pub damaged: usize,
}

pub fn enabled(vault: &Vault) -> Result<bool> {
    Ok(store::meta(&*vault.db()?, "sync")?.is_some())
}

/// Turns syncing on. The next sync uploads the whole state.
pub fn enable(vault: &Vault) -> Result<()> {
    let db = vault.db()?;
    store::set_meta(&db, "sync", "on")?;
    store::set_meta(&db, "ever_synced", "1")?;
    store::set_meta(&db, "needs_snapshot", "1")
}

/// Turns syncing on for a vault that was opened from the remote.
pub fn adopt(vault: &Vault) -> Result<()> {
    let db = vault.db()?;
    store::set_meta(&db, "ever_synced", "1")?;
    store::set_meta(&db, "sync", "on")
}

/// Turns syncing off. Remote files stay where they are.
pub fn disable(vault: &Vault) -> Result<()> {
    let mut db = vault.db()?;
    let tx = db.transaction()?;
    tx.execute_batch(
        "DELETE FROM meta WHERE key IN ('sync', 'needs_snapshot', 'last_synced', 'cursor');
         DELETE FROM outbox; DELETE FROM dirty; DELETE FROM uploaded; DELETE FROM merged;",
    )?;
    Ok(tx.commit()?)
}

pub fn sync(
    vault: &Vault,
    remote: &dyn Remote,
    keep_everything: bool,
    progress: &dyn Fn(Progress),
) -> Result<Report> {
    let mut report = Report::default();
    progress(Progress { phase: Phase::Checking, done: 0, total: 0 });
    let cursor = store::meta(&*vault.db()?, "cursor")?;
    let (mut listing, cursor) = remote.list_from(cursor.as_deref())?;
    if let Some(cursor) = cursor {
        store::set_meta(&*vault.db()?, "cursor", &cursor)?;
    }

    if listing.header {
        reconcile_header(vault, remote)?;
    }
    receive_state(vault, remote, &listing, &mut report, progress)?;

    if listing.snapshots.is_empty() && listing.operations.is_empty() {
        // Brand new, or someone emptied the folder. Either way, start it afresh.
        store::set_meta(&*vault.db()?, "needs_snapshot", "1")?;
    }
    send_objects(vault, remote, &listing, &mut report, progress)?;
    send_operations(vault, remote, &mut listing, &mut report)?;
    compact(vault, remote, &listing)?;
    if !listing.header {
        remote.write_header(&vault.header().to_bytes())?;
    }
    collect_garbage(vault, remote, &listing)?;
    receive_objects(vault, remote, &listing, keep_everything, &mut report, progress)?;
    store::set_meta(&*vault.db()?, "last_synced", &now().to_string())?;
    Ok(report)
}

/// When this vault last finished syncing, in Unix milliseconds.
pub fn last_synced(vault: &Vault) -> Result<Option<i64>> {
    Ok(store::meta(&*vault.db()?, "last_synced")?.and_then(|t| t.parse().ok()))
}

fn reconcile_header(vault: &Vault, remote: &dyn Remote) -> Result<()> {
    let theirs = VaultHeader::parse(&remote.read_header()?)?;
    let ours = vault.header();
    if theirs.vault_id != ours.vault_id {
        return Err(Error::Tampered);
    }
    theirs.verify(vault.keys())?;
    if theirs.supersedes(&ours) {
        vault.replace_header(theirs)
    } else if ours.supersedes(&theirs) {
        remote.write_header(&ours.to_bytes())
    } else {
        Ok(())
    }
}

fn receive_state(
    vault: &Vault,
    remote: &dyn Remote,
    listing: &Listing,
    report: &mut Report,
    progress: &dyn Fn(Progress),
) -> Result<()> {
    let merged = merged(vault)?;
    let unseen = |set: &HashSet<String>, area| {
        set.iter().filter(|id| !merged.contains(*id)).map(|id| (area, id.clone())).collect()
    };
    let mut queue: Vec<(Area, String)> = unseen(&listing.snapshots, Area::Snapshots);
    let operations: Vec<(Area, String)> = unseen(&listing.operations, Area::Operations);
    queue.extend(operations);

    let total = queue.len();
    let mut covered: HashSet<String> = HashSet::new();
    for (done, (area, id)) in queue.into_iter().enumerate() {
        vault.ensure_open()?;
        if covered.contains(&id) {
            continue;
        }
        progress(Progress { phase: Phase::Receiving, done, total });
        let mut data = Vec::new();
        match remote.download(area, &id, &mut data) {
            // Compacted by another device since we listed. The snapshot that
            // replaced it arrives with the next sync.
            Err(Error::NotFound) => continue,
            other => other?,
        }
        let merged = match area {
            Area::Snapshots => merge_snapshot(vault, &id, &data, &mut covered),
            _ => merge_operation(vault, &id, &data),
        };
        match merged {
            Ok(()) => report.changed = true,
            // Never marked as merged, so compaction can't remove it either.
            Err(Error::Tampered | Error::Json(_)) => report.damaged += 1,
            Err(error) => return Err(error),
        }
    }
    let db = vault.db()?;
    let garbage = Vault::garbage(&db)?;
    drop(db);
    vault.remove_local(&garbage);
    Ok(())
}

fn merged(vault: &Vault) -> Result<HashSet<String>> {
    let db = vault.db()?;
    let mut statement = db.prepare("SELECT id FROM merged")?;
    Ok(statement.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
}

fn merge_operation(vault: &Vault, id: &str, data: &[u8]) -> Result<()> {
    let plain = Zeroizing::new(decrypt_bytes(vault.keys(), Kind::Operation, id, data)?);
    let operation: Operation = serde_json::from_slice(&plain)?;
    let mut db = vault.db()?;
    let tx = db.transaction()?;
    store::apply(&tx, &operation)?;
    tx.execute("INSERT OR IGNORE INTO merged VALUES (?1)", [id])?;
    Ok(tx.commit()?)
}

fn merge_snapshot(
    vault: &Vault,
    id: &str,
    data: &[u8],
    covered: &mut HashSet<String>,
) -> Result<()> {
    let plain = Zeroizing::new(decrypt_bytes(vault.keys(), Kind::Snapshot, id, data)?);
    let snapshot: Snapshot = serde_json::from_slice(&plain)?;
    let mut db = vault.db()?;
    let tx = db.transaction()?;
    store::apply_snapshot(&tx, &snapshot)?;
    for id in snapshot.operations.iter().map(String::as_str).chain([id]) {
        tx.execute("INSERT OR IGNORE INTO merged VALUES (?1)", [id])?;
    }
    tx.commit()?;
    covered.extend(snapshot.operations);
    Ok(())
}

fn send_objects(
    vault: &Vault,
    remote: &dyn Remote,
    listing: &Listing,
    report: &mut Report,
    progress: &dyn Fn(Progress),
) -> Result<()> {
    let live = vault.live_objects()?;
    {
        let mut db = vault.db()?;
        let tx = db.transaction()?;
        tx.execute("DELETE FROM uploaded", [])?;
        for object in live.iter().filter(|o| listing.objects.contains(*o)) {
            tx.execute("INSERT INTO uploaded VALUES (?1)", [object])?;
        }
        tx.commit()?;
    }
    let queue: Vec<&String> =
        live.iter().filter(|o| !listing.objects.contains(*o) && vault.has_object(o)).collect();
    for (done, object) in queue.iter().enumerate() {
        vault.ensure_open()?;
        progress(Progress { phase: Phase::Sending, done, total: queue.len() });
        let mut file = match File::open(vault.object_path(object)) {
            // Deleted while we were busy with the files before it.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            other => other?,
        };
        let len = file.metadata()?.len();
        remote.upload(Area::Objects, object, &mut file, len)?;
        vault.db()?.execute("INSERT OR IGNORE INTO uploaded VALUES (?1)", [object])?;
        report.sent += 1;
    }
    Ok(())
}

fn send_operations(
    vault: &Vault,
    remote: &dyn Remote,
    listing: &mut Listing,
    report: &mut Report,
) -> Result<()> {
    // Only what was queued before the objects were sent is safe to send now:
    // anything newer may mention an object that isn't there yet.
    let queue: Vec<(i64, String, Vec<u8>)> = {
        let db = vault.db()?;
        let mut statement = db.prepare("SELECT seq, id, data FROM outbox ORDER BY seq")?;
        let rows = statement.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for (seq, id, data) in queue {
        vault.ensure_open()?;
        if mentions_missing_object(vault, &id, &data)? {
            break;
        }
        remote.upload(Area::Operations, &id, &mut Cursor::new(&data), data.len() as u64)?;
        let mut db = vault.db()?;
        let tx = db.transaction()?;
        tx.execute("INSERT OR IGNORE INTO merged VALUES (?1)", [&id])?;
        tx.execute("DELETE FROM outbox WHERE seq = ?1", [seq])?;
        tx.execute("DELETE FROM dirty WHERE op = ?1", [&id])?;
        tx.commit()?;
        listing.operations.insert(id);
        report.sent += 1;
    }
    Ok(())
}

/// True when an operation points at a file this device holds but hasn't
/// uploaded, which happens when something is imported halfway through a sync.
fn mentions_missing_object(vault: &Vault, id: &str, data: &[u8]) -> Result<bool> {
    let plain = Zeroizing::new(decrypt_bytes(vault.keys(), Kind::Operation, id, data)?);
    let operation: Operation = serde_json::from_slice(&plain)?;
    let db = vault.db()?;
    for (_, field, value) in &operation.sets {
        let object = if field == "thumb" { value.as_str() } else { value["object"].as_str() };
        let Some(object) = object else { continue };
        let sent =
            db.prepare_cached("SELECT 1 FROM uploaded WHERE object = ?1")?.exists([object])?;
        if !sent && vault.has_object(object) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn compact(vault: &Vault, remote: &dyn Remote, listing: &Listing) -> Result<()> {
    let id = new_id();
    let (data, covered, stale) = {
        let db = vault.db()?;
        let needed = store::meta(&db, "needs_snapshot")?.is_some();
        let waiting: i64 = db.query_row("SELECT count(*) FROM outbox", [], |r| r.get(0))?;
        // A snapshot holds everything, so wait until every object it could
        // mention has been sent.
        if waiting > 0 || !(needed || listing.operations.len() >= COMPACT_AT) {
            return Ok(());
        }
        let mut statement = db.prepare("SELECT 1 FROM merged WHERE id = ?1")?;
        let mut known = |ids: &HashSet<String>| -> Result<Vec<String>> {
            let mut out = Vec::new();
            for id in ids {
                if statement.exists([id])? {
                    out.push(id.clone());
                }
            }
            Ok(out)
        };
        let covered = known(&listing.operations)?;
        let stale = known(&listing.snapshots)?;
        let snapshot = store::snapshot(&db, covered.clone())?;
        let plain = Zeroizing::new(serde_json::to_vec(&snapshot)?);
        (encrypt_bytes(vault.keys(), Kind::Snapshot, &id, &plain)?, covered, stale)
    };
    remote.upload(Area::Snapshots, &id, &mut Cursor::new(&data), data.len() as u64)?;
    {
        let db = vault.db()?;
        db.execute("INSERT OR IGNORE INTO merged VALUES (?1)", [&id])?;
        db.execute("DELETE FROM meta WHERE key = 'needs_snapshot'", [])?;
    }
    // The new snapshot is safely stored, so what it replaces can go.
    for operation in &covered {
        remote.delete(Area::Operations, operation)?;
    }
    for snapshot in &stale {
        remote.delete(Area::Snapshots, snapshot)?;
    }
    Ok(())
}

fn collect_garbage(vault: &Vault, remote: &dyn Remote, listing: &Listing) -> Result<()> {
    let db = vault.db()?;
    let garbage = Vault::garbage(&db)?;
    let waiting: i64 = db.query_row("SELECT count(*) FROM outbox", [], |r| r.get(0))?;
    drop(db);
    if waiting > 0 {
        return Ok(()); // Others must hear about the deletion before the data goes.
    }
    for object in garbage {
        vault.ensure_open()?;
        if listing.objects.contains(&object) {
            remote.delete(Area::Objects, &object)?;
        }
        // Forget it only once the local copy is gone too.
        if !vault.has_object(&object) {
            vault.db()?.execute("DELETE FROM garbage WHERE object = ?1", [&object])?;
        }
    }
    Ok(())
}

fn receive_objects(
    vault: &Vault,
    remote: &dyn Remote,
    listing: &Listing,
    keep_everything: bool,
    report: &mut Report,
    progress: &dyn Fn(Progress),
) -> Result<()> {
    let wanted = if keep_everything { vault.live_objects()? } else { vault.kept_objects()? };
    let queue: Vec<&String> =
        wanted.iter().filter(|o| listing.objects.contains(*o) && !vault.has_object(o)).collect();
    for (done, object) in queue.iter().enumerate() {
        progress(Progress { phase: Phase::Receiving, done, total: queue.len() });
        match fetch(vault, remote, object) {
            Ok(()) => {
                report.received += 1;
                report.changed = true;
            }
            Err(Error::NotFound) => {}
            Err(Error::Tampered) => report.damaged += 1,
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

/// Downloads one object and checks it before it becomes visible.
pub fn fetch(vault: &Vault, remote: &dyn Remote, object: &str) -> Result<()> {
    vault.ensure_open()?;
    if vault.has_object(object) {
        return Ok(());
    }
    vault.receive_object(object, |sink| remote.download(Area::Objects, object, sink))
}

/// Removes local copies of files the remote has right now, and returns how many
/// bytes that freed. Anything not found there, or asked to be kept, stays.
pub fn free_up(vault: &Vault, remote: &dyn Remote, only: Option<&[String]>) -> Result<u64> {
    let stored = remote.list()?.objects;
    let kept: HashSet<String> = vault.kept_objects()?.into_iter().collect();
    let candidates = match only {
        None => vault.live_objects()?,
        Some(ids) => {
            let rows = ids.iter().map(|id| Ok(vault.row(id)?.object));
            rows.collect::<Result<Vec<_>>>()?.into_iter().flatten().collect()
        }
    };
    let mut freed = 0;
    for object in candidates {
        if !stored.contains(&object) || kept.contains(&object) || !vault.has_object(&object) {
            continue;
        }
        let path = vault.object_path(&object);
        let size = std::fs::metadata(&path)?.len();
        std::fs::remove_file(&path)?;
        freed += size;
    }
    Ok(freed)
}

/// Writes a complete, self-contained encrypted copy without affecting the
/// vault's own sync state. Running it again updates the same copy.
pub fn back_up(vault: &Vault, target: &dyn Remote, progress: &dyn Fn(Progress)) -> Result<usize> {
    let listing = target.list()?;
    let live = vault.live_objects()?;
    let mut absent = 0;
    for (done, object) in live.iter().enumerate() {
        vault.ensure_open()?;
        progress(Progress { phase: Phase::Sending, done, total: live.len() });
        if listing.objects.contains(object) {
            continue;
        }
        if !vault.has_object(object) {
            absent += 1;
            continue;
        }
        let mut file = File::open(vault.object_path(object))?;
        let len = file.metadata()?.len();
        target.upload(Area::Objects, object, &mut file, len)?;
    }
    let id = new_id();
    let plain = {
        let db = vault.db()?;
        Zeroizing::new(serde_json::to_vec(&store::snapshot(&db, Vec::new())?)?)
    };
    let data = encrypt_bytes(vault.keys(), Kind::Snapshot, &id, &plain)?;
    target.upload(Area::Snapshots, &id, &mut Cursor::new(&data), data.len() as u64)?;
    target.write_header(&vault.header().to_bytes())?;
    // Older snapshots and since-deleted files are superseded only now.
    let live: HashSet<&String> = live.iter().collect();
    for old in &listing.snapshots {
        target.delete(Area::Snapshots, old)?;
    }
    for old in listing.objects.iter().filter(|o| !live.contains(o)) {
        target.delete(Area::Objects, old)?;
    }
    Ok(absent)
}

/// Reads names, notes and structure from a copy, without its files.
pub fn read_state(vault: &Vault, source: &dyn Remote) -> Result<Report> {
    let mut report = Report::default();
    receive_state(vault, source, &source.list()?, &mut report, &|_| {})?;
    Ok(report)
}

/// Fills a freshly installed vault from a backup folder.
pub fn restore(vault: &Vault, source: &dyn Remote, progress: &dyn Fn(Progress)) -> Result<Report> {
    let mut report = Report::default();
    let listing = source.list()?;
    receive_state(vault, source, &listing, &mut report, progress)?;
    receive_objects(vault, source, &listing, true, &mut report, progress)?;
    // The backup isn't a sync partner, so leave no trace of its bookkeeping.
    vault.db()?.execute("DELETE FROM merged", [])?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::Mutex;

    use super::*;
    use crate::remote::Folder;
    use crate::vault::{CloudState, Patch, Query, tests as fixtures};

    struct Device {
        _dir: tempfile::TempDir,
        vault: Vault,
    }

    impl Device {
        fn sync(&self, remote: &dyn Remote) -> Report {
            sync(&self.vault, remote, true, &|_| {}).unwrap()
        }
        fn state(&self) -> String {
            let db = self.vault.db().unwrap();
            serde_json::to_string(&store::snapshot(&db, vec![]).unwrap().registers).unwrap()
        }
        fn names(&self) -> Vec<String> {
            let query = Query { sort: "name".into(), ..Query::default() };
            self.vault.list(&query).unwrap().into_iter().map(|i| i.name).collect()
        }
    }

    /// Skips the password step, which is covered elsewhere and slow by design.
    fn join(like: &Vault, remote: &dyn Remote) -> Device {
        let dir = tempfile::tempdir().unwrap();
        let header = VaultHeader::parse(&remote.read_header().unwrap()).unwrap();
        let keys = header.unlock_with_master(like.keys().master().clone()).unwrap();
        let vault = Vault::install(dir.path(), header, keys).unwrap();
        adopt(&vault).unwrap();
        Device { _dir: dir, vault }
    }

    fn pair() -> (tempfile::TempDir, Folder, Device, Device) {
        let cloud = tempfile::tempdir().unwrap();
        let (dir, vault, _) = fixtures::vault();
        let remote = Folder::new(cloud.path(), vault.id());
        enable(&vault).unwrap();
        let a = Device { _dir: dir, vault };
        a.sync(&remote);
        let b = join(&a.vault, &remote);
        b.sync(&remote);
        (cloud, remote, a, b)
    }

    fn add_file(device: &Device, name: &str, content: &[u8]) -> String {
        let source = tempfile::tempdir().unwrap();
        let path = source.path().join(name);
        std::fs::write(&path, content).unwrap();
        device.vault.import(&[path], None, &|_, _| {}).unwrap().added.remove(0)
    }

    fn exported(device: &Device, id: &str) -> Vec<u8> {
        let out = tempfile::tempdir().unwrap();
        std::fs::read(device.vault.export(id, out.path()).unwrap()).unwrap()
    }

    #[test]
    fn two_devices_converge() {
        let (_cloud, remote, a, b) = pair();
        let file = add_file(&a, "photo.bin", &[7; 5000]);
        let note = a.vault.create_note("Plan", "from a", None).unwrap();
        assert_eq!(a.vault.row(&file).unwrap().cloud, CloudState::Pending);
        a.sync(&remote);
        assert_eq!(a.vault.row(&file).unwrap().cloud, CloudState::Synced);
        assert_eq!(a.vault.row(&note).unwrap().cloud, CloudState::Synced);
        assert!(b.sync(&remote).changed);
        assert_eq!(b.names(), ["photo.bin", "Plan"]);
        assert_eq!(b.vault.name().unwrap(), "Home");
        assert_eq!(exported(&b, &file), [7; 5000]);
        assert_eq!(a.state(), b.state());
        assert_eq!(a.sync(&remote), Report::default(), "a second sync has nothing to do");
    }

    #[test]
    fn concurrent_edits_converge_and_lose_nothing() {
        let (_cloud, remote, a, b) = pair();
        let note = a.vault.create_note("Plan", "start", None).unwrap();
        a.sync(&remote);
        b.sync(&remote);

        fixtures::save(&a.vault, &note, "edited by a");
        fixtures::save(&b.vault, &note, "edited by b");
        b.vault.update(&note, Patch { tags: Some(vec!["b".into()]), ..Patch::default() }).unwrap();
        a.vault.set_favorite(std::slice::from_ref(&note), true).unwrap();
        for device in [&a, &b, &a, &b] {
            device.sync(&remote);
        }
        assert_eq!(a.state(), b.state());
        let detail = a.vault.detail(&note).unwrap();
        assert!(detail.item.favorite);
        assert_eq!(detail.item.tags, ["b"]);
        let bodies: Vec<String> = store::versions(&a.vault.db().unwrap(), &note)
            .unwrap()
            .into_iter()
            .filter_map(|v| v.1.body)
            .collect();
        for text in ["edited by a", "edited by b"] {
            assert!(bodies.iter().any(|body| body == text), "{text} survives in history");
        }
        // Both devices ask, and settling it on one settles it on the other.
        assert!(detail.item.conflict && b.vault.row(&note).unwrap().conflict);
        let other = &detail.conflicts[0];
        a.vault.settle(&note, &other.version, crate::vault::Settle::Theirs).unwrap();
        a.sync(&remote);
        b.sync(&remote);
        assert!(!b.vault.row(&note).unwrap().conflict);
        assert_eq!(b.vault.detail(&note).unwrap().body, other.body);
    }

    #[test]
    fn deletion_wins_everywhere_and_cleans_up() {
        let (_cloud, remote, a, b) = pair();
        let file = add_file(&a, "old.bin", b"bye");
        a.sync(&remote);
        b.sync(&remote);
        let object = b.vault.row(&file).unwrap().object.unwrap();

        a.vault.trash(std::slice::from_ref(&file)).unwrap();
        a.vault.purge(std::slice::from_ref(&file)).unwrap();
        b.vault.update(&file, Patch { name: Some("kept?".into()), ..Patch::default() }).unwrap();
        for device in [&a, &b, &a, &b] {
            device.sync(&remote);
        }
        assert_eq!(a.state(), b.state());
        assert!(a.names().is_empty() && b.names().is_empty());
        assert!(!a.vault.has_object(&object) && !b.vault.has_object(&object));
        assert!(!remote.list().unwrap().objects.contains(&object));
    }

    #[test]
    fn compaction_keeps_state_for_devices_old_and_new() {
        let (_cloud, remote, a, b) = pair();
        for n in 0..COMPACT_AT + 5 {
            a.vault.create_note(&format!("note {n:03}"), "x", None).unwrap();
        }
        a.sync(&remote);
        let listing = remote.list().unwrap();
        assert_eq!((listing.snapshots.len(), listing.operations.len()), (1, 0));
        b.sync(&remote);
        let c = join(&a.vault, &remote);
        c.sync(&remote);
        assert_eq!(a.state(), b.state());
        assert_eq!(a.state(), c.state());
        assert_eq!(c.names().len(), COMPACT_AT + 5);
    }

    #[test]
    fn a_new_password_reaches_other_devices() {
        let (_cloud, remote, a, b) = pair();
        a.vault.change_password(fixtures::PASSWORD, "another long phrase 77").unwrap();
        a.sync(&remote);
        b.sync(&remote);
        assert!(b.vault.header().unlock_with_password("another long phrase 77").is_ok());
    }

    #[test]
    fn simultaneous_password_changes_settle_on_one() {
        let (_cloud, remote, a, b) = pair();
        a.vault.change_password(fixtures::PASSWORD, "another long phrase 77").unwrap();
        b.vault.change_password(fixtures::PASSWORD, "some other phrase 4 b").unwrap();
        for device in [&a, &b, &a, &b] {
            device.sync(&remote);
        }
        assert_eq!(a.vault.header(), b.vault.header());
        assert_eq!(remote.read_header().unwrap(), a.vault.header().to_bytes());
    }

    #[test]
    fn an_emptied_remote_is_rebuilt() {
        let (cloud, remote, a, b) = pair();
        let file = add_file(&a, "keep.bin", b"keep me");
        a.sync(&remote);
        b.sync(&remote);
        std::fs::remove_dir_all(cloud.path().join("Snugg")).unwrap();
        a.sync(&remote);
        let c = join(&a.vault, &remote);
        c.sync(&remote);
        assert_eq!(exported(&c, &file), b"keep me");
        assert_eq!(a.names(), ["keep.bin"], "an empty remote never deletes local data");
    }

    #[test]
    fn damaged_remote_files_are_reported_and_contained() {
        let (cloud, remote, a, b) = pair();
        let file = add_file(&a, "x.bin", b"content");
        a.vault.create_note("fine", "", None).unwrap();
        a.sync(&remote);
        let object = a.vault.row(&file).unwrap().object.unwrap();
        let vault_dir = cloud.path().join("Snugg/vaults").join(a.vault.id());
        let damage = |path: &Path| {
            let mut bytes = std::fs::read(path).unwrap();
            let end = bytes.len() - 1;
            bytes[end] ^= 1;
            std::fs::write(path, bytes).unwrap();
        };
        damage(&vault_dir.join(format!("objects/{object}.enc")));
        std::fs::write(vault_dir.join(format!("operations/{}.enc", new_id())), b"junk").unwrap();
        let report = b.sync(&remote);
        assert_eq!(report.damaged, 2);
        assert_eq!(b.names(), ["fine", "x.bin"]);
        assert!(!b.vault.has_object(&object));

        std::fs::write(vault_dir.join("vault.header"), b"{}").unwrap();
        assert!(sync(&b.vault, &remote, true, &|_| {}).is_err());
        assert_eq!(b.names().len(), 2);
    }

    #[test]
    fn files_can_stay_in_the_cloud_until_needed() {
        let (_cloud, remote, a, b) = pair();
        let file = add_file(&a, "film.bin", &[1; 9000]);
        a.sync(&remote);
        sync(&b.vault, &remote, false, &|_| {}).unwrap();
        let row = b.vault.row(&file).unwrap();
        assert_eq!(row.cloud, CloudState::CloudOnly);
        let out = tempfile::tempdir().unwrap();
        assert!(matches!(b.vault.export(&file, out.path()), Err(Error::NotDownloaded)));
        fetch(&b.vault, &remote, &row.object.unwrap()).unwrap();
        assert_eq!(exported(&b, &file), [1; 9000]);
    }

    /// Fails after a set number of uploads, like a dropped connection.
    struct Flaky<'a>(&'a Folder, Mutex<usize>);
    impl Remote for Flaky<'_> {
        fn list(&self) -> Result<Listing> {
            self.0.list()
        }
        fn read_header(&self) -> Result<Vec<u8>> {
            self.0.read_header()
        }
        fn write_header(&self, bytes: &[u8]) -> Result<()> {
            self.0.write_header(bytes)
        }
        fn download(&self, area: Area, id: &str, sink: &mut dyn std::io::Write) -> Result<()> {
            self.0.download(area, id, sink)
        }
        fn upload(
            &self,
            area: Area,
            id: &str,
            source: &mut dyn crate::remote::Source,
            len: u64,
        ) -> Result<()> {
            let mut left = self.1.lock().unwrap();
            if *left == 0 {
                return Err(Error::Offline);
            }
            *left -= 1;
            self.0.upload(area, id, source, len)
        }
        fn delete(&self, area: Area, id: &str) -> Result<()> {
            self.0.delete(area, id)
        }
    }

    #[test]
    fn an_interruption_at_any_point_is_recoverable() {
        let (_cloud, remote, a, b) = pair();
        for round in 0..5 {
            add_file(&a, &format!("{round}-one.bin"), b"1");
            add_file(&a, &format!("{round}-two.bin"), b"2");
            let flaky = Flaky(&remote, Mutex::new(round));
            let result = sync(&a.vault, &flaky, true, &|_| {});
            assert_eq!(result.is_err(), round < 4);
            // Another device never sees an item whose file is missing.
            b.sync(&remote);
            for item in b.vault.list(&Query::default()).unwrap() {
                assert_ne!(item.cloud, CloudState::CloudOnly, "{} after {round}", item.name);
            }
            a.sync(&remote);
            b.sync(&remote);
            assert_eq!(a.state(), b.state());
        }
    }

    #[test]
    fn a_backup_restores_everything_without_a_cloud() {
        let (_dir, vault, _) = fixtures::vault();
        let original = Device { _dir, vault };
        let file = add_file(&original, "deed.pdf", &[9; 70_000]);
        original.vault.create_note("Will", "to the cat", None).unwrap();
        let drive = tempfile::tempdir().unwrap();
        let target = Folder::new(drive.path(), original.vault.id());
        assert_eq!(back_up(&original.vault, &target, &|_| {}).unwrap(), 0);
        back_up(&original.vault, &target, &|_| {}).unwrap();
        assert_eq!(remote_counts(&target), (1, 1));

        for picked in ["", "Snugg", "Snugg/vaults"] {
            let found = Folder::discover(&drive.path().join(picked));
            assert_eq!(found.len(), 1, "picked {picked:?}");
            assert_eq!(found[0].0, drive.path());
        }
        let header = Folder::discover(drive.path()).remove(0).1;
        let keys = header.unlock_with_password(fixtures::PASSWORD).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let copy = Vault::install(dir.path(), header, keys).unwrap();
        restore(&copy, &target, &|_| {}).unwrap();
        let copy = Device { _dir: dir, vault: copy };
        assert_eq!(original.state(), copy.state());
        assert_eq!(exported(&copy, &file), [9; 70_000]);
        assert!(!enabled(&copy.vault).unwrap());
    }

    #[test]
    fn only_files_the_cloud_holds_are_freed() {
        let (_cloud, remote, a, _b) = pair();
        let kept = add_file(&a, "kept.bin", &[1; 9000]);
        let freed = add_file(&a, "freed.bin", &[2; 9000]);
        a.vault.set_pinned(&[format!("item:{kept}")], true).unwrap();
        assert_eq!(free_up(&a.vault, &remote, None).unwrap(), 0, "nothing is uploaded yet");
        a.sync(&remote);
        assert!(free_up(&a.vault, &remote, None).unwrap() > 9000);
        assert_eq!(a.vault.row(&freed).unwrap().cloud, CloudState::CloudOnly);
        assert_eq!(a.vault.row(&kept).unwrap().cloud, CloudState::Synced);
        // Pinning its collection brings it back, without "keep everything".
        let folder = a.vault.create_collection("Offline").unwrap();
        a.vault.set_membership(std::slice::from_ref(&freed), &folder, true).unwrap();
        a.vault.set_pinned(&[format!("collection:{folder}")], true).unwrap();
        sync(&a.vault, &remote, false, &|_| {}).unwrap();
        assert_eq!(exported(&a, &freed), [2; 9000]);
    }

    /// A cloud that fails, reorders and repeats itself on a repeatable schedule.
    struct Unreliable<'a> {
        folder: &'a Folder,
        dice: Mutex<u64>,
        one_in: u64,
    }

    impl Unreliable<'_> {
        fn roll(&self, sides: u64) -> u64 {
            // xorshift: small, and the same every time for the same seed.
            let mut state = self.dice.lock().unwrap();
            *state ^= *state << 13;
            *state ^= *state >> 7;
            *state ^= *state << 17;
            *state % sides
        }
        fn maybe_fail(&self) -> Result<()> {
            if self.one_in == 0 || self.roll(self.one_in) > 0 {
                return Ok(());
            }
            Err(match self.roll(3) {
                0 => Error::Offline,
                1 => Error::AuthExpired,
                _ => Error::QuotaExceeded,
            })
        }
    }

    impl Remote for Unreliable<'_> {
        fn list(&self) -> Result<Listing> {
            self.maybe_fail()?;
            self.folder.list()
        }
        fn read_header(&self) -> Result<Vec<u8>> {
            self.folder.read_header()
        }
        fn write_header(&self, bytes: &[u8]) -> Result<()> {
            self.maybe_fail()?;
            self.folder.write_header(bytes)
        }
        fn download(&self, area: Area, id: &str, sink: &mut dyn std::io::Write) -> Result<()> {
            if let Err(error) = self.maybe_fail() {
                sink.write_all(b"only the beginn")?;
                return Err(error);
            }
            self.folder.download(area, id, sink)
        }
        fn upload(
            &self,
            area: Area,
            id: &str,
            source: &mut dyn crate::remote::Source,
            len: u64,
        ) -> Result<()> {
            self.maybe_fail()?;
            self.folder.upload(area, id, source, len)?;
            // Sometimes it arrives but the confirmation doesn't.
            self.maybe_fail()
        }
        fn delete(&self, area: Area, id: &str) -> Result<()> {
            self.maybe_fail()?;
            self.folder.delete(area, id)
        }
    }

    #[test]
    fn devices_agree_after_any_amount_of_trouble() {
        for seed in 1..=6u64 {
            let (_cloud, remote, a, b) = pair();
            let c = join(&a.vault, &remote);
            c.sync(&remote);
            let devices = [&a, &b, &c];
            let mut cloud =
                Unreliable { folder: &remote, dice: Mutex::new(seed * 0x9E37_79B9), one_in: 6 };
            let mut written: Vec<String> = Vec::new();
            for step in 0..60 {
                let device = devices[cloud.roll(3) as usize];
                let notes = device.vault.list(&Query::default()).unwrap();
                let pick = notes.get(cloud.roll(notes.len().max(1) as u64) as usize);
                match (cloud.roll(8), pick) {
                    (0..=1, _) | (_, None) => {
                        let text = format!("note {seed}-{step}");
                        device.vault.create_note(&text, &text, None).unwrap();
                        written.push(text);
                    }
                    (2..=3, Some(note)) if note.kind == "note" => {
                        fixtures::save(&device.vault, &note.id, &format!("edit {seed}-{step}"));
                    }
                    (4, _) => drop(add_file(device, &format!("{step}.bin"), &[step as u8; 600])),
                    (5, Some(note)) => {
                        device.vault.set_favorite(std::slice::from_ref(&note.id), true).unwrap();
                    }
                    _ => drop(sync(&device.vault, &cloud, true, &|_| {})),
                }
            }
            cloud.one_in = 0;
            for device in devices.iter().chain(&devices).chain(&devices) {
                sync(&device.vault, &cloud, true, &|_| {}).unwrap();
            }
            assert_eq!(a.state(), b.state(), "seed {seed}");
            assert_eq!(a.state(), c.state(), "seed {seed}");
            let names = a.names();
            assert!(written.iter().all(|n| names.contains(n)), "seed {seed} lost a note");
            for item in a.vault.list(&Query::default()).unwrap() {
                assert_ne!(item.cloud, CloudState::CloudOnly, "seed {seed}: {}", item.name);
            }
            assert!(c.vault.check(&|_, _| {}).unwrap().damaged.is_empty());
        }
    }

    fn remote_counts(remote: &Folder) -> (usize, usize) {
        let listing = remote.list().unwrap();
        (listing.objects.len(), listing.snapshots.len())
    }
}
