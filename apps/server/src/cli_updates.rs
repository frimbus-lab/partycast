//! `update-check` and `self-update`: the operator's view of updates.

use std::fmt::Display;
use std::io::Write;

use anyhow::bail;
use partycast_server::updates::self_update::{self, Outcome};
use partycast_server::updates::{GitHub, ReleaseSource, github, version};
use semver::Version;

/// Prints this version and the newest stable release.
pub async fn check(out: &mut dyn Write) -> anyhow::Result<()> {
    let current = version::current();
    writeln!(out, "partycast-server {current}")?;
    let latest = GitHub::new()?.latest().await?;
    let Some(latest) = latest else {
        writeln!(out, "No stable release is published yet.")?;
        return Ok(());
    };
    if version::is_update(&current, &latest) {
        writeln!(
            out,
            "Version {latest} is available: {}",
            github::notes_url(&latest)
        )?;
        writeln!(out, "How to update: {}", github::UPDATE_GUIDE)?;
    } else {
        writeln!(out, "This is the newest stable release ({latest}).")?;
    }
    Ok(())
}

/// Replaces this executable with the newest release, where that is safe.
pub async fn self_update(out: &mut dyn Write) -> anyhow::Result<()> {
    let in_container = self_update::in_container(std::path::Path::exists, |name| {
        std::env::var_os(name).is_some()
    });
    if let Some(reason) = self_update::refusal(in_container, self_update::RELEASE_BUILD) {
        bail!(reason);
    }
    let executable = std::env::current_exe()?;
    let github = GitHub::new()?;
    let releases = self_update::github_releases(&github);
    let arch = std::env::consts::ARCH;
    let outcome = self_update::run(&releases, &version::current(), arch, &executable).await?;
    report(out, &outcome)
}

/// Goes back to the previous release after the operator confirms.
#[cfg(unix)]
pub fn rollback(config: Option<&std::path::Path>, yes: bool) -> anyhow::Result<()> {
    use partycast_server::config::Storage;
    use partycast_server::updates::rollback;
    let in_container = self_update::in_container(std::path::Path::exists, |name| {
        std::env::var_os(name).is_some()
    });
    if let Some(reason) = self_update::refusal(in_container, self_update::RELEASE_BUILD) {
        bail!(reason.replace("self-update", "rollback"));
    }
    let storage = Storage::load(config)?;
    let plan = rollback::plan(
        &std::env::current_exe()?,
        &storage.backup.dir(&storage.data_dir),
    )?;
    println!("{}", plan.describe());
    if !yes && !confirm()? {
        println!("Nothing was changed.");
        return Ok(());
    }
    // A restore refuses while the server runs: its import locks the data.
    plan.execute(
        &storage.data_dir,
        config,
        storage.backup.passphrase_file.as_deref(),
    )?;
    println!(
        "Rolled back to {}. Start the server: systemctl start partycast-server",
        plan.to
    );
    Ok(())
}

/// Rolling back swaps a Linux host's release binary and restores its data
/// as the service account, which only a Linux host has.
#[cfg(not(unix))]
pub fn rollback(_config: Option<&std::path::Path>, _yes: bool) -> anyhow::Result<()> {
    bail!(
        "rollback restores a Linux host's previous release; run it on that host, or roll a \
         container back by deploying the previous image tag"
    )
}

#[cfg(unix)]
fn confirm() -> anyhow::Result<bool> {
    use std::io::BufRead;
    print!("Roll back? [y/N]: ");
    std::io::stdout().flush()?;
    let mut answer = String::new();
    std::io::stdin().lock().read_line(&mut answer)?;
    Ok(matches!(answer.trim(), "y" | "yes"))
}

/// Tells the operator what `self-update` did and what to do next.
fn report(out: &mut dyn Write, outcome: &Outcome) -> anyhow::Result<()> {
    let message = match outcome {
        Outcome::UpToDate { current } => {
            format!("partycast-server {current} is the newest stable release.")
        }
        Outcome::AwaitingRestart {
            running,
            installed,
            path,
        } => format!(
            "{} is already {installed}, but the running server is still {running}: restart it, \
             for example with `systemctl restart partycast-server`, then run self-update again \
             for any newer release.",
            path.display()
        ),
        Outcome::Replaced {
            from,
            to,
            path,
            previous,
        } => {
            let (path, previous) = (path.display(), previous.display());
            let next = next_steps(from, &path);
            format!("Replaced {path} ({from}) with {to}; {from} is kept as {previous}.\n{next}")
        }
    };
    writeln!(out, "{message}")?;
    Ok(())
}

/// After replacing `path`, which ran `from`:
/// restart, verify provenance, or go back.
fn next_steps(from: &Version, path: &impl Display) -> String {
    format!(
        "The running server is still {from}: restart it now, for example with \
         `systemctl restart partycast-server`. A database migration backs up first when \
         backups have a passphrase.\n\
         To check that GitHub's release workflow built it: \
         gh attestation verify {path} --repo {repository}\n\
         To go back: stop the server and run `partycast-server rollback`, which also restores \
         the backup taken before a migration ({rollback})",
        repository = github::REPOSITORY_SLUG,
        rollback = github::ROLLBACK_GUIDE,
    )
}
