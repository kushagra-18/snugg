//! The encrypted local database: registers, their materialised view, and the
//! bookkeeping that synchronisation needs.

use std::collections::BTreeSet;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

use crate::crypto::{self, SecretKey};
use crate::error::{Error, Result};

const SCHEMA: &str = "
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE registers (
    entity TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL,
    lamport INTEGER NOT NULL, device TEXT NOT NULL,
    PRIMARY KEY (entity, field)
) WITHOUT ROWID;
CREATE TABLE items (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
    size INTEGER NOT NULL, object TEXT, thumb TEXT, favorite INTEGER NOT NULL,
    tags TEXT NOT NULL, note TEXT NOT NULL, excerpt TEXT NOT NULL,
    created_at INTEGER NOT NULL, modified_at INTEGER NOT NULL, trashed_at INTEGER,
    search TEXT NOT NULL, conflict INTEGER NOT NULL DEFAULT 0, expires TEXT
) WITHOUT ROWID;
CREATE TABLE membership (
    item TEXT NOT NULL, collection TEXT NOT NULL, PRIMARY KEY (collection, item)
) WITHOUT ROWID;
CREATE INDEX membership_item ON membership (item);
CREATE TABLE outbox (seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, data BLOB NOT NULL);
CREATE TABLE dirty (op TEXT NOT NULL, entity TEXT NOT NULL, PRIMARY KEY (entity, op)) WITHOUT ROWID;
CREATE TABLE merged (id TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE uploaded (object TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE garbage (object TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE pins (entity TEXT PRIMARY KEY) WITHOUT ROWID;
PRAGMA user_version = 2;
";

/// From 0.1.0: conflict marks, expiry dates and per-item offline copies.
const TO_2: &str = "
ALTER TABLE items ADD COLUMN conflict INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN expires TEXT;
CREATE TABLE pins (entity TEXT PRIMARY KEY) WITHOUT ROWID;
PRAGMA user_version = 2;
";

/// One write: entity, field, value.
pub type Set = (String, String, Value);

#[derive(Serialize, Deserialize)]
#[cfg_attr(test, derive(Clone, Debug))]
pub struct Operation {
    pub v: u32,
    pub device: String,
    pub lamport: i64,
    pub sets: Vec<Set>,
}

#[derive(Serialize, Deserialize)]
pub struct Snapshot {
    pub v: u32,
    pub registers: Vec<(String, String, Value, i64, String)>,
    pub operations: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Version {
    pub at: i64,
    /// When this run of edits started. Rapid saves replace each other until
    /// the run is a few minutes old, so history stays readable.
    #[serde(default)]
    pub began: i64,
    pub size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub object: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret: Option<Secret>,
    /// The version this one was written on top of. Two versions that don't
    /// descend from each other are a conflict. Empty for an item's first
    /// version, and absent in versions written by 0.1.0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    /// Conflicting versions that someone has looked at and settled here.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub merged: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Secret {
    pub template: String,
    pub fields: Vec<SecretField>,
    /// A calendar date, `YYYY-MM-DD`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires: Option<String>,
    /// Ids of items in this vault that belong with the secret.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SecretField {
    pub label: String,
    pub value: String,
    #[serde(default)]
    pub concealed: bool,
}

pub fn open(path: &Path, key: &SecretKey) -> Result<Connection> {
    let db = Connection::open(path)?;
    let pragma = Zeroizing::new(format!("PRAGMA key = \"x'{}'\";", crypto::hex(key.expose())));
    db.execute_batch(&pragma)?;
    // Temporary tables and sorts must never reach the disk in the clear.
    db.execute_batch(
        "PRAGMA temp_store = MEMORY; PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON;",
    )?;
    let version: i64 =
        db.query_row("PRAGMA user_version", [], |row| row.get(0)).map_err(|_| Error::Tampered)?;
    db.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))?;
    db.execute_batch("PRAGMA synchronous = FULL;")?;
    match version {
        0 => {
            db.execute_batch(&format!("BEGIN; {SCHEMA} COMMIT;"))?;
            set_meta(&db, "device", &crypto::new_id())?;
            set_meta(&db, "lamport", "0")?;
        }
        1 => db.execute_batch(&format!("BEGIN; {TO_2} COMMIT;"))?,
        2 => {}
        _ => return Err(Error::UnsupportedVersion),
    }
    Ok(db)
}

pub fn meta(db: &Connection, key: &str) -> Result<Option<String>> {
    Ok(db
        .prepare_cached("SELECT value FROM meta WHERE key = ?1")?
        .query_row([key], |row| row.get(0))
        .optional()?)
}

pub fn set_meta(db: &Connection, key: &str, value: &str) -> Result<()> {
    db.execute(
        "INSERT INTO meta VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        [key, value],
    )?;
    Ok(())
}

pub fn lamport(db: &Connection) -> Result<i64> {
    Ok(meta(db, "lamport")?.and_then(|v| v.parse().ok()).unwrap_or(0))
}

pub fn register(
    db: &Connection,
    entity: &str,
    field: &str,
) -> Result<Option<(Value, i64, String)>> {
    let row = db
        .prepare_cached(
            "SELECT value, lamport, device FROM registers WHERE entity = ?1 AND field = ?2",
        )?
        .query_row([entity, field], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?)))
        .optional()?;
    row.map(|(value, lamport, device)| Ok((serde_json::from_str(&value)?, lamport, device)))
        .transpose()
}

/// A version with its id and the device that wrote it.
pub type Authored = (String, Version, String);

/// Versions of an item that still have content, newest first.
pub fn versions(db: &Connection, item: &str) -> Result<Vec<Authored>> {
    let mut statement = db.prepare_cached(
        "SELECT substr(field, 3), value, device FROM registers
         WHERE entity = ?1 AND field >= 'v:' AND field < 'v;' AND value <> 'null'",
    )?;
    let rows = statement.query_map([format!("item:{item}")], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (id, value, device) = row?;
        out.push((id, serde_json::from_str::<Version>(&value)?, device));
    }
    out.sort_by(|a, b| (b.1.at, &b.0).cmp(&(a.1.at, &a.0)));
    Ok(out)
}

/// The version ids `from` was built on, itself first and the oldest last.
pub fn ancestry(versions: &[Authored], from: &str) -> Vec<String> {
    let mut found = vec![from.to_owned()];
    let mut next = 0;
    while let Some(id) = found.get(next).cloned() {
        next += 1;
        let Some((_, version, _)) = versions.iter().find(|v| v.0 == id) else { continue };
        for id in version.parent.iter().chain(&version.merged) {
            if !found.contains(id) {
                found.push(id.clone());
            }
        }
    }
    found
}

/// Versions that were written without knowledge of the current one and haven't
/// been settled since. Versions from 0.1.0 have no parent and never count.
pub fn conflicts(versions: &[Authored], current: &str) -> Vec<String> {
    let known = ancestry(versions, current);
    let followed: BTreeSet<&String> =
        versions.iter().flat_map(|v| v.1.parent.iter().chain(&v.1.merged)).collect();
    // Two people making the same change don't disagree.
    let current = versions.iter().find(|v| v.0 == current).map(|v| &v.1);
    let same = |v: &Version| {
        current.is_some_and(|c| (&c.body, &c.secret, &c.object) == (&v.body, &v.secret, &v.object))
    };
    versions
        .iter()
        .filter(|(id, v, _)| {
            v.parent.is_some() && !known.contains(id) && !followed.contains(id) && !same(v)
        })
        .map(|v| v.0.clone())
        .collect()
}

fn object_in(field: &str, value: &Value) -> Option<String> {
    let id = match field {
        "thumb" => value.as_str(),
        _ if field.starts_with("v:") => value["object"].as_str(),
        _ => None,
    };
    id.filter(|id| crypto::is_id(id)).map(str::to_owned)
}

fn discard(tx: &Transaction, object: Option<String>) -> Result<()> {
    if let Some(object) = object {
        tx.execute("INSERT OR IGNORE INTO garbage VALUES (?1)", [object])?;
    }
    Ok(())
}

/// Merges one register. Order never matters; see docs/VAULT_FORMAT.md.
fn merge(tx: &Transaction, set: &Set, lamport: i64, device: &str) -> Result<()> {
    let (entity, field, value) = set;
    if let Some((_, known, author)) = register(tx, entity, "deleted")? {
        if field != "deleted" {
            return discard(tx, object_in(field, value));
        }
        // Deleted twice. Keep the later clock, so every device keeps the same one.
        if value == &Value::Bool(true) && (lamport, device) > (known, author.as_str()) {
            tx.execute(
                "UPDATE registers SET lamport = ?2, device = ?3
                 WHERE entity = ?1 AND field = 'deleted'",
                params![entity, lamport, device],
            )?;
        }
        return Ok(());
    }
    if field == "deleted" {
        if value != &Value::Bool(true) {
            return Ok(());
        }
        let mut statement =
            tx.prepare_cached("SELECT field, value FROM registers WHERE entity = ?1")?;
        let rows = statement
            .query_map([entity], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (field, value) in rows {
            discard(tx, object_in(&field, &serde_json::from_str(&value)?))?;
        }
        tx.execute("DELETE FROM registers WHERE entity = ?1", [entity])?;
    } else if let Some((old, old_lamport, old_device)) = register(tx, entity, field)? {
        let wins = (lamport, device) > (old_lamport, old_device.as_str());
        let (loser, winner) = if wins { (&old, value) } else { (value, &old) };
        let lost = object_in(field, loser);
        if lost != object_in(field, winner) {
            discard(tx, lost)?;
        }
        if !wins {
            return Ok(());
        }
    }
    tx.prepare_cached(
        "INSERT INTO registers VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (entity, field)
         DO UPDATE SET value = excluded.value, lamport = excluded.lamport, device = excluded.device",
    )?
    .execute(params![entity, field, value.to_string(), lamport, device])?;
    Ok(())
}

fn materialise(tx: &Transaction, entity: &str) -> Result<()> {
    let Some(id) = entity.strip_prefix("item:") else {
        return Ok(());
    };
    tx.execute("DELETE FROM items WHERE id = ?1", [id])?;
    tx.execute("DELETE FROM membership WHERE item = ?1", [id])?;
    let get = |field: &str| -> Result<Value> {
        Ok(register(tx, entity, field)?.map_or(Value::Null, |r| r.0))
    };
    let kind = get("kind")?;
    let Some(kind) = kind.as_str() else {
        return Ok(()); // Deleted, or its creation hasn't arrived yet.
    };
    let versions = versions(tx, id)?;
    let current = get("current")?;
    let current = versions
        .iter()
        .find(|(version, ..)| Some(version.as_str()) == current.as_str())
        .or(versions.first());
    let conflict = current.is_some_and(|c| !conflicts(&versions, &c.0).is_empty());
    let current = current.map(|(_, version, _)| version);

    let name = get("name")?.as_str().unwrap_or("Untitled").to_owned();
    let note = get("note")?.as_str().unwrap_or_default().to_owned();
    let tags: Vec<String> = serde_json::from_value(get("tags")?).unwrap_or_default();
    let mut search = vec![name.clone(), note.clone(), tags.join(" ")];
    let mut excerpt = String::new();
    if let Some(body) = current.and_then(|v| v.body.as_ref()) {
        excerpt = body.trim().chars().take(280).collect();
        search.push(body.clone());
    }
    if let Some(secret) = current.and_then(|v| v.secret.as_ref()) {
        excerpt = secret.template.clone();
        // Concealed values are deliberately not searchable.
        for field in &secret.fields {
            search.push(field.label.clone());
            if !field.concealed {
                search.push(field.value.clone());
            }
        }
    }
    let created = get("created_at")?.as_i64().unwrap_or(0);
    tx.prepare_cached(
        "INSERT INTO items VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
    )?
    .execute(params![
        id,
        kind,
        name,
        get("mime")?.as_str().unwrap_or("application/octet-stream"),
        current.map_or(0, |v| v.size) as i64,
        current.and_then(|v| v.object.as_ref()),
        get("thumb")?.as_str(),
        get("favorite")?.as_bool().unwrap_or(false),
        serde_json::to_string(&tags)?,
        note,
        excerpt,
        created,
        get("modified_at")?.as_i64().unwrap_or(created),
        get("trashed_at")?.as_i64(),
        search.join("\n").to_lowercase(),
        conflict,
        current.and_then(|v| v.secret.as_ref()).and_then(|s| s.expires.as_ref()),
    ])?;
    tx.execute(
        "INSERT INTO membership SELECT ?2, substr(field, 4) FROM registers
         WHERE entity = ?1 AND field >= 'in:' AND field < 'in;' AND value = 'true'",
        [entity, id],
    )?;
    Ok(())
}

pub fn apply(tx: &Transaction, operation: &Operation) -> Result<()> {
    if operation.v != 1 {
        return Err(Error::UnsupportedVersion);
    }
    let mut touched = BTreeSet::new();
    for set in &operation.sets {
        merge(tx, set, operation.lamport, &operation.device)?;
        touched.insert(set.0.as_str());
    }
    touched.into_iter().try_for_each(|entity| materialise(tx, entity))?;
    if operation.lamport > lamport(tx)? {
        set_meta(tx, "lamport", &operation.lamport.to_string())?;
    }
    Ok(())
}

pub fn apply_snapshot(tx: &Transaction, snapshot: &Snapshot) -> Result<()> {
    if snapshot.v != 1 {
        return Err(Error::UnsupportedVersion);
    }
    let mut touched = BTreeSet::new();
    let mut newest = lamport(tx)?;
    for (entity, field, value, lamport, device) in &snapshot.registers {
        merge(tx, &(entity.clone(), field.clone(), value.clone()), *lamport, device)?;
        touched.insert(entity.as_str());
        newest = newest.max(*lamport);
    }
    touched.into_iter().try_for_each(|entity| materialise(tx, entity))?;
    set_meta(tx, "lamport", &newest.to_string())
}

pub fn snapshot(db: &Connection, operations: Vec<String>) -> Result<Snapshot> {
    let mut statement = db.prepare(
        "SELECT entity, field, value, lamport, device FROM registers ORDER BY entity, field",
    )?;
    let rows = statement.query_map([], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get::<_, String>(2)?, r.get(3)?, r.get(4)?))
    })?;
    let mut registers = Vec::new();
    for row in rows {
        let (entity, field, value, lamport, device) = row?;
        registers.push((entity, field, serde_json::from_str(&value)?, lamport, device));
    }
    Ok(Snapshot { v: 1, registers, operations })
}
