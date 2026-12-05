//! Backups: the export archive written into `backup.dir` on a schedule
//! inside `serve`, or once by `partycast-server backup`, with retention.

mod config;
pub mod pre_migration;
pub mod verify;

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use anyhow::Context;
use tokio::task::JoinHandle;

pub use config::{BackupConfig, Interval};

use crate::archive::{self, PASSPHRASE_ENV, PASSPHRASE_FILE_ENV, Passphrase};
use crate::db::unix_time;
use crate::keys::create_private_dir;

const PREFIX: &str = "partycast-";

/// Writes a backup of `data_dir` now, then deletes the oldest backups beyond
/// `backup.keep`. Returns the new file.
///
/// # Errors
/// Fails if the backup cannot be written. A failure to delete old backups is
/// only logged.
pub fn run_once(
    data_dir: &Path,
    config: &BackupConfig,
    passphrase: &Passphrase,
) -> anyhow::Result<PathBuf> {
    let dir = config.dir(data_dir);
    create_private_dir(&dir).with_context(|| format!("cannot create {}", dir.display()))?;
    remove_stale(&dir, |name| {
        name.starts_with(".partycast-") && name.ends_with(".partial")
    });
    remove_stale(data_dir, |name| name.starts_with(".snapshot-"));
    let path = dir.join(file_name(unix_time()));
    archive::export(data_dir, &path, passphrase)?;
    match prune(&dir, config.keep.get(), &path) {
        Ok(removed) => {
            for old in removed {
                tracing::info!(path = %old.display(), "deleted an old backup");
            }
        }
        Err(error) => tracing::warn!(dir = %dir.display(), %error, "cannot delete old backups"),
    }
    Ok(path)
}

/// Starts scheduled backups unless the interval is `off` or there is no
/// passphrase, which is logged as a warning.
pub fn start(
    data_dir: &Path,
    config: &BackupConfig,
    passphrase: Option<Passphrase>,
) -> Option<JoinHandle<()>> {
    start_observed(data_dir, config, passphrase, |_| {})
}

/// [`start`], telling `observe` how each scheduled backup went, so that a
/// test can wait for a backup rather than for the clock.
pub(crate) fn start_observed(
    data_dir: &Path,
    config: &BackupConfig,
    passphrase: Option<Passphrase>,
    mut observe: impl FnMut(&anyhow::Result<PathBuf>) + Send + 'static,
) -> Option<JoinHandle<()>> {
    let Some(interval) = config.interval.0 else {
        tracing::info!("scheduled backups are off (backup.interval = \"off\")");
        return None;
    };
    let Some(passphrase) = passphrase else {
        tracing::warn!(
            "scheduled backups are off: set {PASSPHRASE_ENV} or {PASSPHRASE_FILE_ENV} to the \
             passphrase that encrypts them"
        );
        return None;
    };
    let dir = config.dir(data_dir);
    tracing::info!(dir = %dir.display(), ?interval, keep = config.keep, "scheduled backups are on");
    let wait = interval.saturating_sub(since_newest(&dir).unwrap_or(interval));
    let (data_dir, config) = (data_dir.to_path_buf(), config.clone());
    Some(tokio::spawn(async move {
        tokio::time::sleep(wait).await;
        loop {
            let outcome = run_logged(&data_dir, &config, &passphrase).await;
            observe(&outcome);
            tokio::time::sleep(interval).await;
        }
    }))
}

/// Runs a backup on the blocking pool; a failure is logged and returned,
/// never raised, and the next attempt comes at the next interval.
async fn run_logged(
    data_dir: &Path,
    config: &BackupConfig,
    passphrase: &Passphrase,
) -> anyhow::Result<PathBuf> {
    let (data_dir, config, passphrase) = (data_dir.to_owned(), config.clone(), passphrase.clone());
    let task = tokio::task::spawn_blocking(move || run_once(&data_dir, &config, &passphrase));
    let outcome = task
        .await
        .unwrap_or_else(|error| Err(anyhow::anyhow!("the backup task failed: {error}")));
    match &outcome {
        Ok(path) => tracing::info!(path = %path.display(), "wrote a backup"),
        Err(error) => {
            tracing::error!(
                error = format!("{error:#}"),
                "backup failed; retrying at the next interval"
            );
        }
    }
    outcome
}

/// `partycast-<UTC time>.tar.zst.age`, which sorts by time.
pub fn file_name(unix_seconds: i64) -> String {
    format!("{PREFIX}{}.{}", utc_stamp(unix_seconds), archive::EXTENSION)
}

/// The backups in `dir`, oldest first. Other files are ignored.
///
/// # Errors
/// Fails if `dir` cannot be read.
pub fn list(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let mut found: Vec<PathBuf> = fs::read_dir(dir)?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_str().is_some_and(is_backup_name))
        .map(|entry| entry.path())
        .collect();
    found.sort();
    Ok(found)
}

/// Deletes the oldest backups in `dir` so that `keep` remain, counting
/// `written`, which is never deleted even if the clock went back. Returns
/// the deleted files.
///
/// # Errors
/// Fails if `dir` cannot be read or a backup cannot be deleted.
pub fn prune(dir: &Path, keep: u32, written: &Path) -> io::Result<Vec<PathBuf>> {
    remove_oldest(list(dir)?, keep, written)
}

/// Deletes the oldest of `found`, sorted oldest first, so that `keep`
/// remain, counting `written`, which is never deleted. Returns the deleted
/// files.
fn remove_oldest(found: Vec<PathBuf>, keep: u32, written: &Path) -> io::Result<Vec<PathBuf>> {
    let mut older: Vec<PathBuf> = found.into_iter().filter(|path| path != written).collect();
    let excess = older
        .len()
        .saturating_sub((keep as usize).saturating_sub(1));
    older.truncate(excess);
    for path in &older {
        fs::remove_file(path)?;
    }
    Ok(older)
}

/// How long an interrupted backup's temporary file must have been idle
/// before it is removed. A running backup writes to its files continually.
const STALE_AFTER: Duration = Duration::from_hours(1);

/// Removes files in `dir` whose names `matches` and that nobody has written
/// to for [`STALE_AFTER`]: the leftovers of a backup that was killed.
fn remove_stale(dir: &Path, matches: impl Fn(&str) -> bool) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let idle = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok());
        let name = entry.file_name();
        if !name.to_str().is_some_and(&matches) || idle.is_none_or(|idle| idle < STALE_AFTER) {
            continue;
        }
        let path = entry.path();
        match fs::remove_file(&path) {
            Ok(()) => tracing::info!(path = %path.display(), "removed a stale temporary file"),
            Err(error) => {
                tracing::warn!(path = %path.display(), %error, "cannot remove a stale temporary file");
            }
        }
    }
}

/// How long ago the newest backup in `dir` was written.
fn since_newest(dir: &Path) -> Option<Duration> {
    let newest = list(dir).ok()?.pop()?;
    let modified = fs::metadata(newest).ok()?.modified().ok()?;
    Some(
        SystemTime::now()
            .duration_since(modified)
            .unwrap_or_default(),
    )
}

fn is_backup_name(name: &str) -> bool {
    let stamp = name
        .strip_prefix(PREFIX)
        .and_then(|rest| rest.strip_suffix(archive::EXTENSION))
        .and_then(|rest| rest.strip_suffix('.'));
    stamp.is_some_and(|stamp| {
        stamp.len() == 16
            && stamp.bytes().enumerate().all(|(index, byte)| match index {
                8 => byte == b'T',
                15 => byte == b'Z',
                _ => byte.is_ascii_digit(),
            })
    })
}

/// `YYYYMMDDTHHMMSSZ` in UTC.
fn utc_stamp(unix_seconds: i64) -> String {
    let [year, month, day, hour, minute, second] = utc_parts(unix_seconds);
    format!("{year:04}{month:02}{day:02}T{hour:02}{minute:02}{second:02}Z")
}

/// Year, month, day, hour, minute and second in UTC.
pub(crate) fn utc_parts(unix_seconds: i64) -> [i64; 6] {
    let (days, seconds) = (
        unix_seconds.div_euclid(86_400),
        unix_seconds.rem_euclid(86_400),
    );
    let (year, month, day) = civil_from_days(days);
    [
        year,
        month,
        day,
        seconds / 3600,
        seconds % 3600 / 60,
        seconds % 60,
    ]
}

/// The proleptic Gregorian date `days` after 1970-01-01, by Howard
/// Hinnant's `civil_from_days`.
pub(crate) fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 {
        shifted_month + 3
    } else {
        shifted_month - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

#[cfg(test)]
mod tests;
