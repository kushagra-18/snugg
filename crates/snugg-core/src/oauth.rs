//! Google sign-in for installed apps: authorization code, PKCE (S256), the
//! system browser and a loopback listener that lives for one sign-in.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use ureq::Agent;
use url::Url;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::crypto::random;
use crate::error::{Error, Result};

pub const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const SIGN_IN_LIMIT: Duration = Duration::from_secs(5 * 60);

/// A desktop client is public. The secret, if Google issued one, identifies
/// the app but protects nothing, and Snugg never relies on it being private.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Client {
    pub id: String,
    #[serde(default)]
    pub secret: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Endpoints {
    pub authorize: String,
    pub token: String,
    pub revoke: String,
    pub api: String,
    pub upload: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            authorize: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token: "https://oauth2.googleapis.com/token".into(),
            revoke: "https://oauth2.googleapis.com/revoke".into(),
            api: "https://www.googleapis.com/drive/v3".into(),
            upload: "https://www.googleapis.com/upload/drive/v3".into(),
        }
    }
}

/// Where the refresh token is kept: the OS credential store in the app.
pub trait TokenStore: Send + Sync {
    fn load(&self) -> Result<Option<Zeroizing<String>>>;
    fn save(&self, refresh_token: &str) -> Result<()>;
    fn clear(&self) -> Result<()>;
    /// Whether there is a token, without reading it if the store can tell.
    fn exists(&self) -> bool {
        matches!(self.load(), Ok(Some(_)))
    }
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    expires_in: u64,
    #[serde(default)]
    scope: String,
}

struct Access {
    token: Zeroizing<String>,
    expires: Instant,
}

pub struct Session {
    pub(crate) agent: Agent,
    pub(crate) endpoints: Endpoints,
    client: Client,
    store: Arc<dyn TokenStore>,
    access: Mutex<Option<Access>>,
}

pub(crate) fn offline(error: ureq::Error) -> Error {
    match error {
        ureq::Error::Io(_)
        | ureq::Error::Timeout(_)
        | ureq::Error::HostNotFound
        | ureq::Error::ConnectionFailed => Error::Offline,
        other => Error::Remote(other.to_string()),
    }
}

impl Session {
    pub fn new(client: Client, endpoints: Endpoints, store: Arc<dyn TokenStore>) -> Self {
        let agent = Agent::config_builder()
            .http_status_as_error(false)
            // Google's APIs answer directly, and an upload's "308 Resume
            // Incomplete" isn't a redirect at all.
            .max_redirects(0)
            .max_redirects_will_error(false)
            .https_only(endpoints.token.starts_with("https://"))
            .timeout_connect(Some(Duration::from_secs(15)))
            .timeout_per_read(Some(Duration::from_secs(60)))
            .timeout_per_write(Some(Duration::from_secs(60)))
            .user_agent("Snugg")
            .build()
            .new_agent();
        Self { agent, endpoints, client, store, access: Mutex::new(None) }
    }

    pub fn is_connected(&self) -> bool {
        self.store.exists()
    }

    /// Runs one sign-in. `open` receives the address for the system browser.
    pub fn connect(&self, open: &dyn Fn(&str) -> Result<()>, cancel: &AtomicBool) -> Result<()> {
        if self.client.id.is_empty() {
            return Err(Error::invalid("Add a Google client ID in Settings first."));
        }
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        listener.set_nonblocking(true)?;
        let redirect = format!("http://127.0.0.1:{}", listener.local_addr()?.port());
        let state = BASE64_URL_SAFE_NO_PAD.encode(random::<32>());
        let verifier = Zeroizing::new(BASE64_URL_SAFE_NO_PAD.encode(random::<48>()));
        let challenge = BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let address = Url::parse_with_params(
            &self.endpoints.authorize,
            [
                ("client_id", self.client.id.as_str()),
                ("redirect_uri", &redirect),
                ("response_type", "code"),
                ("scope", SCOPE),
                ("state", &state),
                ("code_challenge", &challenge),
                ("code_challenge_method", "S256"),
                ("access_type", "offline"),
                ("prompt", "consent"),
            ],
        )
        .map_err(|_| Error::invalid("The sign-in address isn't valid."))?;
        open(address.as_str())?;

        let code = wait_for_code(listener, &state, cancel)?;
        let mut form = vec![
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("code_verifier", verifier.as_str()),
            ("redirect_uri", redirect.as_str()),
        ];
        let mut response = self.request_token(&mut form)?;
        // Google lets people untick permissions on the consent screen.
        if !response.scope.split(' ').any(|scope| scope == SCOPE) {
            return Err(Error::invalid(
                "Snugg needs permission to store its own files in Drive. Try again and leave the box ticked.",
            ));
        }
        let refresh = Zeroizing::new(
            response
                .refresh_token
                .take()
                .ok_or_else(|| Error::Remote("no refresh token was issued".into()))?,
        );
        self.store.save(&refresh)?;
        self.remember(&mut response);
        Ok(())
    }

    /// Forgets the account here, and asks Google to forget it too.
    pub fn disconnect(&self) -> Result<()> {
        let token = self.store.load().ok().flatten();
        self.store.clear()?;
        *self.access.lock().unwrap_or_else(|p| p.into_inner()) = None;
        if let Some(token) = token {
            // Offline is fine: the token is already gone from this device.
            let _ = self.agent.post(&self.endpoints.revoke).send_form([("token", token.as_str())]);
        }
        Ok(())
    }

    fn remember(&self, response: &mut TokenResponse) {
        let lifetime = Duration::from_secs(response.expires_in.saturating_sub(60));
        *self.access.lock().unwrap_or_else(|p| p.into_inner()) = Some(Access {
            token: Zeroizing::new(std::mem::take(&mut response.access_token)),
            expires: Instant::now() + lifetime,
        });
    }

    pub(crate) fn access_token(&self, refresh: bool) -> Result<Zeroizing<String>> {
        if !refresh {
            let access = self.access.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(access) = access.as_ref().filter(|a| a.expires > Instant::now()) {
                return Ok(access.token.clone());
            }
        }
        let token = self.store.load()?.ok_or(Error::NotConnected)?;
        let mut form = vec![("grant_type", "refresh_token"), ("refresh_token", token.as_str())];
        let mut response = self.request_token(&mut form)?;
        if let Some(rotated) = response.refresh_token.take().map(Zeroizing::new) {
            self.store.save(&rotated)?;
        }
        let access = Zeroizing::new(response.access_token.clone());
        self.remember(&mut response);
        Ok(access)
    }

    fn request_token<'a>(&'a self, form: &mut Vec<(&'a str, &'a str)>) -> Result<TokenResponse> {
        form.push(("client_id", &self.client.id));
        if let Some(secret) = &self.client.secret {
            form.push(("client_secret", secret));
        }
        let mut response = self
            .agent
            .post(&self.endpoints.token)
            .send_form(form.iter().copied())
            .map_err(offline)?;
        if response.status().is_success() {
            return response.body_mut().read_json().map_err(offline);
        }
        #[derive(Deserialize, Default)]
        #[serde(default)]
        struct Failure {
            error: String,
            error_description: String,
        }
        let failure: Failure = response.body_mut().read_json().unwrap_or_default();
        Err(match failure.error.as_str() {
            "invalid_grant" => Error::AuthExpired,
            "invalid_client" => Error::invalid(
                "Google doesn't recognise this client ID and secret. Check them in Settings.",
            ),
            _ if response.status().is_server_error() => Error::Offline,
            _ => Error::Remote(format!("{} {}", failure.error, failure.error_description)),
        })
    }
}

/// Serves the loopback address until Google redirects back, then closes it.
fn wait_for_code(
    listener: TcpListener,
    state: &str,
    cancel: &AtomicBool,
) -> Result<Zeroizing<String>> {
    let deadline = Instant::now() + SIGN_IN_LIMIT;
    while Instant::now() < deadline {
        if cancel.load(Ordering::SeqCst) {
            return Err(Error::Cancelled);
        }
        match listener.accept() {
            Ok((stream, peer)) if peer.ip().is_loopback() => {
                if let Some(outcome) = answer(stream, state) {
                    return outcome;
                }
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(error) => return Err(error.into()),
        }
    }
    Err(Error::invalid("Sign-in timed out. Try again when you're ready."))
}

/// `None` means the request wasn't Google's redirect, so keep waiting.
fn answer(stream: TcpStream, state: &str) -> Option<Result<Zeroizing<String>>> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let mut line = Zeroizing::new(String::new());
    BufReader::new((&stream).take(8192)).read_line(&mut line).ok()?;
    let target = line.strip_prefix("GET ")?.split(' ').next()?;
    let url = Url::parse("http://127.0.0.1").ok()?.join(target).ok()?;
    let find = |key: &str| url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned());

    // Anything without our unguessable state came from somewhere else.
    if url.path() != "/" || find("state").as_deref() != Some(state) {
        respond(&stream, "404 Not Found", "Nothing here.");
        return None;
    }
    if let Some(code) = find("code") {
        respond(&stream, "200 OK", "All set. You can close this tab and go back to Snugg.");
        return Some(Ok(Zeroizing::new(code)));
    }
    respond(&stream, "200 OK", "Nothing was connected. You can close this tab.");
    Some(Err(Error::Cancelled))
}

fn respond(mut stream: &TcpStream, status: &str, message: &str) {
    let page = format!(
        "<!doctype html><meta charset=utf-8><meta name=color-scheme content='light dark'>\
         <title>Snugg</title><style>body{{font:16px system-ui;display:grid;place-items:center;\
         height:90vh;margin:0;background:#faf9f6;color:#403830}}@media(prefers-color-scheme:dark)\
         {{body{{background:#211f1c;color:#f0ebe4}}}}</style><p>{message}</p>"
    );
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
}
