//! The operating system's credential store and, on macOS, Touch ID.

use std::collections::HashMap;
use std::sync::Mutex;

use snugg_core::crypto::SecretKey;
use snugg_core::oauth::TokenStore;
use snugg_core::{Error, Result};
use zeroize::Zeroizing;

const SERVICE: &str = "app.snugg.desktop";

fn entry(name: &str) -> Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, name).map_err(unavailable)
}

fn unavailable(error: keyring::Error) -> Error {
    Error::Invalid(format!("Your system's password store isn't available: {error}"))
}

fn load(name: &str) -> Result<Option<Zeroizing<Vec<u8>>>> {
    match entry(name)?.get_secret() {
        Ok(secret) => Ok(Some(Zeroizing::new(secret))),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(unavailable(error)),
    }
}

fn save(name: &str, secret: &[u8]) -> Result<()> {
    entry(name)?.set_secret(secret).map_err(unavailable)
}

fn clear(name: &str) -> Result<()> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(unavailable(error)),
    }
}

/// Whether a secret is stored, without reading it. On macOS reading can make
/// the system ask for a password, and looking doesn't.
#[cfg(target_os = "macos")]
fn exists(name: &str) -> bool {
    use security_framework::item::{ItemClass, ItemSearchOptions};
    ItemSearchOptions::new()
        .class(ItemClass::generic_password())
        .service(SERVICE)
        .account(name)
        .load_attributes(true)
        .search()
        .is_ok_and(|found| !found.is_empty())
}

#[cfg(not(target_os = "macos"))]
fn exists(name: &str) -> bool {
    matches!(load(name), Ok(Some(_)))
}

/// What the store said about Google's secrets, so the system asks at most once
/// each time Snugg runs. `None` means it was refused or unavailable. Keys that
/// unlock a vault never go in here.
static ASKED: Mutex<Option<HashMap<&'static str, Answer>>> = Mutex::new(None);
type Answer = Option<Option<Zeroizing<Vec<u8>>>>;

fn load_once(name: &'static str) -> Result<Option<Zeroizing<Vec<u8>>>> {
    // Held while the system asks, so two threads can't ask at the same time.
    let mut asked = ASKED.lock().unwrap_or_else(|p| p.into_inner());
    let asked = asked.get_or_insert_default();
    if let Some(answer) = asked.get(name) {
        return answer.clone().ok_or_else(|| {
            Error::Invalid(
                "Snugg wasn't allowed to use your Google sign-in. Press Sync now to try again."
                    .into(),
            )
        });
    }
    let answer = load(name);
    asked.insert(name, answer.as_ref().ok().cloned());
    answer
}

fn forget_answer(name: &'static str) {
    if let Some(asked) = ASKED.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
        asked.remove(name);
    }
}

/// Lets the system ask again after someone refused.
pub fn ask_again() {
    if let Some(asked) = ASKED.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
        asked.retain(|_, answer| answer.is_some());
    }
}

const TOKEN: &str = "google-refresh-token";
const CLIENT_SECRET: &str = "google-client-secret";

/// Google's refresh token.
pub struct GoogleToken;

impl TokenStore for GoogleToken {
    fn load(&self) -> Result<Option<Zeroizing<String>>> {
        let Some(bytes) = load_once(TOKEN)? else { return Ok(None) };
        let text = std::str::from_utf8(&bytes).map_err(|_| Error::NotConnected)?;
        Ok(Some(Zeroizing::new(text.to_owned())))
    }
    fn save(&self, token: &str) -> Result<()> {
        forget_answer(TOKEN);
        save(TOKEN, token.as_bytes())?;
        // We know the answer, so there's no need to ask for it back.
        let mut asked = ASKED.lock().unwrap_or_else(|p| p.into_inner());
        let known = Zeroizing::new(token.as_bytes().to_vec());
        asked.get_or_insert_default().insert(TOKEN, Some(Some(known)));
        Ok(())
    }
    fn clear(&self) -> Result<()> {
        forget_answer(TOKEN);
        clear(TOKEN)
    }
    fn exists(&self) -> bool {
        exists(TOKEN)
    }
}

pub fn google_secret() -> Option<String> {
    let bytes = load_once(CLIENT_SECRET).ok()??;
    String::from_utf8(bytes.to_vec()).ok().filter(|s| !s.is_empty())
}

pub fn set_google_secret(secret: &str) -> Result<()> {
    forget_answer(CLIENT_SECRET);
    match secret.trim() {
        "" => clear(CLIENT_SECRET),
        secret => save(CLIENT_SECRET, secret.as_bytes()),
    }
}

fn unlock_entry(vault_id: &str) -> String {
    format!("unlock-{vault_id}")
}

pub fn can_unlock(vault_id: &str) -> bool {
    biometrics_available() && exists(&unlock_entry(vault_id))
}

pub fn remember_key(vault_id: &str, key: &SecretKey) -> Result<()> {
    confirm_presence("turn on Touch ID for this vault")?;
    save(&unlock_entry(vault_id), key.expose())
}

pub fn forget_key(vault_id: &str) -> Result<()> {
    clear(&unlock_entry(vault_id))
}

/// Touch ID decides whether Snugg asks the keychain for the key. The keychain
/// protects the key at rest. See SECURITY.md for what this does not cover.
pub fn recall_key(vault_id: &str) -> Result<SecretKey> {
    confirm_presence("unlock your vault")?;
    let bytes = load(&unlock_entry(vault_id))?.ok_or(Error::NotFound)?;
    SecretKey::from_slice(&bytes)
}

#[cfg(target_os = "macos")]
mod biometrics {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAPolicy};
    use snugg_core::{Error, Result};

    const POLICY: LAPolicy = LAPolicy::DeviceOwnerAuthenticationWithBiometrics;

    pub fn available() -> bool {
        // SAFETY: a fresh context, used on this thread only.
        unsafe { LAContext::new().canEvaluatePolicy_error(POLICY).is_ok() }
    }

    pub fn confirm(reason: &str) -> Result<()> {
        let (send, receive) = std::sync::mpsc::channel();
        let reply = RcBlock::new(move |ok: Bool, _error: *mut NSError| {
            let _ = send.send(ok.as_bool());
        });
        // SAFETY: the reply block owns everything it captures, and the context
        // outlives the evaluation because we wait for the reply below.
        let context = unsafe { LAContext::new() };
        unsafe {
            context.evaluatePolicy_localizedReason_reply(
                POLICY,
                &NSString::from_str(reason),
                &reply,
            );
        }
        match receive.recv() {
            Ok(true) => Ok(()),
            _ => Err(Error::Cancelled),
        }
    }
}

/// Whether the desktop is showing its lock screen. Only macOS answers today;
/// elsewhere the idle timer and sleep still lock the vault.
#[cfg(target_os = "macos")]
pub fn screen_locked() -> bool {
    use objc2::rc::Retained;
    use objc2_foundation::{NSDictionary, NSNumber, NSString};

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGSessionCopyCurrentDictionary() -> *mut NSDictionary<NSString, NSNumber>;
    }
    objc2::rc::autoreleasepool(|_| {
        // SAFETY: "Copy" hands us ownership, and CFDictionary is an NSDictionary.
        let session = unsafe { Retained::from_raw(CGSessionCopyCurrentDictionary()) };
        let key = NSString::from_str("CGSSessionScreenIsLocked");
        // The key is only there while the screen is locked.
        session.is_some_and(|s| s.objectForKey(&key).is_some())
    })
}

#[cfg(not(target_os = "macos"))]
pub fn screen_locked() -> bool {
    false
}

#[cfg(target_os = "macos")]
pub fn biometrics_available() -> bool {
    biometrics::available()
}

#[cfg(target_os = "macos")]
fn confirm_presence(reason: &str) -> Result<()> {
    biometrics::confirm(reason)
}

#[cfg(not(target_os = "macos"))]
pub fn biometrics_available() -> bool {
    false
}

#[cfg(not(target_os = "macos"))]
fn confirm_presence(_reason: &str) -> Result<()> {
    Err(Error::Invalid("Device unlock isn't available on this system yet.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Uses the real store, so it only runs when asked for by name.
    #[test]
    #[ignore = "writes a throwaway entry to the system's password store"]
    fn looking_finds_what_was_saved() {
        let name = "test-throwaway";
        clear(name).unwrap();
        assert!(!exists(name));
        save(name, b"nothing secret").unwrap();
        let found = exists(name);
        clear(name).unwrap();
        assert!(found && !exists(name));
    }
}
