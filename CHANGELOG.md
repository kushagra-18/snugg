# Changelog

## 0.3.2

- Google Drive is the first thing in the sidebar. It shows what sync is doing, and
  opens a window of its own instead of a tab in Settings.
- New vaults suggest Google Drive first. Keeping one on this computer only is still
  a choice.
- Connecting Google Drive is a normal sign-in. You no longer need to make your own
  Google client, though you still can.
- Your computer asks about the keychain far less. Snugg looks without reading where
  it can, and reads your Google sign-in at most once each time it runs.
- Help, privacy and terms are linked from About, and privacy from the Drive sign-in.

## 0.3.0

- Search forgives typing mistakes, missing accents and missing spaces, shows why
  something matched, and can widen to the whole vault. Enter opens the first result.
- A new look: a colour for every kind of thing, secrets as cards, notes that look
  like notes, and a meadow behind the lock screen.
- The sidebar can be hidden, and slides over the page in narrow windows. The window
  can now be half as wide.
- The recovery key can be downloaded as a text file, not only copied.
- Nib wakes up for a moment when clicked.
- A bar with actions when several things are selected.
- Text sizes that suit Windows and Linux, a window frame that follows the theme, and
  support for Windows contrast themes.

## 0.2.0

- Edits made on two devices at once are noticed, kept and yours to choose between.
- An animated tour on first start, and again from About.
- Notes render Markdown, with checklists you can tick.
- More kinds of secret, expiry dates with reminders, attached files and a password
  generator.
- Keep chosen items and collections on this computer, and free up the rest.
- Sync follows Drive's change feed, backs off when it fails, can be paused, and
  shows what it did.
- Lock on sleep, with the screen on macOS, and when switching apps.
- Filters, folder import, stopping an import, duplicating, zoom and full screen.
- Check every file for damage.
- `snugg-cli` reads, checks and recovers vaults without the app.
- A macOS menu bar.

## 0.1.0

The first version: encrypted vaults, files, notes, secrets, search, backups and
sync through Google Drive.
