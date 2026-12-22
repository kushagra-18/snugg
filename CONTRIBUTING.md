# Contributing

Bug reports and pull requests are welcome.

Before you open a pull request:

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm typecheck && pnpm test
```

- **Changes to the vault format** start in `docs/VAULT_FORMAT.md`, and need a version
  bump if older copies of Snugg couldn't read the result.
- **Changes to cryptography or sync** need a test that fails without them.
- **New commands** in `commands.rs` shouldn't hand the interface paths, keys or
  tokens.
- **Interface changes** use the tokens in `styles.css`. Include a screenshot in
  light and dark.
- **A real Google Drive** is tested only when you ask, with your own client:
  `SNUGG_TEST_CLIENT_ID`, `SNUGG_TEST_CLIENT_SECRET` and
  `SNUGG_TEST_REFRESH_TOKEN`, then
  `cargo test -p snugg-core real_google -- --ignored`. Never commit these.
- **New dependencies** need a license compatible with GPL-3.0 and a reason.
