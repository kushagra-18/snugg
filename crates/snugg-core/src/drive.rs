//! Google Drive as a remote, limited to files Snugg itself created.

use std::collections::{BTreeMap, HashMap};
use std::io::{Cursor, Read, SeekFrom, Write};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ureq::http::{Method, Request, Response};
use ureq::{Body, SendBody};

use crate::crypto::{VaultHeader, is_id};
use crate::error::{Error, Result};
use crate::oauth::{Session, offline};
use crate::remote::{Area, Listing, Remote, Source};

const FOLDER: &str = "application/vnd.google-apps.folder";
const SMALL: u64 = 4 * 1024 * 1024;
/// Must be a multiple of 256 KiB.
const PART: u64 = 8 * 1024 * 1024;
const ATTEMPTS: u32 = 5;
/// Even with a working change feed, look at everything once a day.
const RELIST_AFTER: i64 = 24 * 60 * 60 * 1000;

#[derive(Clone, Debug, Serialize)]
pub struct Account {
    pub email: String,
    pub used: u64,
    pub limit: Option<u64>,
}

#[derive(Deserialize)]
struct DriveFile {
    id: String,
    #[serde(default)]
    name: String,
}

/// What Drive held at some moment, and the token that asks what changed since.
#[derive(Default, Serialize, Deserialize)]
struct Known {
    token: String,
    /// When everything was last listed in full, in Unix milliseconds.
    full_at: i64,
    /// File id to name and kind.
    files: BTreeMap<String, (String, String)>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangeList {
    #[serde(default)]
    changes: Vec<Change>,
    next_page_token: Option<String>,
    new_start_page_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Change {
    file_id: Option<String>,
    #[serde(default)]
    removed: bool,
    file: Option<ChangedFile>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangedFile {
    #[serde(default)]
    name: String,
    #[serde(default)]
    trashed: bool,
    #[serde(default)]
    app_properties: HashMap<String, String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileList {
    #[serde(default)]
    files: Vec<DriveFile>,
    next_page_token: Option<String>,
}

/// Shared by everything that talks to Drive.
struct Api {
    session: Arc<Session>,
    /// First retry delay. Tests make it tiny.
    pause: Duration,
}

impl Api {
    fn url(&self, path: &str, query: &[(&str, &str)]) -> Result<String> {
        self.address(&self.session.endpoints.api, path, query)
    }

    fn address(&self, base: &str, path: &str, query: &[(&str, &str)]) -> Result<String> {
        let mut url = url::Url::parse(&format!("{base}{path}"))
            .map_err(|_| Error::invalid("The Drive address isn't valid."))?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        Ok(url.into())
    }

    /// Sends a request, refreshing the token and backing off when asked to.
    /// `body` is rebuilt for every attempt.
    fn send(
        &self,
        method: Method,
        url: &str,
        headers: &[(&str, String)],
        body: &mut dyn FnMut() -> Result<Vec<u8>>,
    ) -> Result<Response<Body>> {
        let mut refresh = false;
        let mut attempt = 0;
        loop {
            attempt += 1;
            let token = self.session.access_token(refresh)?;
            let mut request = Request::builder()
                .method(method.clone())
                .uri(url)
                .header("Authorization", format!("Bearer {}", token.as_str()));
            for (name, value) in headers {
                request = request.header(*name, value);
            }
            let bytes = body()?;
            let mut reader = Cursor::new(&bytes);
            let sent = if matches!(method, Method::GET | Method::DELETE) {
                let request = request.body(()).map_err(|e| Error::Remote(e.to_string()))?;
                self.session.agent.run(request)
            } else {
                let request = request
                    .header("Content-Length", bytes.len().to_string())
                    .body(SendBody::from_reader(&mut reader))
                    .map_err(|e| Error::Remote(e.to_string()))?;
                self.session.agent.run(request)
            };
            let last = attempt >= ATTEMPTS;
            let mut response = match sent.map_err(offline) {
                Ok(response) => response,
                Err(Error::Offline) if !last => {
                    self.wait(attempt);
                    continue;
                }
                Err(error) => return Err(error),
            };
            let status = response.status().as_u16();
            match status {
                200..=299 | 308 => return Ok(response),
                401 if !refresh => {
                    refresh = true;
                    continue;
                }
                401 => return Err(Error::AuthExpired),
                404 => return Err(Error::NotFound),
                _ => {}
            }
            let detail: Value = response.body_mut().read_json().unwrap_or_default();
            let reason = detail["error"]["errors"][0]["reason"].as_str().unwrap_or_default();
            let busy = status == 429
                || status >= 500
                || matches!(reason, "rateLimitExceeded" | "userRateLimitExceeded");
            if busy && !last {
                self.wait(attempt);
                continue;
            }
            if reason == "storageQuotaExceeded" {
                return Err(Error::QuotaExceeded);
            }
            let message = detail["error"]["message"].as_str().unwrap_or("no details were given");
            return Err(Error::Remote(format!("{message} ({status})")));
        }
    }

    fn wait(&self, attempt: u32) {
        // Jitter keeps several devices from retrying in step.
        let jitter = 1.0 + crate::crypto::random::<1>()[0] as f64 / 512.0;
        std::thread::sleep(self.pause.mul_f64(f64::from(1 << (attempt - 1)) * jitter));
    }

    fn get(&self, url: &str) -> Result<Response<Body>> {
        self.send(Method::GET, url, &[], &mut || Ok(Vec::new()))
    }

    fn send_json(&self, method: Method, url: &str, body: &Value) -> Result<Response<Body>> {
        let headers = [("Content-Type", "application/json; charset=UTF-8".to_owned())];
        self.send(method, url, &headers, &mut || Ok(serde_json::to_vec(body)?))
    }

    fn find(&self, query: &str) -> Result<Vec<DriveFile>> {
        let mut files = Vec::new();
        let mut page: Option<String> = None;
        loop {
            let mut parameters = vec![
                ("q", query),
                ("spaces", "drive"),
                ("pageSize", "1000"),
                ("orderBy", "createdTime"),
                ("fields", "nextPageToken,files(id,name)"),
            ];
            if let Some(token) = &page {
                parameters.push(("pageToken", token));
            }
            let mut response = self.get(&self.url("/files", &parameters)?)?;
            let list: FileList =
                response.body_mut().with_config().limit(64 << 20).read_json().map_err(offline)?;
            files.extend(list.files);
            match list.next_page_token {
                Some(token) => page = Some(token),
                None => return Ok(files),
            }
        }
    }

    fn read(&self, file: &str, sink: &mut dyn Write) -> Result<()> {
        let mut response = self.get(&self.url(&format!("/files/{file}"), &[("alt", "media")])?)?;
        let mut reader = response.body_mut().with_config().limit(u64::MAX).reader();
        let mut buffer = vec![0; 64 * 1024];
        loop {
            // A failed read means the connection; a failed write means the disk.
            let count = reader.read(&mut buffer).map_err(|_| Error::Offline)?;
            if count == 0 {
                return Ok(());
            }
            sink.write_all(&buffer[..count])?;
        }
    }
}

pub fn account(session: &Arc<Session>) -> Result<Account> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct About {
        user: User,
        storage_quota: Quota,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct User {
        email_address: String,
    }
    #[derive(Deserialize)]
    struct Quota {
        limit: Option<String>,
        usage: Option<String>,
    }
    let api = Api { session: session.clone(), pause: Duration::from_millis(500) };
    let url = api.url("/about", &[("fields", "user(emailAddress),storageQuota(limit,usage)")])?;
    let about: About = api.get(&url)?.body_mut().read_json().map_err(offline)?;
    let number = |text: Option<String>| text.and_then(|t| t.parse().ok());
    Ok(Account {
        email: about.user.email_address,
        used: number(about.storage_quota.usage).unwrap_or(0),
        limit: number(about.storage_quota.limit),
    })
}

/// One vault in Drive. Files are found by private properties rather than by
/// folder, so moving or renaming the Snugg folder doesn't break anything.
pub struct Drive {
    api: Api,
    vault_id: String,
    /// Drive allows several files with one name, so each name maps to a list.
    files: Mutex<HashMap<String, Vec<String>>>,
    folders: Mutex<HashMap<String, String>>,
}

const HEADER: &str = "vault.header";

fn file_name(id: &str) -> String {
    format!("{id}.enc")
}

impl Drive {
    pub fn new(session: Arc<Session>, vault_id: &str) -> Result<Self> {
        if !is_id(vault_id) {
            return Err(Error::Tampered);
        }
        Ok(Self {
            api: Api { session, pause: Duration::from_millis(500) },
            vault_id: vault_id.to_owned(),
            files: Mutex::default(),
            folders: Mutex::default(),
        })
    }

    /// Every vault this app has stored in the connected account.
    pub fn discover(session: &Arc<Session>) -> Result<Vec<VaultHeader>> {
        let api = Api { session: session.clone(), pause: Duration::from_millis(500) };
        let query = "appProperties has { key='snugg' and value='header' } and trashed = false";
        let mut found: HashMap<String, VaultHeader> = HashMap::new();
        for file in api.find(query)? {
            let mut bytes = Vec::new();
            api.read(&file.id, &mut bytes)?;
            // Something unreadable shouldn't hide the vaults that are fine.
            let Ok(header) = VaultHeader::parse(&bytes) else { continue };
            match found.get(&header.vault_id) {
                Some(known) if known.revision >= header.revision => {}
                _ => drop(found.insert(header.vault_id.clone(), header)),
            }
        }
        let mut headers: Vec<_> = found.into_values().collect();
        headers.sort_by_key(|h| std::cmp::Reverse(h.created_at));
        Ok(headers)
    }

    fn properties(&self, kind: &str) -> Value {
        json!({ "snugg": kind, "vault": self.vault_id })
    }

    /// Finds or creates a folder, remembering it for next time.
    fn folder(&self, kind: &str, name: &str, parent: Option<&str>) -> Result<String> {
        if let Some(id) = self.lock(&self.folders).get(kind) {
            return Ok(id.clone());
        }
        // The two outer folders are shared by every vault.
        let shared = parent.is_none() || kind == "vaults";
        let mut query = format!(
            "appProperties has {{ key='snugg' and value='{kind}' }} and mimeType = '{FOLDER}' \
             and trashed = false"
        );
        if !shared {
            query +=
                &format!(" and appProperties has {{ key='vault' and value='{}' }}", self.vault_id);
        }
        let id = match self.api.find(&query)?.into_iter().next() {
            Some(folder) => folder.id,
            None => {
                let mut metadata = json!({
                    "name": name,
                    "mimeType": FOLDER,
                    "appProperties": { "snugg": kind },
                });
                if !shared {
                    metadata["appProperties"] = self.properties(kind);
                }
                if let Some(parent) = parent {
                    metadata["parents"] = json!([parent]);
                }
                let url = self.api.url("/files", &[("fields", "id,name")])?;
                let mut response = self.api.send_json(Method::POST, &url, &metadata)?;
                response.body_mut().read_json::<DriveFile>().map_err(offline)?.id
            }
        };
        self.lock(&self.folders).insert(kind.to_owned(), id.clone());
        Ok(id)
    }

    fn vault_folder(&self) -> Result<String> {
        let root = self.folder("root", "Snugg", None)?;
        let vaults = self.folder("vaults", "vaults", Some(&root))?;
        self.folder("vault-folder", &self.vault_id, Some(&vaults))
    }

    fn lock<'a, T>(&self, mutex: &'a Mutex<T>) -> std::sync::MutexGuard<'a, T> {
        mutex.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn ids(&self, name: &str) -> Vec<String> {
        self.lock(&self.files).get(name).cloned().unwrap_or_default()
    }

    fn create(
        &self,
        name: &str,
        kind: &str,
        parent: &str,
        source: &mut dyn Source,
        len: u64,
    ) -> Result<()> {
        let metadata = json!({
            "name": name,
            "parents": [parent],
            "mimeType": "application/octet-stream",
            "appProperties": self.properties(kind),
        });
        let id = if len <= SMALL {
            self.create_small(&metadata, source)?
        } else {
            self.create_large(&metadata, source, len)?
        };
        self.lock(&self.files).entry(name.to_owned()).or_default().push(id);
        Ok(())
    }

    fn create_small(&self, metadata: &Value, source: &mut dyn Source) -> Result<String> {
        let boundary = crate::crypto::new_id();
        let mut body = format!(
            "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{metadata}\r\n\
             --{boundary}\r\nContent-Type: application/octet-stream\r\n\r\n"
        )
        .into_bytes();
        source.read_to_end(&mut body)?;
        body.extend(format!("\r\n--{boundary}--").bytes());
        let url = self.api.address(
            &self.api.session.endpoints.upload,
            "/files",
            &[("uploadType", "multipart"), ("fields", "id,name")],
        )?;
        let kind = [("Content-Type", format!("multipart/related; boundary={boundary}"))];
        let mut response = self.api.send(Method::POST, &url, &kind, &mut || Ok(body.clone()))?;
        Ok(response.body_mut().read_json::<DriveFile>().map_err(offline)?.id)
    }

    fn create_large(&self, metadata: &Value, source: &mut dyn Source, len: u64) -> Result<String> {
        let url = self.api.address(
            &self.api.session.endpoints.upload,
            "/files",
            &[("uploadType", "resumable"), ("fields", "id,name")],
        )?;
        let headers = [
            ("Content-Type", "application/json; charset=UTF-8".to_owned()),
            ("X-Upload-Content-Length", len.to_string()),
        ];
        let body = serde_json::to_vec(metadata)?;
        let started = self.api.send(Method::POST, &url, &headers, &mut || Ok(body.clone()))?;
        let upload = started
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| Error::Remote("the upload didn't start".into()))?
            .to_owned();

        let mut sent = 0u64;
        let mut stalls = 0;
        loop {
            let size = PART.min(len - sent);
            source.seek(SeekFrom::Start(sent))?;
            let mut part = Vec::with_capacity(size as usize);
            source.take(size).read_to_end(&mut part)?;
            let range = format!("bytes {sent}-{}/{len}", sent + size - 1);
            let result =
                self.api.send(Method::PUT, &upload, &[("Content-Range", range)], &mut || {
                    Ok(part.clone())
                });
            // When a part fails for good, ask Drive how much it has and go on
            // from there.
            let mut response = match result {
                Ok(response) => response,
                Err(error @ (Error::NotFound | Error::AuthExpired | Error::QuotaExceeded)) => {
                    return Err(match error {
                        Error::NotFound => Error::Remote("the upload expired".into()),
                        other => other,
                    });
                }
                Err(_) => self.api.send(
                    Method::PUT,
                    &upload,
                    &[("Content-Range", format!("bytes */{len}"))],
                    &mut || Ok(Vec::new()),
                )?,
            };
            if response.status().as_u16() != 308 {
                return Ok(response.body_mut().read_json::<DriveFile>().map_err(offline)?.id);
            }
            let stored = response
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.rsplit('-').next()?.parse::<u64>().ok())
                .map_or(0, |end| end + 1);
            stalls = if stored > sent { 0 } else { stalls + 1 };
            if stalls >= ATTEMPTS || stored >= len {
                return Err(Error::Remote("the upload stopped making progress".into()));
            }
            sent = stored;
        }
    }
}

impl Drive {
    fn everything(&self) -> Result<Known> {
        // Taken first, so nothing that happens while listing is missed.
        let mut response = self.api.get(&self.api.url("/changes/startPageToken", &[])?)?;
        let start: Value = response.body_mut().read_json().map_err(offline)?;
        let mut known = Known {
            token: start["startPageToken"].as_str().unwrap_or_default().to_owned(),
            full_at: crate::vault::now(),
            files: BTreeMap::new(),
        };
        for kind in ["header", "objects", "operations", "snapshots"] {
            let query = format!(
                "appProperties has {{ key='vault' and value='{}' }} and mimeType != '{FOLDER}' \
                 and trashed = false and appProperties has {{ key='snugg' and value='{kind}' }}",
                self.vault_id
            );
            for file in self.api.find(&query)? {
                known.files.insert(file.id, (file.name, kind.to_owned()));
            }
        }
        Ok(known)
    }

    /// Applies everything that happened since the cursor was made.
    fn catch_up(&self, mut known: Known) -> Result<Known> {
        loop {
            let url = self.api.url(
                "/changes",
                &[
                    ("pageToken", known.token.as_str()),
                    ("pageSize", "1000"),
                    ("spaces", "drive"),
                    ("includeRemoved", "true"),
                    (
                        "fields",
                        "nextPageToken,newStartPageToken,\
                         changes(fileId,removed,file(name,trashed,appProperties))",
                    ),
                ],
            )?;
            let mut response = self.api.get(&url)?;
            let page: ChangeList =
                response.body_mut().with_config().limit(64 << 20).read_json().map_err(offline)?;
            for change in page.changes {
                let Some(id) = change.file_id else { continue };
                let file = change.file.filter(|f| !change.removed && !f.trashed);
                match file {
                    Some(f) if f.app_properties.get("vault") == Some(&self.vault_id) => {
                        let kind = f.app_properties.get("snugg").cloned().unwrap_or_default();
                        known.files.insert(id, (f.name, kind));
                    }
                    _ => drop(known.files.remove(&id)),
                }
            }
            match (page.next_page_token, page.new_start_page_token) {
                (Some(next), _) => known.token = next,
                (None, Some(start)) => {
                    known.token = start;
                    return Ok(known);
                }
                (None, None) => return Err(Error::Remote("the change list ended early".into())),
            }
        }
    }

    fn listing(&self, known: &Known) -> Listing {
        let mut listing = Listing::default();
        let mut files: HashMap<String, Vec<String>> = HashMap::new();
        for (file, (name, kind)) in &known.files {
            if kind == "header" {
                listing.header = true;
                files.entry(HEADER.into()).or_default().push(file.clone());
            } else if let Some(area) = Area::ALL.into_iter().find(|a| a.folder() == kind)
                && let Some(id) = name.strip_suffix(".enc").filter(|id| is_id(id))
            {
                listing.area(area).insert(id.to_owned());
                files.entry(name.clone()).or_default().push(file.clone());
            }
        }
        *self.lock(&self.files) = files;
        listing
    }
}

impl Remote for Drive {
    fn list(&self) -> Result<Listing> {
        Ok(self.listing(&self.everything()?))
    }

    fn list_from(&self, cursor: Option<&str>) -> Result<(Listing, Option<String>)> {
        let known = cursor
            .and_then(|c| serde_json::from_str::<Known>(c).ok())
            .filter(|k| !k.token.is_empty() && crate::vault::now() - k.full_at < RELIST_AFTER);
        let known = match known.map(|k| self.catch_up(k)) {
            Some(Ok(known)) => known,
            // The token has expired or belongs to another account. Start over.
            Some(Err(Error::NotFound | Error::Remote(_))) | None => self.everything()?,
            Some(Err(error)) => return Err(error),
        };
        let cursor = serde_json::to_string(&known)?;
        Ok((self.listing(&known), Some(cursor)))
    }

    fn read_header(&self) -> Result<Vec<u8>> {
        // Two devices could each have created one, so take the newest.
        let mut best: Option<(u64, Vec<u8>)> = None;
        for id in self.ids(HEADER) {
            let mut bytes = Vec::new();
            self.api.read(&id, &mut bytes)?;
            let revision = VaultHeader::parse(&bytes).map_or(0, |h| h.revision);
            if best.as_ref().is_none_or(|(known, _)| revision > *known) {
                best = Some((revision, bytes));
            }
        }
        best.map(|(_, bytes)| bytes).ok_or(Error::NotFound)
    }

    fn write_header(&self, bytes: &[u8]) -> Result<()> {
        let existing = self.ids(HEADER);
        if existing.is_empty() {
            let parent = self.vault_folder()?;
            let len = bytes.len() as u64;
            return self.create(HEADER, "header", &parent, &mut Cursor::new(bytes), len);
        }
        for id in existing {
            let url = self.api.address(
                &self.api.session.endpoints.upload,
                &format!("/files/{id}"),
                &[("uploadType", "media"), ("fields", "id,name")],
            )?;
            let kind = [("Content-Type", "application/octet-stream".to_owned())];
            self.api.send(Method::PATCH, &url, &kind, &mut || Ok(bytes.to_vec()))?;
        }
        Ok(())
    }

    fn download(&self, area: Area, id: &str, sink: &mut dyn Write) -> Result<()> {
        if !is_id(id) {
            return Err(Error::Tampered);
        }
        let name = file_name(id);
        let known = match self.ids(&name).into_iter().next() {
            Some(known) => Some(known),
            // Opening one file on demand shouldn't need a full listing.
            None => {
                let query = format!(
                    "appProperties has {{ key='vault' and value='{}' }} and \
                     appProperties has {{ key='snugg' and value='{}' }} and \
                     name = '{name}' and trashed = false",
                    self.vault_id,
                    area.folder()
                );
                self.api.find(&query)?.into_iter().next().map(|f| f.id)
            }
        };
        self.api.read(&known.ok_or(Error::NotFound)?, sink)
    }

    fn upload(&self, area: Area, id: &str, source: &mut dyn Source, len: u64) -> Result<()> {
        if !is_id(id) {
            return Err(Error::Tampered);
        }
        let vault = self.vault_folder()?;
        let parent = self.folder(area.folder(), area.folder(), Some(&vault))?;
        match self.create(&file_name(id), area.folder(), &parent, source, len) {
            // The remembered folder may have been deleted in Drive.
            Err(Error::NotFound) => {
                self.lock(&self.folders).clear();
                Err(Error::Remote("the Snugg folder was removed. It will be recreated.".into()))
            }
            other => other,
        }
    }

    fn delete(&self, _area: Area, id: &str) -> Result<()> {
        for file in self.ids(&file_name(id)) {
            match self.api.send(
                Method::DELETE,
                &self.api.url(&format!("/files/{file}"), &[])?,
                &[],
                &mut || Ok(Vec::new()),
            ) {
                Ok(_) | Err(Error::NotFound) => {}
                Err(error) => return Err(error),
            }
        }
        self.lock(&self.files).remove(&file_name(id));
        Ok(())
    }
}

#[cfg(test)]
#[path = "drive_tests.rs"]
mod tests;
