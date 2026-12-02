//! `partycast-server doctor`: read-only diagnostics a host can paste into
//! an issue (ADR 0026). Each check passes, warns or fails with one plain
//! sentence and the fix; any failure makes the command exit 1. It never
//! prints a secret, and never writes to the data directory: run as root,
//! it reads the database as the data directory's owner.

mod checks;
mod local;
mod media;
pub mod outside;
pub mod report;
mod secrets;
#[cfg(unix)]
mod unix;

#[cfg(unix)]
use unix::{database, disk, permissions};

use std::path::Path;
use std::time::SystemTime;

use crate::Config;
use crate::config::Storage;
use crate::hosting::host::{Host, RealHost};
use crate::hosting::network::{Network, RealNetwork};
use report::{Finding, Report};

/// `doctor`'s flags.
#[derive(Debug, Clone, Default, clap::Args)]
pub struct DoctorArgs {
    /// Print JSON for scripts instead of text.
    #[arg(long)]
    pub json: bool,
    /// Skip the checks that reach the internet: the public address (STUN),
    /// DNS and available updates.
    #[arg(long)]
    pub offline: bool,
    /// Check only the database and print the finding as JSON. `doctor` runs
    /// itself this way as the data directory's owner.
    #[arg(long, hide = true)]
    pub database_only: bool,
}

/// Runs every check and prints the report. Returns whether none failed.
///
/// # Errors
/// Fails only if the report cannot be printed.
pub async fn run(config: Option<&Path>, args: &DoctorArgs) -> anyhow::Result<bool> {
    if args.database_only {
        let data_dir = Storage::load(config)?.data_dir;
        println!("{}", serde_json::to_string(&local::database(&data_dir))?);
        return Ok(true);
    }
    let mut report = gather(config, args, &RealHost, &RealNetwork).await;
    let data_dir = Storage::load(config).ok().map(|storage| storage.data_dir);
    report.redact(&secrets::collect(config, data_dir.as_deref()));
    if args.json {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        println!("{}", report.text());
    }
    Ok(!report.failed())
}

/// Every finding, for the configuration at `path`.
pub async fn gather(
    path: Option<&Path>,
    args: &DoctorArgs,
    host: &dyn Host,
    network: &dyn Network,
) -> Report {
    let mut report = Report::new();
    let config = match Config::load(path) {
        Ok(config) => {
            report.add(Finding::pass(
                "config",
                format!("{} is valid", describe(path)),
            ));
            Some(config)
        }
        Err(error) => {
            let fix = "correct the file; `partycast-server serve` refuses it too";
            report.add(Finding::fail("config", format!("{error:#}"), fix));
            None
        }
    };
    if let Ok(storage) = Storage::load(path) {
        storage_checks(&mut report, &storage, path, host);
    }
    if let Some(config) = config {
        config_checks(&mut report, &config, args, host, network).await;
    }
    report
}

fn describe(path: Option<&Path>) -> String {
    path.map_or_else(
        || "the PARTYCAST_* configuration".into(),
        |path| path.display().to_string(),
    )
}

fn storage_checks(report: &mut Report, storage: &Storage, path: Option<&Path>, host: &dyn Host) {
    let data_dir = &storage.data_dir;
    if !data_dir.is_dir() {
        let fix = "run install.sh, or create it owned by the service account with mode 0700";
        report.add(Finding::fail(
            "data",
            format!("{} does not exist", data_dir.display()),
            fix,
        ));
        return;
    }
    report.add(permissions(data_dir));
    report.add(database(data_dir, path, host));
    report.add(disk(data_dir));
    let passphrase =
        crate::archive::Passphrase::configured(storage.backup.passphrase_file.as_deref(), |name| {
            std::env::var(name).ok()
        });
    let has_passphrase = matches!(passphrase, Ok(Some(_)));
    report.add(local::backups(
        data_dir,
        &storage.backup,
        has_passphrase,
        SystemTime::now(),
    ));
    report.add(local::clock(host));
}

async fn config_checks(
    report: &mut Report,
    config: &Config,
    args: &DoctorArgs,
    host: &dyn Host,
    network: &dyn Network,
) {
    for finding in checks::certificate(config, crate::db::unix_time()) {
        report.add(finding);
    }
    let public = if args.offline {
        report.add(Finding::skip(
            "network",
            "--offline: the public address and DNS were not checked",
        ));
        None
    } else {
        let (findings, public) = checks::network(config, network);
        for finding in findings {
            report.add(finding);
        }
        public
    };
    for finding in checks::media(config, host, public) {
        report.add(finding);
    }
    report.add(if args.offline {
        Finding::skip("updates", "--offline")
    } else {
        checks::updates(config).await
    });
}

/// Owner-only modes are Unix's; elsewhere the data directory keeps its
/// folder's access rules, as `keys/` does.
#[cfg(not(unix))]
fn permissions(_data_dir: &Path) -> Finding {
    Finding::skip(
        "permissions",
        "file modes and owners are checked on Linux hosts only",
    )
}

#[cfg(not(unix))]
fn disk(_data_dir: &Path) -> Finding {
    Finding::skip("disk", "free space is measured on Linux hosts only")
}

/// Without a root account there is no one else to read the database as.
#[cfg(not(unix))]
fn database(data_dir: &Path, _path: Option<&Path>, _host: &dyn Host) -> Finding {
    local::database(data_dir)
}

#[cfg(test)]
mod tests;
