//! What this device remembers between launches: which vaults it has, and
//! preferences. None of it is secret, and vault names here never leave the device.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::crypto::is_id;
use crate::error::{Error, Result};
use crate::vault::{Vault, write_atomically};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub theme: String,
    /// 0 means never.
    pub auto_lock_minutes: u32,
    /// 0 means never.
    pub clear_clipboard_seconds: u32,
    pub keep_everything: bool,
    pub lock_on_sleep: bool,
    pub lock_with_screen: bool,
    pub lock_on_blur: bool,
    pub accent: String,
    /// The place shown after unlocking.
    pub start_place: String,
    pub sync_paused: bool,
    pub sync_minutes: u32,
    /// Whether the introduction has been seen or skipped.
    pub seen_tour: bool,
    pub google_client_id: String,
    pub last_vault: Option<String>,
    names: BTreeMap<String, String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            auto_lock_minutes: 15,
            clear_clipboard_seconds: 30,
            keep_everything: true,
            lock_on_sleep: true,
            lock_with_screen: true,
            lock_on_blur: false,
            accent: "caramel".into(),
            start_place: "all".into(),
            sync_paused: false,
            sync_minutes: 5,
            seen_tour: false,
            google_client_id: String::new(),
            last_vault: None,
            names: BTreeMap::new(),
        }
    }
}

#[derive(Debug, PartialEq, Serialize)]
pub struct KnownVault {
    pub id: String,
    pub name: String,
    pub created_at: i64,
}

pub struct Library {
    root: PathBuf,
}

impl Library {
    pub fn new(root: &Path) -> Result<Self> {
        fs::create_dir_all(root.join("vaults"))?;
        Ok(Self { root: root.to_owned() })
    }

    pub fn vaults_dir(&self) -> PathBuf {
        self.root.join("vaults")
    }

    pub fn vault_dir(&self, id: &str) -> Result<PathBuf> {
        if is_id(id) { Ok(self.vaults_dir().join(id)) } else { Err(Error::NotFound) }
    }

    /// Unreadable settings fall back to defaults rather than blocking a launch.
    pub fn settings(&self) -> Settings {
        let bytes = fs::read(self.root.join("settings.json"));
        bytes.ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save_settings(&self, settings: &Settings) -> Result<()> {
        write_atomically(&self.root.join("settings.json"), &serde_json::to_vec_pretty(settings)?)
    }

    pub fn vaults(&self) -> Result<Vec<KnownVault>> {
        let names = self.settings().names;
        let mut found = Vec::new();
        for entry in fs::read_dir(self.vaults_dir())?.flatten() {
            let Ok(header) = Vault::read_header(&entry.path()) else { continue };
            if entry.file_name() == header.vault_id.as_str() {
                let name = names.get(&header.vault_id).cloned().unwrap_or_else(|| "Vault".into());
                found.push(KnownVault { id: header.vault_id, name, created_at: header.created_at });
            }
        }
        found.sort_by_key(|v| (v.name.to_lowercase(), v.created_at));
        Ok(found)
    }

    pub fn remember(&self, vault: &Vault) -> Result<()> {
        let mut settings = self.settings();
        settings.names.insert(vault.id().to_owned(), vault.name()?);
        settings.last_vault = Some(vault.id().to_owned());
        self.save_settings(&settings)
    }

    /// Deletes this device's copy of a vault.
    pub fn remove(&self, id: &str) -> Result<()> {
        let dir = self.vault_dir(id)?;
        // Windows refuses while a sync that is winding down has files open.
        let mut tries = 0;
        while let Err(error) = fs::remove_dir_all(&dir) {
            tries += 1;
            if tries == 20 {
                return Err(error.into());
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        let mut settings = self.settings();
        settings.names.remove(id);
        settings.last_vault = settings.last_vault.filter(|last| last != id);
        self.save_settings(&settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::tests::PASSWORD;

    #[test]
    fn vaults_are_remembered_and_removed() {
        let dir = tempfile::tempdir().unwrap();
        let library = Library::new(dir.path()).unwrap();
        assert_eq!(library.settings(), Settings::default());
        let (vault, _) = Vault::create(&library.vaults_dir(), "Home", PASSWORD).unwrap();
        library.remember(&vault).unwrap();
        let known = library.vaults().unwrap();
        assert_eq!((known.len(), known[0].name.as_str()), (1, "Home"));
        assert!(library.vault_dir("../..").is_err());

        fs::write(dir.path().join("settings.json"), b"{broken").unwrap();
        assert_eq!(library.vaults().unwrap()[0].name, "Vault");
        let id = vault.id().to_owned();
        drop(vault);
        library.remove(&id).unwrap();
        assert!(library.vaults().unwrap().is_empty());
    }
}
