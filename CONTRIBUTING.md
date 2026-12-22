# Contributing

Bug reports and pull requests are welcome.

Before you open a pull request:

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm typecheck && pnpm test
```

- **Changes to the vault format** start in `docs/FORMAT.md`, and need a version
  bump if older copies of Snugg couldn't read the result.
- **Changes to cryptography or sync** need a test that fails without them.
- **New commands** in `commands.rs` shouldn't hand the interface paths, keys or
  tokens.
- **Interface changes** use the tokens in `styles.css`. Include a screenshot in
  light and dark.
- **New dependencies** need a license compatible with GPL-3.0 and a reason.
