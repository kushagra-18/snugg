# Implementation plan

Where Snugg stands against its specification. **Done** means built and covered by
tests or a check that was actually run. **Untested** means built but never tried in
the setting it's for.

| Area | State |
| --- | --- |
| Vault format, encryption, recovery key, password change | Done |
| Local storage, import, export, trash, versions, search | Done |
| Folder import, cancelling, duplicates, bulk actions, filters | Done |
| Notes: Markdown, checklists, autosave, history | Done |
| Secrets: kinds, attachments, expiry, generator, clipboard clearing | Done |
| Previews: pictures with zoom, video, audio, text, Markdown | Done |
| Sync engine, conflicts, offline choices, activity | Done against a simulated Drive |
| Google sign-in and a real Google Drive | **Untested.** There's an opt-in test |
| Backups, restore, integrity check, recovery CLI | Done |
| Idle lock, sleep lock, macOS screen lock, lock on switching apps | Built. Idle lock tested; the rest **untested** |
| Touch ID | **Untested** |
| PDF preview in the packaged app | **Untested** |
| macOS app | Built and started on Apple silicon |
| Windows and Linux | **Untested.** CI and release workflows have never run |
| Signed updates | Built, off until keys exist. **Untested** |

## Left out on purpose

- **Languages.** The interface is in English only, so there's no language setting
  that would have one choice.
- **Master-key rotation.** It means re-encrypting and re-uploading everything
  safely across devices. `docs/CRYPTOGRAPHY.md` says what to do instead.
- **Windows Hello, Linux biometrics, and screen-lock detection there.** Not
  offered, rather than offered and unreliable.
- **Protection from rollback on a new device.** Not possible without something
  trusted outside the storage.
- **Other storage providers.** The `Remote` trait is ready for them. Backup
  folders already use it, so moving between providers is a copy.
- **Browser extensions, autofill, SSH agent, mobile apps, sharing.** Out of scope.

## A difference from the suggested structure

The specification suggests a crate each for crypto, storage, sync and Google Drive.
They're modules of one crate, `snugg-core`, because they are only used together and
change together. `snugg-cli` is separate because it is a separate program.

## Next

1. Run the opt-in Google test, then sync two real computers.
2. Run CI, and try the Windows and Linux builds by hand.
3. Ask for an outside review of `crypto.rs`, `store.rs` and `sync.rs`.
