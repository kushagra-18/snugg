//! A way into your vault that doesn't depend on the app. It never changes the
//! vault it reads and never uses the network.

use std::io::{BufRead, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use snugg_core::crypto::{RecoveryKey, VaultHeader};
use snugg_core::recovery::{self, Outcome, Recovered};
use snugg_core::{Error, Result};
use zeroize::Zeroizing;

const HELP: &str = "\
snugg-cli reads Snugg vaults without the app.

  snugg-cli inspect <path>              What's there. Needs no password.
  snugg-cli list <path>                 Every item, by name.
  snugg-cli verify <path>               Decrypt and check everything.
  snugg-cli extract <path> --to <dir>   Save decrypted copies of everything.

<path> is a backup, a copy of the Snugg folder from Drive, or the app's data
folder. It is never changed.

  --recovery-key     Unlock with the recovery key instead of the password.
  --vault <id>       Choose a vault when the path holds several.
  --stdin            Read the password or key from standard input.
";

#[derive(Default)]
struct Arguments {
    command: String,
    path: PathBuf,
    to: Option<PathBuf>,
    vault: Option<String>,
    recovery: bool,
    stdin: bool,
}

fn parse(given: impl Iterator<Item = String>) -> Option<Arguments> {
    let mut arguments = Arguments::default();
    let mut plain = Vec::new();
    let mut given = given;
    while let Some(argument) = given.next() {
        match argument.as_str() {
            "--to" => arguments.to = Some(given.next()?.into()),
            "--vault" => arguments.vault = Some(given.next()?),
            "--recovery-key" => arguments.recovery = true,
            "--stdin" => arguments.stdin = true,
            other if other.starts_with('-') => return None,
            _ => plain.push(argument),
        }
    }
    let [command, path] = <[String; 2]>::try_from(plain).ok()?;
    let known = matches!(command.as_str(), "inspect" | "list" | "verify" | "extract");
    if !known || (command == "extract") != arguments.to.is_some() {
        return None;
    }
    (arguments.command, arguments.path) = (command, path.into());
    Some(arguments)
}

fn ask(arguments: &Arguments) -> Result<Zeroizing<String>> {
    if arguments.stdin {
        let mut line = Zeroizing::new(String::new());
        std::io::stdin().lock().read_line(&mut line)?;
        return Ok(Zeroizing::new(line.trim_end_matches(['\r', '\n']).to_owned()));
    }
    let prompt = if arguments.recovery { "Recovery key: " } else { "Password: " };
    Ok(Zeroizing::new(rpassword::prompt_password(prompt)?))
}

fn choose(arguments: &Arguments) -> Result<(PathBuf, VaultHeader)> {
    let mut found = recovery::find(&arguments.path);
    if let Some(id) = &arguments.vault {
        found.retain(|f| f.1.vault_id == *id);
    }
    match found.len() {
        0 => Err(Error::invalid("There's no Snugg vault there.")),
        1 => Ok(found.remove(0)),
        _ => {
            let ids: Vec<_> = found.iter().map(|f| f.1.vault_id.as_str()).collect();
            Err(Error::invalid(format!(
                "There are several vaults there. Choose one with --vault:\n  {}",
                ids.join("\n  ")
            )))
        }
    }
}

fn unlock(arguments: &Arguments, workspace: &Path) -> Result<Recovered> {
    let (dir, header) = choose(arguments)?;
    let secret = ask(arguments)?;
    let keys = if arguments.recovery {
        header.unlock_with_recovery(&RecoveryKey::parse(&secret)?)?
    } else {
        header.unlock_with_password(&secret)?
    };
    Recovered::open(&dir, header, keys, workspace)
}

fn inspect(arguments: &Arguments) -> Result<()> {
    for (dir, header) in recovery::find(&arguments.path) {
        let (objects, operations, snapshots) = Recovered::count(&dir)?;
        println!("{}", dir.display());
        println!("  vault       {}", header.vault_id);
        println!("  format      version {}, revision {}", header.version, header.revision);
        println!(
            "  password    {} MiB, {} passes",
            header.kdf.memory_kib / 1024,
            header.kdf.passes
        );
        println!("  contents    {objects} files, {snapshots} snapshots, {operations} operations");
        let index = if dir.join("index.db").exists() { "yes (app folder)" } else { "no" };
        println!("  has index   {index}");
    }
    choose(&Arguments { path: arguments.path.clone(), ..Arguments::default() }).map_or_else(
        |error| if recovery::find(&arguments.path).is_empty() { Err(error) } else { Ok(()) },
        |_| Ok(()),
    )
}

fn progress(done: usize, total: usize) {
    if std::io::stderr().is_terminal() {
        eprint!("\r{} of {total}", done + 1);
        if done + 1 == total {
            eprintln!();
        }
        let _ = std::io::stderr().flush();
    }
}

/// Item names can come from anywhere, so they mustn't be able to drive the
/// terminal.
fn plain(name: &str) -> String {
    name.chars().filter(|c| !c.is_control()).collect()
}

fn report(outcome: &Outcome, verb: &str) -> bool {
    println!("{verb} {}.", outcome.done);
    for (name, problem) in &outcome.failed {
        println!("  {}: {problem}", plain(name));
    }
    outcome.failed.is_empty()
}

/// Returns whether everything was intact.
fn run(arguments: &Arguments) -> Result<bool> {
    if arguments.command == "inspect" {
        return inspect(arguments).map(|()| true);
    }
    let workspace = tempfile::tempdir()?;
    let recovered = unlock(arguments, workspace.path())?;
    if recovered.damaged_state > 0 {
        println!(
            "{} parts of the vault's record are damaged and were skipped.",
            recovered.damaged_state
        );
    }
    let whole = match arguments.command.as_str() {
        "list" => {
            println!("{}", plain(&recovered.vault.name()?));
            for item in recovered.items()? {
                let bin = if item.trashed_at.is_some() { "  (in the trash)" } else { "" };
                println!("  {:<7} {:>12}  {}{bin}", item.kind, item.size, plain(&item.name));
            }
            true
        }
        "verify" => report(&recovered.verify(&progress)?, "Files checked and intact:"),
        _ => {
            let to = arguments.to.as_deref().expect("checked when parsing");
            report(&recovered.extract(to, &progress)?, "Items saved, decrypted:")
        }
    };
    Ok(whole && recovered.damaged_state == 0)
}

fn main() -> ExitCode {
    let Some(arguments) = parse(std::env::args().skip(1)) else {
        eprint!("{HELP}");
        return ExitCode::from(2);
    };
    match run(&arguments) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(error) => {
            eprintln!("{error}");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn given(line: &str) -> Option<Arguments> {
        parse(line.split(' ').map(str::to_owned))
    }

    #[test]
    fn arguments() {
        assert!(given("list /x --recovery-key").unwrap().recovery);
        assert_eq!(given("extract /x --to /y").unwrap().to.unwrap(), Path::new("/y"));
        for bad in ["", "list", "extract /x", "list /x --to /y", "erase /x", "list /x --force"] {
            assert!(given(bad).is_none(), "{bad}");
        }
    }
}
