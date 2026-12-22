//! Drive and sign-in, against a small stand-in for Google's servers.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::AtomicBool;

use zeroize::Zeroizing;

use super::*;
use crate::oauth::{Client, Endpoints, TokenStore};
use crate::vault::{Query, Vault, tests as fixtures};
use crate::{crypto, sync};

#[derive(Clone)]
struct Stored {
    metadata: Value,
    content: Vec<u8>,
}

#[derive(Default)]
struct Google {
    files: HashMap<String, Stored>,
    uploads: HashMap<String, Stored>,
    /// Status codes to answer with before behaving.
    faults: Vec<u16>,
    /// Store only this much of the next upload part, like a dropped line.
    cut_next_part: Option<usize>,
    challenge: String,
    valid_token: u32,
    revoked: bool,
    next: u32,
    log: Vec<String>,
    /// Ids of files that were created, changed or removed, in order.
    changes: Vec<String>,
    /// Change tokens below this have expired.
    oldest_token: usize,
}

struct Reply(u16, Vec<(String, String)>, Vec<u8>);

fn ok(value: Value) -> Reply {
    Reply(200, vec![], value.to_string().into_bytes())
}

fn matches_query(q: &str, stored: &Stored) -> bool {
    let mut rest = q;
    while let Some(at) = rest.find("key='") {
        let key = rest[at + 5..].split('\'').next().unwrap();
        rest = &rest[at + 5..];
        let value = rest[rest.find("value='").unwrap() + 7..].split('\'').next().unwrap();
        if stored.metadata["appProperties"][key] != value {
            return false;
        }
    }
    let folder = stored.metadata["mimeType"] == FOLDER;
    let name = q.split("name = '").nth(1).map(|n| n.split('\'').next().unwrap());
    !(q.contains("mimeType != ") && folder)
        && !(q.contains("mimeType = ") && !folder)
        && name.is_none_or(|name| stored.metadata["name"] == name)
}

impl Google {
    fn add(&mut self, stored: Stored) -> Reply {
        self.next += 1;
        let id = format!("file{}", self.next);
        let name = stored.metadata["name"].clone();
        self.files.insert(id.clone(), stored);
        self.changes.push(id.clone());
        ok(json!({ "id": id, "name": name }))
    }

    fn handle(
        &mut self,
        method: &str,
        url: &url::Url,
        headers: &HashMap<String, String>,
        body: Vec<u8>,
        base: &str,
    ) -> Reply {
        let query: HashMap<String, String> = url.query_pairs().into_owned().collect();
        let form = || -> HashMap<String, String> {
            url::form_urlencoded::parse(&body).into_owned().collect()
        };
        let path = url.path().to_owned();
        self.log.push(format!("{method} {path}"));
        match path.as_str() {
            "/token" => {
                let form = form();
                if self.revoked {
                    return Reply(400, vec![], br#"{"error":"invalid_grant"}"#.to_vec());
                }
                if form["grant_type"] == "authorization_code" {
                    let digest = <sha2::Sha256 as sha2::Digest>::digest(&form["code_verifier"]);
                    use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
                    assert_eq!(BASE64_URL_SAFE_NO_PAD.encode(digest), self.challenge);
                    assert_eq!(form["code"], "good-code");
                }
                self.valid_token += 1;
                return ok(json!({
                    "access_token": format!("access{}", self.valid_token),
                    "refresh_token": "refresh",
                    "expires_in": 3600,
                    "scope": format!("openid {}", crate::oauth::SCOPE),
                }));
            }
            "/revoke" => {
                assert_eq!(form()["token"], "refresh");
                self.revoked = true;
                return ok(json!({}));
            }
            _ => {}
        }
        if headers.get("authorization") != Some(&format!("Bearer access{}", self.valid_token)) {
            return Reply(401, vec![], b"{}".to_vec());
        }
        if let Some(status) = self.faults.pop() {
            let reason = if status == 403 { "storageQuotaExceeded" } else { "backendError" };
            let error = json!({ "error": { "message": "no", "errors": [{ "reason": reason }] } });
            return Reply(status, vec![], error.to_string().into_bytes());
        }
        let id = path.rsplit('/').next().unwrap().to_owned();
        match (method, path.as_str()) {
            ("GET", "/drive/about") => ok(json!({
                "user": { "emailAddress": "robin@example.com" },
                "storageQuota": { "limit": "1000", "usage": "10" },
            })),
            ("GET", "/drive/files") => {
                // Pages of two, so paging is always exercised.
                let mut ids: Vec<&String> = self
                    .files
                    .iter()
                    .filter(|f| matches_query(&query["q"], f.1))
                    .map(|f| f.0)
                    .collect();
                ids.sort_by_key(|id| id[4..].parse::<u32>().unwrap());
                let from: usize = query.get("pageToken").map_or(0, |t| t.parse().unwrap());
                let files: Vec<Value> = ids
                    .iter()
                    .skip(from)
                    .take(2)
                    .map(|id| json!({ "id": id, "name": self.files[*id].metadata["name"] }))
                    .collect();
                let mut page = json!({ "files": files });
                if from + 2 < ids.len() {
                    page["nextPageToken"] = (from + 2).to_string().into();
                }
                ok(page)
            }
            ("GET", "/drive/changes/startPageToken") => {
                ok(json!({ "startPageToken": self.changes.len().to_string() }))
            }
            ("GET", "/drive/changes") => {
                let from: usize = query["pageToken"].parse().unwrap();
                if from < self.oldest_token {
                    let gone = r#"{"error":{"message":"Invalid page token"}}"#;
                    return Reply(410, vec![], gone.into());
                }
                let to = self.changes.len().min(from + 2);
                let changes: Vec<Value> = self.changes[from..to]
                    .iter()
                    .map(|id| match self.files.get(id) {
                        Some(file) => json!({ "fileId": id, "removed": false, "file": {
                            "name": file.metadata["name"], "trashed": false,
                            "appProperties": file.metadata["appProperties"],
                        }}),
                        None => json!({ "fileId": id, "removed": true }),
                    })
                    .collect();
                let more = to < self.changes.len();
                let next = if more { "nextPageToken" } else { "newStartPageToken" };
                ok(json!({ "changes": changes, next: to.to_string() }))
            }
            ("POST", "/drive/files") => self
                .add(Stored { metadata: serde_json::from_slice(&body).unwrap(), content: vec![] }),
            ("GET", _) => match self.files.get(&id) {
                Some(file) => Reply(200, vec![], file.content.clone()),
                None => Reply(404, vec![], b"{}".to_vec()),
            },
            ("DELETE", _) => match self.files.remove(&id) {
                Some(_) => {
                    self.changes.push(id);
                    Reply(204, vec![], vec![])
                }
                None => Reply(404, vec![], b"{}".to_vec()),
            },
            ("PATCH", _) => {
                self.files.get_mut(&id).unwrap().content = body;
                ok(json!({ "id": id, "name": "" }))
            }
            ("POST", "/upload/files") if query["uploadType"] == "multipart" => {
                let boundary = headers["content-type"].split("boundary=").nth(1).unwrap();
                let blank = b"\r\n\r\n";
                let find = |from: usize| {
                    from + body[from..].windows(4).position(|w| w == blank).unwrap() + 4
                };
                let json_at = find(0);
                let mut metadata =
                    serde_json::Deserializer::from_slice(&body[json_at..]).into_iter();
                let metadata: Value = metadata.next().unwrap().unwrap();
                let end = body.len() - format!("\r\n--{boundary}--").len();
                let content = body[find(json_at)..end].to_vec();
                self.add(Stored { metadata, content })
            }
            ("POST", "/upload/files") => {
                self.next += 1;
                let id = format!("up{}", self.next);
                let metadata = serde_json::from_slice(&body).unwrap();
                self.uploads.insert(id.clone(), Stored { metadata, content: vec![] });
                Reply(200, vec![("Location".into(), format!("{base}/session/{id}"))], vec![])
            }
            ("PUT", _) => {
                let range = headers["content-range"].trim_start_matches("bytes ").to_owned();
                let (span, total) = range.split_once('/').unwrap();
                let upload = self.uploads.get_mut(&id).unwrap();
                if let Some((from, to)) = span.split_once('-') {
                    let (from, to): (usize, usize) = (from.parse().unwrap(), to.parse().unwrap());
                    assert_eq!(from, upload.content.len(), "parts continue where the last ended");
                    assert_eq!(body.len(), to - from + 1);
                    let keep = self.cut_next_part.take().unwrap_or(body.len());
                    upload.content.extend(&body[..keep]);
                }
                if upload.content.len() == total.parse::<usize>().unwrap() {
                    let done = self.uploads.remove(&id).unwrap();
                    return self.add(done);
                }
                let end = upload.content.len();
                let range = vec![("Range".into(), format!("bytes=0-{}", end.wrapping_sub(1)))];
                Reply(308, if end == 0 { vec![] } else { range }, vec![])
            }
            other => panic!("unexpected request: {other:?}"),
        }
    }
}

fn serve(stream: TcpStream, google: &Mutex<Google>, base: &str) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut stream = stream;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            return;
        }
        let mut parts = line.split(' ');
        let method = parts.next().unwrap().to_owned();
        let url = url::Url::parse(base).unwrap().join(parts.next().unwrap()).unwrap();
        let mut headers = HashMap::new();
        loop {
            let mut header = String::new();
            reader.read_line(&mut header).unwrap();
            let Some((name, value)) = header.trim_end().split_once(": ") else { break };
            headers.insert(name.to_lowercase(), value.to_owned());
        }
        let len = headers.get("content-length").map_or(0, |l| l.parse().unwrap());
        let mut body = vec![0; len];
        reader.read_exact(&mut body).unwrap();
        let Reply(status, extra, body) =
            google.lock().unwrap().handle(&method, &url, &headers, body, base);
        let mut head = format!("HTTP/1.1 {status} X\r\n");
        if status != 204 {
            head += &format!("Content-Length: {}\r\n", body.len());
        }
        for (name, value) in extra {
            head += &format!("{name}: {value}\r\n");
        }
        let _ = stream.write_all(format!("{head}\r\n").as_bytes());
        let _ = stream.write_all(&body);
    }
}

#[derive(Default)]
struct Memory(Mutex<Option<String>>);
impl TokenStore for Memory {
    fn load(&self) -> Result<Option<Zeroizing<String>>> {
        Ok(self.0.lock().unwrap().clone().map(Zeroizing::new))
    }
    fn save(&self, token: &str) -> Result<()> {
        *self.0.lock().unwrap() = Some(token.into());
        Ok(())
    }
    fn clear(&self) -> Result<()> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

fn start() -> (Arc<Mutex<Google>>, Endpoints) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let google = Arc::new(Mutex::new(Google::default()));
    let endpoints = Endpoints {
        authorize: format!("{base}/authorize"),
        token: format!("{base}/token"),
        revoke: format!("{base}/revoke"),
        api: format!("{base}/drive"),
        upload: format!("{base}/upload"),
    };
    let shared = google.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (google, base) = (shared.clone(), base.clone());
            std::thread::spawn(move || serve(stream, &google, &base));
        }
    });
    (google, endpoints)
}

fn session(endpoints: &Endpoints, connected: bool) -> Arc<Session> {
    let store = Memory(Mutex::new(connected.then(|| "refresh".into())));
    let client = Client { id: "client".into(), secret: None };
    Arc::new(Session::new(client, endpoints.clone(), Arc::new(store)))
}

fn drive(session: &Arc<Session>, vault_id: &str) -> Drive {
    let mut drive = Drive::new(session.clone(), vault_id).unwrap();
    drive.api.pause = Duration::from_millis(1);
    drive
}

fn visit(address: &str) -> String {
    let url = url::Url::parse(address).unwrap();
    let mut stream = TcpStream::connect((url.host_str().unwrap(), url.port().unwrap())).unwrap();
    let target = &url[url::Position::BeforePath..];
    write!(stream, "GET {target} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
    let mut reply = String::new();
    let _ = stream.read_to_string(&mut reply);
    reply
}

#[test]
fn signing_in_uses_pkce_and_ignores_strangers() {
    let (google, endpoints) = start();
    let session = session(&endpoints, false);
    assert!(!session.is_connected());
    let seen = Arc::new(Mutex::new(String::new()));
    let seen_by_browser = seen.clone();
    let server = google.clone();
    let browser = move |address: &str| {
        let url = url::Url::parse(address).unwrap();
        let q: HashMap<String, String> = url.query_pairs().into_owned().collect();
        assert_eq!(q["scope"], "https://www.googleapis.com/auth/drive.file");
        assert_eq!(q["code_challenge_method"], "S256");
        assert!(q["redirect_uri"].starts_with("http://127.0.0.1:"));
        assert!(q["state"].len() >= 43);
        server.lock().unwrap().challenge = q["code_challenge"].clone();
        *seen_by_browser.lock().unwrap() = q["redirect_uri"].clone();
        std::thread::spawn(move || {
            let redirect = &q["redirect_uri"];
            assert!(visit(&format!("{redirect}/favicon.ico")).contains("404"));
            assert!(visit(&format!("{redirect}/?state=guess&code=evil")).contains("404"));
            let good = format!("{redirect}/?state={}&code=good-code", q["state"]);
            assert!(visit(&good).contains("close this tab"));
        });
        Ok(())
    };
    session.connect(&browser, &AtomicBool::new(false)).unwrap();
    assert!(session.is_connected());
    let redirect = url::Url::parse(&seen.lock().unwrap()).unwrap();
    assert!(
        TcpStream::connect(("127.0.0.1", redirect.port().unwrap())).is_err(),
        "the listener closes as soon as sign-in ends"
    );
    let account = account(&session).unwrap();
    assert_eq!((account.email.as_str(), account.limit), ("robin@example.com", Some(1000)));

    session.disconnect().unwrap();
    assert!(!session.is_connected() && google.lock().unwrap().revoked);
    assert!(matches!(session.access_token(false), Err(Error::NotConnected)));
}

#[test]
fn signing_in_can_be_declined_or_cancelled() {
    let (_google, endpoints) = start();
    let session = session(&endpoints, false);
    let decline = |address: &str| {
        let url = url::Url::parse(address).unwrap();
        let q: HashMap<String, String> = url.query_pairs().into_owned().collect();
        std::thread::spawn(move || {
            visit(&format!("{}/?state={}&error=access_denied", q["redirect_uri"], q["state"]))
        });
        Ok(())
    };
    let declined = session.connect(&decline, &AtomicBool::new(false));
    assert!(matches!(declined, Err(Error::Cancelled)));
    let cancelled = session.connect(&|_| Ok(()), &AtomicBool::new(true));
    assert!(matches!(cancelled, Err(Error::Cancelled)));
    assert!(!session.is_connected());
}

#[test]
fn a_vault_travels_through_drive() {
    let (google, endpoints) = start();
    let (dir, vault, _) = fixtures::vault();
    let small = dir.path().join("small.bin");
    let large = dir.path().join("large.bin");
    let big: Vec<u8> = (0..18 * 1024 * 1024u32).map(|i| (i % 249) as u8).collect();
    std::fs::write(&small, b"small").unwrap();
    std::fs::write(&large, &big).unwrap();
    let id = vault.import(&[small, large], None, &|_, _| {}).unwrap().added.remove(1);
    sync::enable(&vault).unwrap();

    let first = session(&endpoints, true);
    let remote = drive(&first, vault.id());
    {
        // An expired token, two outages and a cut upload, all in one sync.
        let mut google = google.lock().unwrap();
        google.faults = vec![503, 500];
        google.cut_next_part = Some(256 * 1024);
    }
    sync::sync(&vault, &remote, true, &|_| {}).unwrap();
    google.lock().unwrap().valid_token += 1;
    vault.create_note("After", "", None).unwrap();
    sync::sync(&vault, &remote, true, &|_| {}).unwrap();

    {
        let google = google.lock().unwrap();
        for file in google.files.values() {
            let text = file.metadata.to_string();
            assert!(!text.contains("small.bin") && !text.contains("Home"), "{text}");
        }
        let folders = google.files.values().filter(|f| f.metadata["mimeType"] == FOLDER).count();
        assert_eq!(folders, 6, "Snugg, vaults, the vault and its three areas, once each");
    }

    // A second installation finds it with nothing but the account and password.
    let second = session(&endpoints, true);
    let header = Drive::discover(&second).unwrap().remove(0);
    let keys = header.unlock_with_password(fixtures::PASSWORD).unwrap();
    let other = tempfile::tempdir().unwrap();
    let copy = Vault::install(other.path(), header, keys).unwrap();
    sync::adopt(&copy).unwrap();
    let remote = drive(&second, copy.id());
    sync::sync(&copy, &remote, true, &|_| {}).unwrap();
    assert_eq!(copy.list(&Query::default()).unwrap().len(), 3);
    let exported = copy.export(&id, other.path()).unwrap();
    assert!(std::fs::read(exported).unwrap() == big);

    copy.trash(std::slice::from_ref(&id)).unwrap();
    copy.empty_trash().unwrap();
    sync::sync(&copy, &remote, true, &|_| {}).unwrap();
    let sizes: Vec<usize> =
        google.lock().unwrap().files.values().map(|f| f.content.len()).collect();
    assert!(sizes.iter().all(|size| *size < 1 << 20), "the large object is gone: {sizes:?}");
}

#[test]
fn quiet_syncs_ask_only_what_changed() {
    let (google, endpoints) = start();
    let (_dir, vault, _) = fixtures::vault();
    sync::enable(&vault).unwrap();
    let session = session(&endpoints, true);
    // A new Drive each time, as the app does: only the cursor carries over.
    let sync = |vault: &Vault| {
        sync::sync(vault, &drive(&session, vault.id()), true, &|_| {}).unwrap();
        std::mem::take(&mut google.lock().unwrap().log)
    };
    let count = |log: &[String], what: &str| log.iter().filter(|l| *l == what).count();
    assert!(count(&sync(&vault), "GET /drive/files") > 0);
    sync(&vault);
    let quiet = sync(&vault);
    assert_eq!(count(&quiet, "GET /drive/files"), 0, "{quiet:?}");
    assert_eq!(count(&quiet, "GET /drive/changes"), 1, "{quiet:?}");

    // Someone deletes the operation in Drive's own interface, then the token
    // expires. Neither is a problem.
    vault.create_note("One", "", None).unwrap();
    sync(&vault);
    sync(&vault);
    {
        let mut google = google.lock().unwrap();
        google.oldest_token = google.changes.len() + 1;
        google.changes.extend(["x".into(), "y".into()]);
    }
    let expired = sync(&vault);
    assert!(count(&expired, "GET /drive/files") > 0);
    assert_eq!(count(&sync(&vault), "GET /drive/files"), 0, "and the new token works");
}

/// Runs only when asked, against a real account that you own:
/// SNUGG_TEST_CLIENT_ID, SNUGG_TEST_CLIENT_SECRET, SNUGG_TEST_REFRESH_TOKEN.
#[test]
#[ignore = "needs a real Google account"]
fn a_real_google_drive_round_trip() {
    let value = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
    let store = Memory(Mutex::new(Some(value("SNUGG_TEST_REFRESH_TOKEN"))));
    let client = Client {
        id: value("SNUGG_TEST_CLIENT_ID"),
        secret: std::env::var("SNUGG_TEST_CLIENT_SECRET").ok(),
    };
    let session = Arc::new(Session::new(client, Endpoints::default(), Arc::new(store)));
    let (_dir, vault, _) = fixtures::vault();
    vault.create_note("Real", "round trip", None).unwrap();
    sync::enable(&vault).unwrap();
    let remote = Drive::new(session.clone(), vault.id()).unwrap();
    let clean_up = || -> Result<()> {
        let listing = remote.list()?;
        for (area, ids) in [
            (Area::Objects, &listing.objects),
            (Area::Operations, &listing.operations),
            (Area::Snapshots, &listing.snapshots),
        ] {
            ids.iter().try_for_each(|id| remote.delete(area, id))?;
        }
        let folder = remote.vault_folder()?;
        let url = remote.api.url(&format!("/files/{folder}"), &[])?;
        remote.api.send(Method::DELETE, &url, &[], &mut || Ok(Vec::new())).map(drop)
    };
    let result = (|| {
        sync::sync(&vault, &remote, true, &|_| {})?;
        let header = Drive::discover(&session)?
            .into_iter()
            .find(|h| h.vault_id == vault.id())
            .ok_or(Error::NotFound)?;
        let keys = header.unlock_with_master(vault.keys().master().clone())?;
        let other = tempfile::tempdir()?;
        let copy = Vault::install(other.path(), header, keys)?;
        sync::adopt(&copy)?;
        sync::sync(&copy, &Drive::new(session.clone(), copy.id())?, true, &|_| {})?;
        Ok::<_, Error>(copy.list(&Query::default())?.len())
    })();
    clean_up().unwrap();
    assert_eq!(result.unwrap(), 1);
}

#[test]
fn drive_problems_become_clear_errors() {
    let (google, endpoints) = start();
    let session = session(&endpoints, true);
    let remote = drive(&session, &crypto::new_id());
    let put =
        |remote: &Drive| remote.upload(Area::Objects, &crypto::new_id(), &mut Cursor::new(b"x"), 1);
    put(&remote).unwrap();
    google.lock().unwrap().faults = vec![403];
    assert!(matches!(put(&remote), Err(Error::QuotaExceeded)));
    google.lock().unwrap().faults = vec![500; 9];
    assert!(matches!(put(&remote), Err(Error::Remote(_))));
    google.lock().unwrap().faults.clear();
    let missing = remote.download(Area::Objects, &crypto::new_id(), &mut Vec::new());
    assert!(matches!(missing, Err(Error::NotFound)));
    assert!(remote.download(Area::Objects, "../x' or name != '", &mut Vec::new()).is_err());

    google.lock().unwrap().revoked = true;
    google.lock().unwrap().valid_token += 1;
    assert!(matches!(put(&remote), Err(Error::AuthExpired)));

    let gone = Endpoints { token: "http://127.0.0.1:9/token".into(), ..endpoints };
    let offline = self::session(&gone, true);
    assert!(matches!(put(&drive(&offline, &crypto::new_id())), Err(Error::Offline)));
}

/// Reading the store can put a password prompt on screen, so checking whether
/// an account is connected must not do it.
#[test]
fn checking_the_connection_does_not_read_the_token() {
    struct OnlyLook;
    impl TokenStore for OnlyLook {
        fn load(&self) -> Result<Option<Zeroizing<String>>> {
            panic!("read the token")
        }
        fn save(&self, _: &str) -> Result<()> {
            Ok(())
        }
        fn clear(&self) -> Result<()> {
            Ok(())
        }
        fn exists(&self) -> bool {
            true
        }
    }
    let session = Session::new(Client::default(), Endpoints::default(), Arc::new(OnlyLook));
    assert!(session.is_connected());
}
