<p align="center"><img src="src-tauri/icons/icon.svg" width="150" alt=""></p>

# Snugg

Snugg is an encrypted vault for the files, photos, notes and secrets you'd
rather keep to yourself. It runs on macOS, Windows and Linux.

Everything is encrypted on your computer, then kept in step on your other
computers through your own Google Drive. Google only ever holds sealed files.
There is no Snugg server, no account and no telemetry in the app.

**[Download it or try it at snugg.site](https://snugg.site)**

## Status

Version 0.3, and not independently audited. Keep another copy of anything you
can't afford to lose. Sync with a real Google account, Windows and Linux haven't
been tried yet. [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) has the details.

## What it does

- Stores files of any type, Markdown notes and checklists, and secrets such as
  logins, API keys, bank cards and recovery codes.
- Syncs between your Mac, Windows and Linux computers through Google Drive. It's
  the first thing in the sidebar.
- Works fully offline too. Google Drive is optional.
- Previews images, video, audio, PDFs and text without writing decrypted copies
  to disk.
- Organises with collections, tags, favorites and search that forgives typos.
- Keeps earlier versions of notes and secrets, and asks you when two devices
  changed the same one.
- Makes encrypted backups to any folder, and opens vaults from them.
- Locks itself when idle or asleep, and clears copied secrets from the clipboard.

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

Official downloads can sign in to Google Drive as they are. To sync from a build
of your own, you need a Google OAuth client. See
[docs/GOOGLE_DRIVE_SETUP.md](docs/GOOGLE_DRIVE_SETUP.md).

To work on the interface alone, run `pnpm dev` and open
<http://localhost:1420>. In a browser it uses a pretend vault. Add `?welcome`,
`?tour`, `?locked`, `?empty`, `?many` or `?theme=dark` to see other states.

```sh
cargo test --workspace
pnpm test
```

`pnpm site` serves the landing page on <http://localhost:7777>, and
`pnpm site:build` writes it to `dist-site`. Run `pnpm site:downloads` first to fetch
the installers it offers. Set `VITE_REPOSITORY` to the public address of the code to
show a source link.

Set `SNUGG_DATA_DIR` to keep a development build away from your real vaults.

## Read more

- [Threat model](docs/THREAT_MODEL.md), including what Snugg does not protect against
- [Cryptography](docs/CRYPTOGRAPHY.md), [vault format](docs/VAULT_FORMAT.md) and
  [sync protocol](docs/SYNC_PROTOCOL.md)
- [Privacy](docs/PRIVACY.md)
- [Recovering a vault without the app](docs/RECOVERY.md)
- [Architecture](docs/ARCHITECTURE.md), [contributing](CONTRIBUTING.md) and
  [releasing](docs/RELEASING.md)
- [Google Drive setup](docs/GOOGLE_DRIVE_SETUP.md)

## License

Snugg is free, open-source software under the [GNU General Public License,
version 3](LICENSE) or any later version. In short:

- **Use it for anything**, at home or at work, for free.
- **Read, change and share it.** You can also charge for copies.
- **Pass on the same freedom.** If you give anyone Snugg, or something built from
  its code, they must get the source too, under this same license. Nobody can
  turn it into a closed product.
- **There's no warranty.** It comes as it is.

That's a summary, and the [license](LICENSE) is what counts. It covers the code,
not the name: please don't present your own version as the official Snugg.

Copyright © 2026 the Snugg contributors.

Google Drive is a trademark of Google LLC. Snugg isn't made or endorsed by Google.
