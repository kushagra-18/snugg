# Threat model

What Snugg tries to protect, how, and where that stops. It has not been
independently audited.

## What is protected

| Someone who has… | Can learn | Cannot learn |
| --- | --- | --- |
| Your Google Drive, or Google itself | How many files there are, their padded sizes, when they changed, the vault id and its creation date | Names, types, contents, notes, tags, thumbnails, collections |
| Your computer while Snugg is locked | The same, plus the names of your vaults | Everything inside them |
| The ability to alter your Drive | As above | They can delete files or serve old ones. Altered files are detected and refused. |

Guessing the password is the way in, so each guess costs 128 MiB of memory
through Argon2id, and weak passwords are refused.

## What is not protected

- **A compromised computer.** Malware running as you can read the screen, the
  keyboard and Snugg's memory while a vault is open.
- **Memory.** Keys are wiped when a vault locks. Decrypted text and pictures
  also pass through the webview, the allocator and possibly swap, which Snugg
  can't wipe reliably. Locking reloads the page to drop what the webview holds.
- **Copies you export.** They're ordinary files. So are the originals of
  anything you import: Snugg never deletes them.
- **A stale Drive on a new device.** A device that has synced before ignores
  older data. A brand-new one can't tell that it was handed an old vault.
- **A leaked master key.** Changing the password rewraps the same master key.
  If someone already has the old password *and* an old copy of the vault header,
  make a new vault and move your things into it.
- **Clipboard managers.** Snugg asks them not to record secrets. Not all listen.
- **Weak passwords.** Snugg refuses the worst ones. It can't know that yours is
  written on your monitor or used elsewhere.
- **Screenshots, screen sharing and people behind you.** What's on screen can be
  seen.
- **Deleted data.** “Delete forever” removes Snugg's copies. Disks, snapshots,
  system backups and Google may keep old blocks for a while. It isn't a secure
  erase.
- **Losing both the password and the recovery key.** Nobody can help, by design.

## Choices worth knowing about

- **Touch ID** decides whether Snugg asks the macOS keychain for the vault's
  key. The keychain protects that key at rest, but the fingerprint check is made
  by Snugg and isn't enforced by the keychain itself. Other software running as
  you might persuade the keychain to release it. Leave Touch ID off if that
  matters to you. The password and recovery key never depend on it.
- **After a password change**, the old password still opens the vault on other
  devices until they next sync, and still opens old backups.
- **If two devices change the password while offline**, one change wins on every
  device. The recovery key set by the winning device wins with it.
- **The interface** has no access to files, the network, tokens or keys. It
  receives only what it shows. File dialogs, dropped files and the clipboard are
  handled in Rust, and concealed values are sent only when you reveal or edit
  them. HTML and XML files are only ever shown as plain text.
- **Google access** is limited to files Snugg created. The refresh token is kept
  in the system's credential store.
- **Locking** happens when idle, when the computer sleeps, and on request. On
  macOS it also follows the screen lock. On Windows and Linux Snugg doesn't see
  the screen lock yet, so the idle timer covers it.
- **Links in notes** open in your browser only when clicked, and only `http`,
  `https` and `mailto`. Notes never load pictures from the internet or run HTML.
