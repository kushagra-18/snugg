//! Where encrypted files go when they leave the device. A remote only ever
//! handles ciphertext and opaque names.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};

use crate::crypto::{VaultHeader, is_id, new_id};
use crate::error::{Error, Result};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Area {
    Objects,
    Operations,
    Snapshots,
}

impl Area {
    pub const ALL: [Area; 3] = [Area::Objects, Area::Operations, Area::Snapshots];

    pub fn folder(self) -> &'static str {
        match self {
            Area::Objects => "objects",
            Area::Operations => "operations",
            Area::Snapshots => "snapshots",
        }
    }
}

#[derive(Debug, Default)]
pub struct Listing {
    pub header: bool,
    pub objects: HashSet<String>,
    pub operations: HashSet<String>,
    pub snapshots: HashSet<String>,
}

impl Listing {
    pub fn area(&mut self, area: Area) -> &mut HashSet<String> {
        match area {
            Area::Objects => &mut self.objects,
            Area::Operations => &mut self.operations,
            Area::Snapshots => &mut self.snapshots,
        }
    }
}

pub trait Source: Read + Seek {}
impl<T: Read + Seek> Source for T {}

/// One vault's remote storage.
pub trait Remote: Send + Sync {
    fn list(&self) -> Result<Listing>;
    /// Like `list`, but may ask only for what changed since an earlier call.
    /// The cursor is that call's second value, and means something only to the
    /// remote that returned it.
    fn list_from(&self, _cursor: Option<&str>) -> Result<(Listing, Option<String>)> {
        Ok((self.list()?, None))
    }
    fn read_header(&self) -> Result<Vec<u8>>;
    fn write_header(&self, bytes: &[u8]) -> Result<()>;
    /// Returns `Error::NotFound` when another device has already removed it.
    fn download(&self, area: Area, id: &str, sink: &mut dyn Write) -> Result<()>;
    fn upload(&self, area: Area, id: &str, source: &mut dyn Source, len: u64) -> Result<()>;
    /// Removing something that isn't there is not an error.
    fn delete(&self, area: Area, id: &str) -> Result<()>;
}

/// The remote layout inside an ordinary folder. Used for backups.
pub struct Folder {
    dir: PathBuf,
}

impl Folder {
    pub fn new(root: &Path, vault_id: &str) -> Self {
        Self { dir: Self::vaults(root).join(vault_id) }
    }

    /// One vault's own folder, wherever it is. The app keeps its objects in the
    /// same layout, so this reads those too.
    pub fn at(dir: &Path) -> Self {
        Self { dir: dir.to_owned() }
    }

    fn vaults(root: &Path) -> PathBuf {
        root.join("Snugg").join("vaults")
    }

    /// Finds vaults in a folder someone picked, whether they picked the parent,
    /// the Snugg folder, or one vault's own folder. Returns the root to use.
    pub fn discover(picked: &Path) -> Vec<(PathBuf, VaultHeader)> {
        let mut found = Vec::new();
        for root in picked.ancestors().take(4) {
            for entry in fs::read_dir(Self::vaults(root)).into_iter().flatten().flatten() {
                let header = fs::read(entry.path().join("vault.header"));
                let header = header.ok().and_then(|bytes| VaultHeader::parse(&bytes).ok());
                if let Some(header) = header
                    && entry.file_name() == header.vault_id.as_str()
                {
                    found.push((root.to_owned(), header));
                }
            }
            if !found.is_empty() {
                break;
            }
        }
        found
    }

    fn path(&self, area: Area, id: &str) -> Result<PathBuf> {
        if !is_id(id) {
            return Err(Error::Tampered);
        }
        Ok(self.dir.join(area.folder()).join(format!("{id}.enc")))
    }

    fn write(path: &Path, source: &mut dyn Read) -> Result<()> {
        fs::create_dir_all(path.parent().expect("remote paths have a parent"))?;
        let temporary = path.with_extension(format!("{}.tmp", &new_id()[..8]));
        let result = (|| {
            let mut file = File::create(&temporary)?;
            io::copy(source, &mut file)?;
            file.sync_all()?;
            fs::rename(&temporary, path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        Ok(result?)
    }
}

fn missing(error: io::Error) -> Error {
    if error.kind() == io::ErrorKind::NotFound { Error::NotFound } else { error.into() }
}

impl Remote for Folder {
    fn list(&self) -> Result<Listing> {
        let mut listing =
            Listing { header: self.dir.join("vault.header").exists(), ..Listing::default() };
        for area in Area::ALL {
            for entry in fs::read_dir(self.dir.join(area.folder())).into_iter().flatten() {
                let name = entry?.file_name();
                let id = name.to_str().and_then(|n| n.strip_suffix(".enc"));
                if let Some(id) = id.filter(|id| is_id(id)) {
                    listing.area(area).insert(id.to_owned());
                }
            }
        }
        Ok(listing)
    }

    fn read_header(&self) -> Result<Vec<u8>> {
        fs::read(self.dir.join("vault.header")).map_err(missing)
    }

    fn write_header(&self, mut bytes: &[u8]) -> Result<()> {
        Self::write(&self.dir.join("vault.header"), &mut bytes)
    }

    fn download(&self, area: Area, id: &str, sink: &mut dyn Write) -> Result<()> {
        io::copy(&mut File::open(self.path(area, id)?).map_err(missing)?, sink)?;
        Ok(())
    }

    fn upload(&self, area: Area, id: &str, source: &mut dyn Source, _len: u64) -> Result<()> {
        let mut source = source;
        Self::write(&self.path(area, id)?, &mut source)
    }

    fn delete(&self, area: Area, id: &str) -> Result<()> {
        match fs::remove_file(self.path(area, id)?) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error.into()),
            _ => Ok(()),
        }
    }
}
