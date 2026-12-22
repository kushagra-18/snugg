//! Reading a vault without the app: from a backup, a synced folder, or the
//! app's own data folder. The source is only ever read.

use std::fs;
use std::path::{Path, PathBuf};

use crate::crypto::{Keys, VaultHeader};
use crate::error::{Error, Result};
use crate::remote::{Folder, Remote};
use crate::sync;
use crate::vault::{Query, Vault, safe_file_name};

/// Vaults at or below a path, each with the folder that holds it.
pub fn find(path: &Path) -> Vec<(PathBuf, VaultHeader)> {
    if let Ok(header) = Vault::read_header(path) {
        return vec![(path.to_owned(), header)];
    }
    let mut found: Vec<_> = Folder::discover(path)
        .into_iter()
        .map(|(root, header)| (root.join("Snugg/vaults").join(&header.vault_id), header))
        .collect();
    // The app's own data folder keeps vaults one level up.
    for dir in [path.to_owned(), path.join("vaults")] {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            if let Ok(header) = Vault::read_header(&entry.path())
                && found.iter().all(|f| f.1.vault_id != header.vault_id)
            {
                found.push((entry.path(), header));
            }
        }
    }
    found
}

/// A vault opened from a copy of its index in `workspace`, which should be a
/// temporary folder. Files are fetched from the source one at a time.
pub struct Recovered {
    pub vault: Vault,
    source: Folder,
    /// Parts of the vault's state that failed their integrity check.
    pub damaged_state: usize,
}

#[derive(Debug, Default)]
pub struct Outcome {
    pub done: usize,
    /// Item name and what went wrong.
    pub failed: Vec<(String, String)>,
}

impl Recovered {
    pub fn open(dir: &Path, header: VaultHeader, keys: Keys, workspace: &Path) -> Result<Self> {
        let source = Folder::at(dir);
        if dir.join("index.db").exists() {
            header.verify(&keys)?;
            let copy = workspace.join(&header.vault_id);
            fs::create_dir_all(&copy)?;
            for name in ["vault.header", "index.db", "index.db-wal"] {
                if dir.join(name).exists() {
                    fs::copy(dir.join(name), copy.join(name))?;
                }
            }
            let vault = Vault::open(&copy, header, keys)?;
            return Ok(Self { vault, source, damaged_state: 0 });
        }
        let vault = Vault::install(workspace, header, keys)?;
        let damaged_state = sync::read_state(&vault, &source)?.damaged;
        Ok(Self { vault, source, damaged_state })
    }

    /// Downloads, checks and drops every file the vault refers to.
    pub fn verify(&self, progress: &dyn Fn(usize, usize)) -> Result<Outcome> {
        let names = self.items()?;
        let live = self.vault.live_objects()?;
        let mut outcome = Outcome::default();
        for (done, object) in live.iter().enumerate() {
            progress(done, live.len());
            match sync::fetch(&self.vault, &self.source, object) {
                Ok(()) => outcome.done += 1,
                Err(error) => {
                    let owner = names
                        .iter()
                        .find(|i| [&i.object, &i.thumb].contains(&&Some(object.clone())))
                        .map_or_else(|| "An earlier version".into(), |i| i.name.clone());
                    outcome.failed.push((owner, error.to_string()));
                }
            }
            self.vault.remove_local(std::slice::from_ref(object));
        }
        Ok(outcome)
    }

    pub fn items(&self) -> Result<Vec<crate::vault::Item>> {
        let query =
            |view: &str| Query { view: view.into(), sort: "name".into(), ..Query::default() };
        let mut items = self.vault.list(&query("all"))?;
        items.extend(self.vault.list(&query("trash"))?);
        Ok(items)
    }

    /// Writes decrypted copies into `to`, in a folder per collection. One bad
    /// file never stops the rest.
    pub fn extract(&self, to: &Path, progress: &dyn Fn(usize, usize)) -> Result<Outcome> {
        let collections = self.vault.overview()?.collections;
        let items = self.items()?;
        let mut outcome = Outcome::default();
        for (done, item) in items.iter().enumerate() {
            progress(done, items.len());
            let result = (|| {
                let folder = if item.trashed_at.is_some() {
                    to.join("Trash")
                } else {
                    let first = self.vault.detail(&item.id)?.collections.into_iter().next();
                    let named = first.and_then(|id| collections.iter().find(|c| c.id == id));
                    named.map_or(to.to_owned(), |c| to.join(safe_file_name(&c.name)))
                };
                fs::create_dir_all(&folder)?;
                if let Some(object) = &item.object {
                    sync::fetch(&self.vault, &self.source, object)?;
                }
                let written = self.vault.export(&item.id, &folder);
                self.vault.remove_local(item.object.as_slice());
                written.map(drop)
            })();
            match result {
                Ok(()) => outcome.done += 1,
                Err(Error::NotFound) => {
                    outcome.failed.push((item.name.clone(), "The file isn't in this copy.".into()));
                }
                Err(error) => outcome.failed.push((item.name.clone(), error.to_string())),
            }
        }
        Ok(outcome)
    }

    /// Files in the source, for a summary before any password is known.
    pub fn count(dir: &Path) -> Result<(usize, usize, usize)> {
        let listing = Folder::at(dir).list()?;
        Ok((listing.objects.len(), listing.operations.len(), listing.snapshots.len()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::tests as fixtures;

    #[test]
    fn a_vault_can_be_read_without_the_app() {
        let (dir, vault, recovery) = fixtures::vault();
        let paths = ["deed.bin", "lost.bin"].map(|n| dir.path().join(n));
        paths.iter().for_each(|p| fs::write(p, [3; 4000]).unwrap());
        let papers = vault.create_collection("Papers / old").unwrap();
        let ids = vault.import(&paths, Some(&papers), &|_, _| {}).unwrap().added;
        vault.create_note("Plan", "at noon", None).unwrap();
        let backup = tempfile::tempdir().unwrap();
        sync::back_up(&vault, &Folder::new(backup.path(), vault.id()), &|_| {}).unwrap();
        let lost = vault.row(&ids[1]).unwrap().object.unwrap();
        let copy = backup.path().join("Snugg/vaults").join(vault.id());
        fs::write(copy.join(format!("objects/{lost}.enc")), b"rot").unwrap();
        let app = vault.object_path(&lost).ancestors().nth(3).unwrap().to_owned();
        drop(vault);

        // From the backup, with the recovery key.
        let workspace = tempfile::tempdir().unwrap();
        let (dir, header) = find(backup.path()).remove(0);
        let keys = header.unlock_with_recovery(&recovery).unwrap();
        let recovered = Recovered::open(&dir, header, keys, workspace.path()).unwrap();
        let checked = recovered.verify(&|_, _| {}).unwrap();
        assert_eq!((checked.done, checked.failed.len()), (1, 1));
        assert_eq!(checked.failed[0].0, "lost.bin");
        let out = tempfile::tempdir().unwrap();
        let extracted = recovered.extract(out.path(), &|_, _| {}).unwrap();
        assert_eq!((extracted.done, extracted.failed.len()), (2, 1));
        assert_eq!(fs::read(out.path().join("Papers - old/deed.bin")).unwrap(), [3; 4000]);
        assert_eq!(fs::read_to_string(out.path().join("Plan.md")).unwrap(), "at noon");

        // From the app's own folder, which must not change.
        let before = fs::read(find(&app)[0].0.join("index.db")).unwrap();
        let workspace = tempfile::tempdir().unwrap();
        let (dir, header) = find(&app).remove(0);
        let keys = header.unlock_with_password(fixtures::PASSWORD).unwrap();
        let recovered = Recovered::open(&dir, header, keys, workspace.path()).unwrap();
        assert_eq!(recovered.verify(&|_, _| {}).unwrap().done, 2);
        assert_eq!(fs::read(dir.join("index.db")).unwrap(), before);
    }
}
