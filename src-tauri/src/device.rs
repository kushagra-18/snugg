//! The operating system's credential store and, on macOS, Touch ID.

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

/// Google's refresh token.
pub struct GoogleToken;

impl TokenStore for GoogleToken {
    fn load(&self) -> Result<Option<Zeroizing<String>>> {
        let Some(bytes) = load("google-refresh-token")? else { return Ok(None) };
        let text = std::str::from_utf8(&bytes).map_err(|_| Error::NotConnected)?;
        Ok(Some(Zeroizing::new(text.to_owned())))
    }
    fn save(&self, token: &str) -> Result<()> {
        save("google-refresh-token", token.as_bytes())
    }
    fn clear(&self) -> Result<()> {
        clear("google-refresh-token")
    }
}

pub fn google_secret() -> Option<String> {
    let bytes = load("google-client-secret").ok()??;
    String::from_utf8(bytes.to_vec()).ok().filter(|s| !s.is_empty())
}

pub fn set_google_secret(secret: &str) -> Result<()> {
    match secret.trim() {
        "" => clear("google-client-secret"),
        secret => save("google-client-secret", secret.as_bytes()),
    }
}

fn unlock_entry(vault_id: &str) -> String {
    format!("unlock-{vault_id}")
}

pub fn can_unlock(vault_id: &str) -> bool {
    // Asking whether Touch ID exists is cheap; reading the store is not.
    biometrics_available() && matches!(load(&unlock_entry(vault_id)), Ok(Some(_)))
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
