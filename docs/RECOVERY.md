# Getting your things back without the app

`snugg-cli` reads vaults on its own. It never changes the vault it reads and never
uses the network.

```sh
cargo build --release -p snugg-cli
```

```sh
snugg-cli inspect <path>              # what's there, no password needed
snugg-cli list <path>                 # every item by name
snugg-cli verify <path>               # decrypt and check everything
snugg-cli extract <path> --to <dir>   # save decrypted copies
```

`<path>` can be a backup folder, a copy of the `Snugg` folder downloaded from
Drive, or the app's data folder. Add `--recovery-key` to use that instead of the
password, and `--vault <id>` if there are several.

`extract` writes a folder per collection. Notes become `.md` and secrets `.txt`, in
the clear, so choose where they go with care. A damaged file is reported and the
rest still come out. The exit code is 0 if everything was intact, 1 if something
was damaged and 2 if the command couldn't run.
