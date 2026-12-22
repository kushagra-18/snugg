# Cryptography

Snugg combines well-known primitives from maintained Rust crates. It has not been
independently audited. The byte-level layout is in
[VAULT_FORMAT.md](VAULT_FORMAT.md).

| Purpose | Choice |
| --- | --- |
| Password to key | Argon2id, 128 MiB, 3 passes |
| Everything encrypted | XChaCha20-Poly1305 |
| Files | STREAM construction, 1 MiB chunks |
| Separate keys from one | HKDF-SHA-256 |
| Header integrity | HMAC-SHA-256 |
| Local database | SQLCipher, with a raw key |
| Randomness | the operating system |

## How a vault opens

A random 256-bit **master key** protects the vault. It's stored in the header
twice: wrapped by a key made from your password, and by one made from your
recovery key. Either opens the vault. Separate keys for the database, files,
operations, snapshots and header are derived from it, so none is used for two
jobs.

## Why these

- **Argon2id** makes each guess cost memory as well as time. Limits in the reader
  stop a tampered header from asking for a weak or enormous setting.
- **XChaCha20-Poly1305** has nonces long enough to pick at random, and is fast
  without special hardware.
- **STREAM** lets large files be read in pieces while still detecting pieces that
  were changed, moved, repeated or cut off. Nothing is shown before its chunk is
  authenticated.
- **The file's name is part of its key**, so storage can't swap two files.
- **Padmé padding** hides exact sizes for about 12% extra at most.

## Changing the password is not changing the key

A new password rewraps the **same** master key. It's quick, and nothing is
re-encrypted. The old password still opens old copies of the header: in old
backups, on devices that haven't synced, and in anything someone copied earlier.

Snugg can't rotate the master key. If you believe someone has your password *and*
a copy of your vault, make a new vault and move your things into it. Replacing the
recovery key works the same way and has the same limit.

## Generated passwords

Characters are drawn from the system's random source with rejection sampling, so
each is equally likely. A result that lacks one of the chosen kinds is thrown away
and drawn again. Look-alikes such as `0` and `O` are left out.

## In memory

Keys are wiped when dropped. Decrypted text and pictures also pass through the
webview and the system allocator, which Snugg can't wipe reliably.
