# Releasing

1. Update the version in `package.json` and `Cargo.toml`,
   and write `CHANGELOG.md`.
2. Push a tag such as `v0.3.0`.
3. The Release workflow builds installers for macOS (Apple silicon and Intel),
   Windows x64 and Linux x64, adds `SHA256SUMS.txt`, and leaves a **draft**.
4. Try the installers, then publish the draft.

## Landing page downloads

`pnpm site:downloads` copies the newest release's installers, drafts included,
into `site/public/downloads` and describes them in `site/downloads.json`. Commit
the second; Git ignores the first. It needs the `gh` command, signed in.

Every push to `main` puts the page on Cloudflare at snugg.site, once the interface
tests pass. `pnpm site:deploy` does the same by hand, and needs the `cf` command,
signed in. The public page links to the installers on GitHub, so publish a release
before pushing its `site/downloads.json`.

## Repository secrets

All optional. Never commit any of them.

| Secret | Effect |
| --- | --- |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Pushes to `main` update the landing page |
| `SNUGG_GOOGLE_CLIENT_ID`, `SNUGG_GOOGLE_CLIENT_SECRET` | People can connect Drive without making their own client |
| `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | With the variable `SNUGG_UPDATE_KEY`, turns on signed updates |
| `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | Signs and notarises macOS builds |

## Signed updates

```sh
pnpm tauri signer generate -w ~/.tauri/snugg.key
```

Put the private key and its password in the secrets above, and the public key in a
repository **variable** called `SNUGG_UPDATE_KEY`. Keep the private key somewhere
safe: without it, installed copies can't be updated. Builds without a key have no
updater at all and say nothing about updates. Snugg only looks for one when asked.

## Unsigned builds

Say so in the release notes. macOS will refuse to open an unsigned download until
the person allows it in System Settings, under Privacy & Security, and Windows
shows a SmartScreen warning. Update signatures and checksums don't change that:
they show that a file wasn't altered, not who made it. Signing for Windows isn't
set up in the workflow; Tauri's guide covers the options.
