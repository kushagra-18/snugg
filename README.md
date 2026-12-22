<p align="center"><img src="src-tauri/icons/icon.svg" width="150" alt=""></p>

# Snugg

**Your little safe. Everywhere.**

Snugg is an encrypted vault for the files, photos, notes and secrets you'd
rather keep to yourself. It runs on macOS, Windows and Linux.

Everything is encrypted on your computer. If you want your vault on more than
one, Snugg syncs it through your own Google Drive. There is no Snugg server, no
account and no telemetry, because there is nothing for them to talk to.

*Your data. Your cloud. Your keys.*

## Status

Version 0.1, and not independently audited. Keep another copy of anything you
can't afford to lose.

## What it does

- Stores files of any type, Markdown notes, and secrets such as logins, API
  keys, SSH keys and cards.
- Works fully offline. Google Drive is optional and can be added later.
- Previews images, video, audio, PDFs and text without writing decrypted copies
  to disk.
- Organises with collections, tags, favorites and search.
- Keeps earlier versions of notes and secrets.
- Makes encrypted backups to any folder, and opens vaults from them.
- Locks itself when idle and clears copied secrets from the clipboard.

If you lose both your password and your recovery key, nobody can open your
vault, including the people who wrote Snugg.

## Build it

You need [Rust](https://rustup.rs), Node 22 or later, pnpm, and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your
system. The first build compiles OpenSSL and SQLCipher, so it takes a while.

```sh
pnpm install
pnpm tauri dev      # run it
pnpm tauri build    # package it
```

To sync with Google Drive you need a Google OAuth client. See
[docs/GOOGLE_DRIVE.md](docs/GOOGLE_DRIVE.md).

To work on the interface alone, run `pnpm dev` and open
<http://localhost:1420>. In a browser it uses a pretend vault. Add `?welcome`,
`?locked`, `?empty`, `?many` or `?theme=dark` to see other states.

```sh
cargo test --workspace
pnpm test
```

Set `SNUGG_DATA_DIR` to keep a development build away from your real vaults.

## Read more

- [Vault format](docs/FORMAT.md)
- [Security model](SECURITY.md), including what Snugg does not protect against
- [Architecture](docs/ARCHITECTURE.md)
- [Google Drive setup](docs/GOOGLE_DRIVE.md)

## License

[GPL-3.0-or-later](LICENSE)
