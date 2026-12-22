# Snugg vault format, version 1

This document is the contract. If the code and this file disagree, one of them
has a bug.

All integers are big-endian unless noted. `HKDF` is HKDF-SHA-256. `AEAD` is
XChaCha20-Poly1305 with a 24-byte nonce and a 16-byte tag. Random values come
from the operating system.

## Layout

The remote layout (Google Drive or a backup folder):

```text
Snugg/vaults/<vault-id>/
  vault.header
  objects/<object-id>.enc
  operations/<operation-id>.enc
  snapshots/<snapshot-id>.enc
```

On a device, `<app-data>/vaults/<vault-id>/` holds `vault.header`, `objects/`
and `index.db`, a SQLCipher database. `index.db` never leaves the device. For a
vault that syncs or has a backup, it can be rebuilt from the remote snapshots
and operations. For a vault that does neither, it is the only copy of the state.

Every id is 16 random bytes written as 32 lowercase hex characters. Ids carry
no information about content, order or time.

## Keys

```text
master password --Argon2id--> password key --+
                                             +--unwraps--> master key (32 random bytes)
recovery key -------HKDF----> recovery key --+                  |
                                                                +-HKDF "snugg/v1/database"
                                                                +-HKDF "snugg/v1/objects"
                                                                +-HKDF "snugg/v1/operations"
                                                                +-HKDF "snugg/v1/snapshots"
                                                                +-HKDF "snugg/v1/header-mac"
```

* The master key is random. It is not derived from the password, so changing
  the password rewrites only the header.
* Subkeys use the vault id as HKDF salt and the label as info.
* Argon2id defaults: 128 MiB, 3 passes, 1 lane, 16-byte salt. Readers reject
  parameters below 64 MiB / 2 passes, so a tampered header cannot weaken the
  derivation. They also reject anything above 1 GiB / 16 passes / 8 lanes, so
  it cannot exhaust the device.
* The password is used as its UTF-8 bytes. There is no Unicode normalisation.
* The recovery key is 32 random bytes in Crockford base32 with a two-character
  checksum, in groups of five. Case, spaces and dashes are ignored on input;
  `O` reads as `0`, and `I` and `L` read as `1`.

## vault.header

UTF-8 JSON, readable without a key because it is needed to derive one:

| Field | Meaning |
| --- | --- |
| `format` | `"snugg-vault"` |
| `version` | `1` |
| `vault_id` | 32 hex characters |
| `revision` | starts at 1, increases on every header change |
| `created_at` | Unix milliseconds |
| `kdf` | `{ algorithm, memory_kib, passes, lanes, salt }` |
| `password_slot` | master key wrapped by the password key: `{ nonce, data }` |
| `recovery_slot` | master key wrapped by the recovery key: `{ nonce, data }` |
| `mac` | HMAC-SHA-256 over every field above |

Binary values are standard base64. Slot associated data is
`snugg/v1/slot/<password|recovery>/<vault-id>`.

The MAC input is `snugg/v1/header`, then each field in table order as a UTF-8
string (numbers in decimal, binary values in base64), each prefixed by its
length as a `u32`. `kdf` contributes its five fields in the order shown, and a
slot contributes `nonce` then `data`. After unwrapping the master key, a reader
must verify the MAC before using it.

The vault name is not in the header. It lives in the encrypted state.

## Encrypted streams (`*.enc`)

Objects, operations and snapshots share one container.

```text
magic      4 bytes   "SNG1"
kind       1 byte    1 object, 2 operation, 3 snapshot
salt      32 bytes   random
prefix    19 bytes   random
chunks               ciphertext, 1 MiB of plaintext each plus a 16-byte tag
```

* File key: `HKDF(ikm = subkey for kind, salt = salt, info = "snugg/v1/file" || kind || id)`.
  The id is the 32-character name of the file, so a server cannot swap two files.
* Chunk nonce: `prefix || counter (u32) || last`, where `last` is 1 for the final
  chunk and 0 otherwise. Reordered, dropped, duplicated and truncated chunks all
  fail authentication. This is the STREAM construction.
* Plaintext: `length (u64) || content || zero padding`. Every chunk but the last
  holds exactly 1 MiB.
* The total is padded with Padmé, which hides the exact size and costs at most
  about 12%. Files under 4 KiB are padded to 4 KiB.

## State

A vault is a set of last-writer-wins registers. Each has an address
`(entity, field)`, a JSON value and a clock `(lamport, device-id)`. The larger
clock wins; ties on `lamport` are broken by comparing `device-id`. Merging is
therefore commutative, associative and idempotent, and the order in which
devices see files does not matter.

| Entity | Fields |
| --- | --- |
| `vault` | `name` |
| `collection:<id>` | `name`, `created_at`, `deleted` |
| `item:<id>` | `kind`, `name`, `mime`, `created_at`, `modified_at`, `favorite`, `tags`, `note`, `thumb`, `trashed_at`, `deleted`, `current`, `in:<collection-id>`, `v:<version-id>` |

* `v:<version-id>` is one immutable version of an item's content:
  `{ at, began, size, object }` for files, `{ at, began, size, body }` for notes
  and `{ at, began, size, secret }` for secrets. `current` names the version in use. When
  two devices edit the same note offline, both versions survive and one is
  current.
* `deleted: true` is permanent. Once seen, the item's other registers are
  dropped and later writes to it are ignored.
* Rapid saves replace one another: a save made within five minutes of `began`,
  on the same device, writes a new version and sets the previous one to `null`.
* The newest 20 versions of a note or secret are kept. Older ones become `null`.

An **operation** is `{ v: 1, device, lamport, sets: [[entity, field, value], …] }`.
All writes in an operation share its clock.

A **snapshot** is `{ v: 1, registers: [[entity, field, value, lamport, device], …], operations: [id, …] }`:
the whole state, plus the operations it includes. Those operations may then be
deleted from remote storage, because merging the snapshot has the same effect.

## Synchronisation order

1. Reconcile `vault.header`: verify the MAC, then the higher `revision` wins, with
   ties going to the larger `mac`, compared as bytes. A
   vault's first header is uploaded last, so a half-uploaded vault is never
   offered to another device.
2. Merge unseen snapshots, then unseen operations.
3. Upload objects, then the operations that mention them, so a reference never
   appears before its data.
4. When 64 or more operations are present, upload a snapshot, then delete the
   operations and older snapshots it covers.
5. Delete the objects of permanently deleted items.

## What storage can see

The number of files, their padded sizes, upload times, the vault id, the header's
creation time and the KDF parameters. It cannot see names, types, notes, tags,
thumbnails, collections, or which operation touched which object.

Storage can withhold files or serve old ones. A device that already holds newer
state keeps it, but a brand-new device cannot detect that it was given a stale
vault.
