//! Keys and the encrypted container. See docs/VAULT_FORMAT.md.

use std::io::{self, Read, Seek, SeekFrom, Write};

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{
    Key, KeyInit, XChaCha20Poly1305, XNonce,
    aead::{Aead, AeadInOut, Payload},
};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::error::{Error, Result};

const TAG: usize = 16;
const CHUNK: usize = 1024 * 1024;
const MAGIC: &[u8; 4] = b"SNG1";
const PREAMBLE: usize = 4 + 1 + 32 + 19;
const MIN_PADDED: u64 = 4096;

pub fn random<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    getrandom::fill(&mut out).expect("the operating system must provide random bytes");
    out
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// A random opaque identifier.
pub fn new_id() -> String {
    hex(&random::<16>())
}

/// Ids become file names, so anything that isn't exactly an id is refused.
pub fn is_id(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// 256 bits of key material, wiped on drop and never printed.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct SecretKey([u8; 32]);

impl SecretKey {
    pub fn generate() -> Self {
        Self(random())
    }
    pub fn from_slice(bytes: &[u8]) -> Result<Self> {
        Ok(Self(bytes.try_into().map_err(|_| Error::Tampered)?))
    }
    pub fn expose(&self) -> &[u8; 32] {
        &self.0
    }
    fn cipher(&self) -> XChaCha20Poly1305 {
        XChaCha20Poly1305::new(&Key::from(self.0))
    }
}

impl std::fmt::Debug for SecretKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretKey(..)")
    }
}

fn derive(ikm: &[u8], salt: &[u8], info: &[&[u8]]) -> SecretKey {
    let mut out = [0u8; 32];
    Hkdf::<Sha256>::new(Some(salt), ikm)
        .expand(&info.concat(), &mut out)
        .expect("32 bytes is a valid HKDF length");
    SecretKey(out)
}

// ---------------------------------------------------------------- password

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KdfParams {
    pub algorithm: String,
    pub memory_kib: u32,
    pub passes: u32,
    pub lanes: u32,
    #[serde(with = "b64")]
    pub salt: Vec<u8>,
}

impl KdfParams {
    pub fn recommended() -> Self {
        Self {
            algorithm: "argon2id".into(),
            memory_kib: 128 * 1024,
            passes: 3,
            lanes: 1,
            salt: random::<16>().to_vec(),
        }
    }

    /// Bounds stop a tampered header from weakening the KDF or exhausting memory.
    fn check(&self) -> Result<()> {
        let ok = self.algorithm == "argon2id"
            && (64 * 1024..=1024 * 1024).contains(&self.memory_kib)
            && (2..=16).contains(&self.passes)
            && (1..=8).contains(&self.lanes)
            && (16..=64).contains(&self.salt.len());
        if ok { Ok(()) } else { Err(Error::Tampered) }
    }

    pub fn derive(&self, password: &str) -> Result<SecretKey> {
        self.check()?;
        let params = Params::new(self.memory_kib, self.passes, self.lanes, Some(32))
            .map_err(|_| Error::Tampered)?;
        let mut out = [0u8; 32];
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(password.as_bytes(), &self.salt, &mut out)
            .map_err(|_| Error::invalid("There isn't enough free memory to unlock the vault."))?;
        Ok(SecretKey(out))
    }
}

/// Returns a score from 0 to 4 and a short hint.
/// A random password. Every character is equally likely, and one of each kind
/// asked for is always present.
pub fn generate_password(length: usize, symbols: bool) -> Zeroizing<String> {
    // Without the look-alikes: 0 O 1 l I.
    let mut kinds = vec!["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789"];
    if symbols {
        kinds.push("!#%&*+-=?@_~");
    }
    let all: Vec<char> = kinds.iter().flat_map(|k| k.chars()).collect();
    loop {
        let mut text = Zeroizing::new(String::with_capacity(128));
        while text.len() < length.clamp(8, 128) {
            // Rejecting the uneven tail keeps the choice unbiased.
            let byte = random::<1>()[0] as usize;
            if byte < 256 - 256 % all.len() {
                text.push(all[byte % all.len()]);
            }
        }
        if kinds.iter().all(|kind| text.chars().any(|c| kind.contains(c))) {
            return text;
        }
    }
}

pub fn password_strength(password: &str) -> (u8, String) {
    if password.is_empty() {
        return (0, String::new());
    }
    // zxcvbn is superlinear and nobody guesses past this many characters.
    let sample: String = password.chars().take(100).collect();
    let estimate = zxcvbn::zxcvbn(&sample, &["snugg", "vault"]);
    let mut score = u8::from(estimate.score());
    if password.chars().count() < 10 {
        score = score.min(2);
    }
    let hint = estimate
        .feedback()
        .and_then(|f| {
            f.warning()
                .map(|w| w.to_string())
                .or_else(|| f.suggestions().first().map(|s| s.to_string()))
        })
        .unwrap_or_else(|| match score {
            0..=2 => "Try four or five unrelated words.".into(),
            _ => String::new(),
        });
    (score, hint)
}

pub fn require_strong(password: &str) -> Result<()> {
    match password_strength(password) {
        (3.., _) => Ok(()),
        (_, hint) => Err(Error::WeakPassword(hint)),
    }
}

// ------------------------------------------------------------ recovery key

const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryKey([u8; 32]);

impl RecoveryKey {
    pub fn generate() -> Self {
        Self(random())
    }

    fn checksum(&self) -> [u8; 2] {
        let digest = Sha256::digest([b"snugg/v1/recovery-checksum".as_slice(), &self.0].concat());
        let bits = u16::from_be_bytes([digest[0], digest[1]]);
        [ALPHABET[(bits >> 11) as usize], ALPHABET[(bits >> 6 & 31) as usize]]
    }

    /// 52 key characters and 2 checksum characters, in groups of five.
    pub fn display(&self) -> Zeroizing<String> {
        let mut chars = Zeroizing::new(Vec::with_capacity(54));
        let (mut acc, mut bits) = (0u32, 0);
        for &byte in &self.0 {
            acc = (acc << 8 | byte as u32) & 0xffff;
            bits += 8;
            while bits >= 5 {
                bits -= 5;
                chars.push(ALPHABET[(acc >> bits & 31) as usize]);
            }
        }
        chars.push(ALPHABET[(acc << (5 - bits) & 31) as usize]);
        chars.extend(self.checksum());
        let mut out = Zeroizing::new(String::with_capacity(64));
        for (i, c) in chars.iter().enumerate() {
            if i > 0 && i % 5 == 0 {
                out.push('-');
            }
            out.push(*c as char);
        }
        out
    }

    pub fn parse(text: &str) -> Result<Self> {
        let mut symbols = Zeroizing::new(Vec::with_capacity(54));
        for c in text.chars().filter(|c| !c.is_whitespace() && *c != '-') {
            let c = match c.to_ascii_uppercase() {
                'O' => '0',
                'I' | 'L' => '1',
                c => c,
            };
            let value = ALPHABET.iter().position(|a| *a as char == c);
            symbols.push(value.ok_or(Error::MalformedRecoveryKey)? as u8);
        }
        if symbols.len() != 54 {
            return Err(Error::MalformedRecoveryKey);
        }
        let mut key = Self([0; 32]);
        let (mut acc, mut bits, mut at) = (0u32, 0, 0);
        for &symbol in &symbols[..52] {
            acc = (acc << 5 | symbol as u32) & 0xffff;
            bits += 5;
            if bits >= 8 {
                bits -= 8;
                key.0[at] = (acc >> bits) as u8;
                at += 1;
            }
        }
        let expected = key.checksum();
        let given = [ALPHABET[symbols[52] as usize], ALPHABET[symbols[53] as usize]];
        if acc & ((1 << bits) - 1) != 0 || expected != given {
            return Err(Error::MalformedRecoveryKey);
        }
        Ok(key)
    }

    fn derive(&self, vault_id: &str) -> SecretKey {
        derive(&self.0, vault_id.as_bytes(), &[b"snugg/v1/recovery"])
    }
}

// ------------------------------------------------------------ vault header

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Slot {
    #[serde(with = "b64")]
    nonce: Vec<u8>,
    #[serde(with = "b64")]
    data: Vec<u8>,
}

impl Slot {
    fn aad(name: &str, vault_id: &str) -> Vec<u8> {
        format!("snugg/v1/slot/{name}/{vault_id}").into_bytes()
    }

    fn seal(name: &str, vault_id: &str, wrapping: &SecretKey, master: &SecretKey) -> Self {
        let nonce = random::<24>();
        let payload = Payload { msg: master.expose(), aad: &Self::aad(name, vault_id) };
        let data = wrapping
            .cipher()
            .encrypt(&XNonce::from(nonce), payload)
            .expect("a 32-byte message always encrypts");
        Self { nonce: nonce.to_vec(), data }
    }

    fn open(&self, name: &str, vault_id: &str, wrapping: &SecretKey) -> Option<SecretKey> {
        let nonce: [u8; 24] = self.nonce.as_slice().try_into().ok()?;
        let payload = Payload { msg: &self.data, aad: &Self::aad(name, vault_id) };
        let plain = Zeroizing::new(wrapping.cipher().decrypt(&XNonce::from(nonce), payload).ok()?);
        SecretKey::from_slice(&plain).ok()
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VaultHeader {
    pub format: String,
    pub version: u32,
    pub vault_id: String,
    pub revision: u64,
    pub created_at: i64,
    pub kdf: KdfParams,
    pub password_slot: Slot,
    pub recovery_slot: Slot,
    #[serde(with = "b64")]
    mac: Vec<u8>,
}

impl VaultHeader {
    pub fn create(password: &str, created_at: i64) -> Result<(Self, Keys, RecoveryKey)> {
        require_strong(password)?;
        let vault_id = new_id();
        let master = SecretKey::generate();
        let recovery = RecoveryKey::generate();
        let kdf = KdfParams::recommended();
        let mut header = Self {
            format: "snugg-vault".into(),
            version: 1,
            revision: 1,
            created_at,
            password_slot: Slot::seal("password", &vault_id, &kdf.derive(password)?, &master),
            recovery_slot: Slot::seal("recovery", &vault_id, &recovery.derive(&vault_id), &master),
            kdf,
            vault_id,
            mac: Vec::new(),
        };
        let keys = Keys::new(master, &header.vault_id);
        header.mac = header.compute_mac(&keys).finalize().into_bytes().to_vec();
        Ok((header, keys, recovery))
    }

    pub fn parse(bytes: &[u8]) -> Result<Self> {
        // Look at the version first so a newer format gets a helpful message.
        let raw: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| Error::Tampered)?;
        if raw["format"] != "snugg-vault" {
            return Err(Error::Tampered);
        }
        if raw["version"] != 1 {
            return Err(Error::UnsupportedVersion);
        }
        let header: Self = serde_json::from_value(raw).map_err(|_| Error::Tampered)?;
        if !is_id(&header.vault_id) {
            return Err(Error::Tampered);
        }
        Ok(header)
    }

    pub fn to_bytes(&self) -> Vec<u8> {
        serde_json::to_vec_pretty(self).expect("a header always serialises")
    }

    pub fn unlock_with_password(&self, password: &str) -> Result<Keys> {
        let key = self.kdf.derive(password)?;
        let master = self.password_slot.open("password", &self.vault_id, &key);
        self.verified(master.ok_or(Error::WrongPassword)?)
    }

    pub fn unlock_with_recovery(&self, recovery: &RecoveryKey) -> Result<Keys> {
        let key = recovery.derive(&self.vault_id);
        let master = self.recovery_slot.open("recovery", &self.vault_id, &key);
        self.verified(master.ok_or(Error::WrongRecoveryKey)?)
    }

    pub fn unlock_with_master(&self, master: SecretKey) -> Result<Keys> {
        self.verified(master)
    }

    fn verified(&self, master: SecretKey) -> Result<Keys> {
        let keys = Keys::new(master, &self.vault_id);
        self.verify(&keys)?;
        Ok(keys)
    }

    pub fn verify(&self, keys: &Keys) -> Result<()> {
        self.compute_mac(keys).verify_slice(&self.mac).map_err(|_| Error::Tampered)
    }

    /// Whether this header replaces `other` when two devices disagree. Every
    /// device reaches the same answer, even if both changed at once.
    pub fn supersedes(&self, other: &Self) -> bool {
        (self.revision, &self.mac) > (other.revision, &other.mac)
    }

    pub fn with_password(&self, keys: &Keys, password: &str) -> Result<Self> {
        require_strong(password)?;
        let mut next = self.clone();
        next.kdf = KdfParams::recommended();
        let wrapping = next.kdf.derive(password)?;
        next.password_slot = Slot::seal("password", &next.vault_id, &wrapping, &keys.master);
        Ok(next.resealed(keys))
    }

    pub fn with_new_recovery(&self, keys: &Keys) -> (Self, RecoveryKey) {
        let recovery = RecoveryKey::generate();
        let mut next = self.clone();
        let wrapping = recovery.derive(&next.vault_id);
        next.recovery_slot = Slot::seal("recovery", &next.vault_id, &wrapping, &keys.master);
        (next.resealed(keys), recovery)
    }

    fn resealed(mut self, keys: &Keys) -> Self {
        self.revision += 1;
        self.mac = self.compute_mac(keys).finalize().into_bytes().to_vec();
        self
    }

    fn compute_mac(&self, keys: &Keys) -> Hmac<Sha256> {
        let b = b64::encode;
        let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(keys.header_mac.expose())
            .expect("HMAC accepts any key length");
        mac.update(b"snugg/v1/header");
        for field in [
            self.format.clone(),
            self.version.to_string(),
            self.vault_id.clone(),
            self.revision.to_string(),
            self.created_at.to_string(),
            self.kdf.algorithm.clone(),
            self.kdf.memory_kib.to_string(),
            self.kdf.passes.to_string(),
            self.kdf.lanes.to_string(),
            b(&self.kdf.salt),
            b(&self.password_slot.nonce),
            b(&self.password_slot.data),
            b(&self.recovery_slot.nonce),
            b(&self.recovery_slot.data),
        ] {
            mac.update(&(field.len() as u32).to_be_bytes());
            mac.update(field.as_bytes());
        }
        mac
    }
}

/// Every key an unlocked vault needs.
pub struct Keys {
    master: SecretKey,
    pub database: SecretKey,
    objects: SecretKey,
    operations: SecretKey,
    snapshots: SecretKey,
    header_mac: SecretKey,
}

impl Keys {
    fn new(master: SecretKey, vault_id: &str) -> Self {
        let sub = |label: &str| derive(master.expose(), vault_id.as_bytes(), &[label.as_bytes()]);
        Self {
            database: sub("snugg/v1/database"),
            objects: sub("snugg/v1/objects"),
            operations: sub("snugg/v1/operations"),
            snapshots: sub("snugg/v1/snapshots"),
            header_mac: sub("snugg/v1/header-mac"),
            master,
        }
    }

    /// Only for wrapping by the operating system's credential store.
    pub fn master(&self) -> &SecretKey {
        &self.master
    }

    fn file_key(&self, kind: Kind, id: &str, salt: &[u8]) -> SecretKey {
        let ikm = match kind {
            Kind::Object => &self.objects,
            Kind::Operation => &self.operations,
            Kind::Snapshot => &self.snapshots,
        };
        derive(ikm.expose(), salt, &[b"snugg/v1/file", &[kind as u8], id.as_bytes()])
    }
}

// ------------------------------------------------------- encrypted streams

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Kind {
    Object = 1,
    Operation = 2,
    Snapshot = 3,
}

/// Padmé: hides exact sizes for at most ~12% overhead.
fn padded(len: u64) -> u64 {
    if len <= MIN_PADDED {
        return MIN_PADDED;
    }
    let e = len.ilog2();
    let s = e.ilog2() + 1;
    let mask = (1u64 << (e - s)) - 1;
    (len + mask) & !mask
}

fn chunk_nonce(prefix: &[u8; 19], counter: u32, last: bool) -> XNonce {
    let mut nonce = [0u8; 24];
    nonce[..19].copy_from_slice(prefix);
    nonce[19..23].copy_from_slice(&counter.to_be_bytes());
    nonce[23] = last as u8;
    XNonce::from(nonce)
}

/// Encrypts exactly `len` bytes from `source`. Fails if the source is shorter
/// or longer, which means it changed while it was being read.
pub fn encrypt(
    keys: &Keys,
    kind: Kind,
    id: &str,
    len: u64,
    source: &mut dyn Read,
    sink: &mut dyn Write,
) -> Result<()> {
    let salt = random::<32>();
    let prefix = random::<19>();
    let cipher = keys.file_key(kind, id, &salt).cipher();
    sink.write_all(MAGIC)?;
    sink.write_all(&[kind as u8])?;
    sink.write_all(&salt)?;
    sink.write_all(&prefix)?;

    let total = padded(len + 8);
    let head = len.to_be_bytes();
    let mut content = head.as_slice().chain(source.take(len)).chain(io::repeat(0));
    // Count real bytes so padding can't silently stand in for a truncated source.
    let mut counter = 0u32;
    let mut done = 0u64;
    let mut buffer = Zeroizing::new(Vec::with_capacity(CHUNK + TAG));
    loop {
        let size = (total - done).min(CHUNK as u64) as usize;
        buffer.clear();
        content.by_ref().take(size as u64).read_to_end(&mut buffer)?;
        done += size as u64;
        let last = done == total;
        cipher
            .encrypt_in_place(&chunk_nonce(&prefix, counter, last), b"", &mut *buffer)
            .map_err(|_| Error::Tampered)?;
        sink.write_all(&buffer)?;
        if last {
            break;
        }
        counter =
            counter.checked_add(1).ok_or_else(|| Error::invalid("That file is too large."))?;
    }
    let (front, _) = content.into_inner();
    let (_, limited) = front.into_inner();
    if limited.limit() != 0 {
        return Err(Error::invalid("The file changed while it was being added. Try again."));
    }
    if limited.into_inner().read(&mut [0u8; 1])? != 0 {
        return Err(Error::invalid("The file changed while it was being added. Try again."));
    }
    Ok(())
}

pub fn encrypt_bytes(keys: &Keys, kind: Kind, id: &str, plain: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    encrypt(keys, kind, id, plain.len() as u64, &mut &plain[..], &mut out)?;
    Ok(out)
}

/// Reads an encrypted stream with random access. Every byte handed out has
/// been authenticated.
pub struct Decryptor<R> {
    source: R,
    cipher: XChaCha20Poly1305,
    prefix: [u8; 19],
    chunks: u32,
    body: u64,
    len: u64,
    position: u64,
    loaded: Option<u32>,
    buffer: Zeroizing<Vec<u8>>,
}

impl<R: Read + Seek> Decryptor<R> {
    pub fn open(keys: &Keys, kind: Kind, id: &str, mut source: R) -> Result<Self> {
        let total = source.seek(SeekFrom::End(0))?;
        source.seek(SeekFrom::Start(0))?;
        let mut head = [0u8; PREAMBLE];
        source.read_exact(&mut head).map_err(|_| Error::Tampered)?;
        if &head[..4] != MAGIC || head[4] != kind as u8 {
            return Err(Error::Tampered);
        }
        let body = total - PREAMBLE as u64;
        let chunks = body.div_ceil((CHUNK + TAG) as u64);
        let mut this = Self {
            source,
            cipher: keys.file_key(kind, id, &head[5..37]).cipher(),
            prefix: head[37..].try_into().expect("the preamble is 56 bytes"),
            chunks: u32::try_from(chunks).map_err(|_| Error::Tampered)?,
            body,
            len: 0,
            position: 0,
            loaded: None,
            buffer: Zeroizing::new(Vec::with_capacity(CHUNK + TAG)),
        };
        this.load(0)?;
        let len = this.buffer.get(..8).ok_or(Error::Tampered)?;
        this.len = u64::from_be_bytes(len.try_into().expect("eight bytes"));
        let plain = body - chunks * TAG as u64;
        if this.len.checked_add(8).is_none_or(|needed| needed > plain) {
            return Err(Error::Tampered);
        }
        Ok(this)
    }

    pub fn len(&self) -> u64 {
        self.len
    }

    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    fn load(&mut self, index: u32) -> Result<()> {
        if self.loaded == Some(index) {
            return Ok(());
        }
        if index >= self.chunks {
            return Err(Error::Tampered);
        }
        self.loaded = None;
        let stride = (CHUNK + TAG) as u64;
        let start = index as u64 * stride;
        self.source.seek(SeekFrom::Start(PREAMBLE as u64 + start))?;
        self.buffer.clear();
        let size = stride.min(self.body - start);
        self.source.by_ref().take(size).read_to_end(&mut self.buffer)?;
        let nonce = chunk_nonce(&self.prefix, index, index + 1 == self.chunks);
        self.cipher
            .decrypt_in_place(&nonce, b"", &mut *self.buffer)
            .map_err(|_| Error::Tampered)?;
        self.loaded = Some(index);
        Ok(())
    }

    /// Authenticates every chunk without keeping the content.
    pub fn verify_all(&mut self) -> Result<()> {
        (0..self.chunks).try_for_each(|index| self.load(index))
    }

    pub fn read_all(&mut self) -> Result<Vec<u8>> {
        self.position = 0;
        let mut out = Vec::with_capacity(self.len.min(64 * 1024 * 1024) as usize);
        self.read_to_end(&mut out).map_err(unwrap_io)?;
        // Padding chunks past the content still have to be genuine.
        self.verify_all()?;
        Ok(out)
    }
}

/// `Read` can only carry an `io::Error`, so integrity failures travel inside one.
pub fn unwrap_io(error: io::Error) -> Error {
    match error.kind() {
        io::ErrorKind::InvalidData => Error::Tampered,
        _ => Error::Io(error),
    }
}

impl<R: Read + Seek> Read for Decryptor<R> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if self.position >= self.len || out.is_empty() {
            return Ok(0);
        }
        let at = self.position + 8;
        self.load((at / CHUNK as u64) as u32).map_err(|error| match error {
            Error::Io(io) => io,
            _ => io::Error::new(io::ErrorKind::InvalidData, "integrity check failed"),
        })?;
        let offset = (at % CHUNK as u64) as usize;
        let available = &self.buffer[offset..];
        let count = available.len().min(out.len()).min((self.len - self.position) as usize);
        out[..count].copy_from_slice(&available[..count]);
        self.position += count as u64;
        Ok(count)
    }
}

impl<R: Read + Seek> Seek for Decryptor<R> {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let target = match to {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::End(n) => self.len.checked_add_signed(n),
            SeekFrom::Current(n) => self.position.checked_add_signed(n),
        };
        self.position = target.ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
        Ok(self.position)
    }
}

pub fn decrypt_bytes(keys: &Keys, kind: Kind, id: &str, data: &[u8]) -> Result<Vec<u8>> {
    Decryptor::open(keys, kind, id, io::Cursor::new(data))?.read_all()
}

pub mod b64 {
    use base64::{Engine, prelude::BASE64_STANDARD};
    use serde::{Deserialize, Deserializer, Serializer, de::Error};

    pub fn encode(bytes: &[u8]) -> String {
        BASE64_STANDARD.encode(bytes)
    }
    pub fn serialize<S: Serializer>(bytes: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&encode(bytes))
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        BASE64_STANDARD.decode(String::deserialize(d)?).map_err(D::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::LazyLock;

    const PASSWORD: &str = "walnut lantern orbit meadow";

    // Argon2 is slow on purpose, so tests that don't change the header share one.
    static VAULT: LazyLock<(VaultHeader, Keys, RecoveryKey)> =
        LazyLock::new(|| VaultHeader::create(PASSWORD, 1).unwrap());

    fn sample(len: usize) -> Vec<u8> {
        (0..len).map(|i| (i * 31 % 251) as u8).collect()
    }

    #[test]
    fn password_opens_the_vault_and_a_wrong_one_does_not() {
        let (header, keys, _) = &*VAULT;
        let header = VaultHeader::parse(&header.to_bytes()).unwrap();
        let opened = header.unlock_with_password(PASSWORD).unwrap();
        assert_eq!(opened.master().expose(), keys.master().expose());
        let wrong = header.unlock_with_password("walnut lantern orbit meadoW");
        assert!(matches!(wrong, Err(Error::WrongPassword)));
    }

    #[test]
    fn recovery_key_round_trips_and_opens_the_vault() {
        let (header, keys, recovery) = &*VAULT;
        let shown = recovery.display();
        assert_eq!(shown.len(), 64);
        let typed = shown.to_lowercase().replace('-', " ").replace('0', "o").replace('1', "l");
        let parsed = RecoveryKey::parse(&typed).unwrap();
        let opened = header.unlock_with_recovery(&parsed).unwrap();
        assert_eq!(opened.master().expose(), keys.master().expose());
        let other = header.unlock_with_recovery(&RecoveryKey::generate());
        assert!(matches!(other, Err(Error::WrongRecoveryKey)));
    }

    #[test]
    fn recovery_key_typos_are_caught() {
        let shown = VAULT.2.display();
        let flipped = if shown.starts_with('7') { "8" } else { "7" };
        let typo = format!("{flipped}{}", &shown[1..]);
        assert!(matches!(RecoveryKey::parse(&typo), Err(Error::MalformedRecoveryKey)));
        assert!(RecoveryKey::parse(&shown[..60]).is_err());
        assert!(RecoveryKey::parse("").is_err());
        assert!(RecoveryKey::parse(&"U".repeat(54)).is_err());
    }

    #[test]
    fn changing_the_password_keeps_the_master_key() {
        let (header, keys, recovery) = &*VAULT;
        let next = header.with_password(keys, "a quite different phrase 42").unwrap();
        assert_eq!(next.revision, header.revision + 1);
        assert!(next.unlock_with_password(PASSWORD).is_err());
        let opened = next.unlock_with_password("a quite different phrase 42").unwrap();
        assert_eq!(opened.master().expose(), keys.master().expose());
        assert!(next.unlock_with_recovery(recovery).is_ok());

        let (rotated, fresh) = next.with_new_recovery(keys);
        assert!(rotated.unlock_with_recovery(recovery).is_err());
        assert!(rotated.unlock_with_recovery(&fresh).is_ok());
    }

    #[test]
    fn a_tampered_header_is_rejected() {
        let (header, keys, recovery) = &*VAULT;
        let mut revised = header.clone();
        revised.revision += 1;
        assert!(matches!(revised.unlock_with_recovery(recovery), Err(Error::Tampered)));
        let mut dated = header.clone();
        dated.created_at += 1;
        assert!(dated.verify(keys).is_err());

        let mut weak = header.clone();
        weak.kdf.memory_kib = 8;
        assert!(matches!(weak.unlock_with_password(PASSWORD), Err(Error::Tampered)));
        let mut huge = header.clone();
        huge.kdf.memory_kib = u32::MAX;
        assert!(matches!(huge.unlock_with_password(PASSWORD), Err(Error::Tampered)));

        let mut json: serde_json::Value = serde_json::from_slice(&header.to_bytes()).unwrap();
        json["vault_id"] = "../../etc".into();
        assert!(VaultHeader::parse(json.to_string().as_bytes()).is_err());
        json["version"] = 2.into();
        let newer = VaultHeader::parse(json.to_string().as_bytes());
        assert!(matches!(newer, Err(Error::UnsupportedVersion)));
    }

    #[test]
    fn generated_passwords_are_long_varied_and_different() {
        let made = generate_password(20, true);
        assert_eq!(made.len(), 20);
        assert_ne!(*made, *generate_password(20, true));
        assert_eq!(password_strength(&made).0, 4);
        assert!(generate_password(12, false).chars().all(|c| c.is_ascii_alphanumeric()));
        assert_eq!(generate_password(1, true).len(), 8);
    }

    #[test]
    fn weak_passwords_are_refused() {
        for weak in ["", "password", "password123", "qwertyuiop", "snuggvault"] {
            assert!(require_strong(weak).is_err(), "{weak} should be refused");
        }
        assert!(require_strong(PASSWORD).is_ok());
    }

    #[test]
    fn streams_round_trip_at_every_boundary() {
        let keys = &VAULT.1;
        for len in [0, 1, 4087, 4088, 4089, CHUNK - 9, CHUNK - 8, CHUNK - 7, 2 * CHUNK + 5] {
            let plain = sample(len);
            let sealed = encrypt_bytes(keys, Kind::Object, "a", &plain).unwrap();
            let opened = decrypt_bytes(keys, Kind::Object, "a", &sealed).unwrap();
            assert!(opened == plain, "length {len}");
        }
    }

    #[test]
    fn random_access_matches_the_original() {
        let keys = &VAULT.1;
        let plain = sample(2 * CHUNK + 777);
        let sealed = encrypt_bytes(keys, Kind::Object, "a", &plain).unwrap();
        let mut reader = Decryptor::open(keys, Kind::Object, "a", io::Cursor::new(sealed)).unwrap();
        for at in [0, 5, CHUNK - 10, CHUNK, 2 * CHUNK + 700] {
            reader.seek(SeekFrom::Start(at as u64)).unwrap();
            let mut got = vec![0; 60];
            reader.read_exact(&mut got).unwrap();
            assert!(got == plain[at..at + 60], "offset {at}");
        }
    }

    #[test]
    fn every_kind_of_stream_tampering_is_detected() {
        let keys = &VAULT.1;
        let sealed = encrypt_bytes(keys, Kind::Object, "a", &sample(3 * CHUNK)).unwrap();
        let open = |data: &[u8]| decrypt_bytes(keys, Kind::Object, "a", data);
        assert!(open(&sealed).is_ok());

        for at in [0, 4, 10, 40, PREAMBLE + 3, sealed.len() - 1] {
            let mut bad = sealed.clone();
            bad[at] ^= 1;
            assert!(open(&bad).is_err(), "flipped byte {at}");
        }
        let stride = CHUNK + TAG;
        // Dropped tail, including exactly at a chunk boundary.
        assert!(open(&sealed[..PREAMBLE + stride]).is_err());
        assert!(open(&sealed[..sealed.len() - 1]).is_err());
        assert!(open(&sealed[..PREAMBLE]).is_err());
        assert!(open(&[]).is_err());
        // Swapped chunks.
        let mut swapped = sealed.clone();
        let (a, b) = swapped[PREAMBLE..].split_at_mut(stride);
        a.swap_with_slice(&mut b[..stride]);
        assert!(open(&swapped).is_err());
        // Appended data.
        assert!(open(&[sealed.clone(), vec![0; 40]].concat()).is_err());
        // Served under another name, kind or vault.
        assert!(decrypt_bytes(keys, Kind::Object, "b", &sealed).is_err());
        assert!(decrypt_bytes(keys, Kind::Snapshot, "a", &sealed).is_err());
        let other = Keys::new(SecretKey::generate(), "v");
        assert!(decrypt_bytes(&other, Kind::Object, "a", &sealed).is_err());
    }

    #[test]
    fn a_source_that_changes_size_is_refused() {
        let keys = &VAULT.1;
        let data = sample(5000);
        for claimed in [4999, 5001] {
            let result = encrypt(keys, Kind::Object, "a", claimed, &mut &data[..], &mut io::sink());
            assert!(result.is_err(), "claimed {claimed}");
        }
    }

    #[test]
    fn padding_hides_size_cheaply() {
        assert_eq!(padded(1), 4096);
        for len in [4097u64, 10_000, 1_000_000, 123_456_789, 5_000_000_000] {
            let p = padded(len);
            assert!(p >= len && (p as f64) < len as f64 * 1.12, "{len} -> {p}");
        }
        let a = encrypt_bytes(&VAULT.1, Kind::Object, "a", &sample(100_000)).unwrap();
        let b = encrypt_bytes(&VAULT.1, Kind::Object, "a", &sample(100_100)).unwrap();
        assert_eq!(a.len(), b.len());
    }

    #[test]
    fn debug_output_never_contains_key_material() {
        assert_eq!(format!("{:?}", SecretKey([7; 32])), "SecretKey(..)");
    }
}
