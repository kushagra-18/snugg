# Architecture

```text
src/                  React interface
  lib/api.ts          every call the interface can make
  lib/store.ts        state and actions
  screens/Film.tsx    the tour, drawn as a function of time
  lib/mock.ts         pretend backend for browsers, never bundled
site/                 the landing page, not part of the app
src-tauri/            desktop shell
  commands.rs         the IPC boundary
  protocol.rs         snugg:// serves decrypted previews
  state.rs            the open vault, sync loop, auto-lock, clipboard
  device.rs           credential store, Touch ID, screen lock
  menu.rs             the macOS menu bar
crates/snugg-core/    everything else, with no dependency on Tauri
  crypto.rs           keys, vault header, encrypted streams
  store.rs            SQLCipher database and register merging
  vault.rs            an unlocked vault: items, import, export
  sync.rs             synchronisation, backup and restore
  remote.rs           the Remote trait and the folder remote
  drive.rs, oauth.rs  the Google Drive remote and sign-in
  library.rs          vaults on this device, and preferences
  recovery.rs         reading a vault without the app
  search.rs           typo-tolerant matching, ranking and highlights
crates/snugg-cli/     the recovery tool
```

## Rules

- Keys, tokens and file paths don't cross into the interface.
- Nothing decrypted is written to disk unless someone exports it.
- A remote sees only ciphertext and random names.
- An object is uploaded before anything that mentions it.
- A file is written under a temporary name, synced, checked and then renamed.

## State

Every change is a set of register writes with a Lamport clock. The `items` table
is derived from the registers and can always be rebuilt from them. Merging is the
same whether changes arrive as single operations or as a snapshot, which is why
sync, backup and opening a vault on a new device share most of their code.

## Adding a storage provider

Implement `Remote` in `remote.rs`: list, read and write the header, upload,
download and delete. `sync.rs` needs nothing else. Run it through the tests in
`sync.rs`, which use the folder remote. If the provider can say what changed, also
implement `list_from`.

## Locking

Locking marks the vault closed, drops the last reference (which wipes the keys),
clears a secret we put on the clipboard, and tells the interface. The interface
empties its state and reloads the page, because the webview caches decoded
images in memory.
