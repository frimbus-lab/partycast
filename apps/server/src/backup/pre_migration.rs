//! The backup taken before migrating the database (ADR 0015). An upgrade
//! that changes the schema cannot be undone by starting the older binary,
//! which refuses the newer schema; restoring this backup with it can.

use std::path::{Path, PathBuf};

use anyhow::Context;

use super::{BackupConfig, PREFIX, remove_oldest, utc_stamp};
use crate::archive::{self, PASSPHRASE_ENV, PASSPHRASE_FILE_ENV, Passphrase, ServerLock};
use crate::db::{self, unix_time};
use crate::keys::create_private_dir;

/// How many pre-migration backups to keep. They are rare, one per upgrade
/// that changes the schema, and apart from the scheduled ones.
pub const KEEP: u32 = 3;

const MARKER: &str = "-pre-migration-";

/// What happened before the database was opened.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// No migration is pending: a new server, or one already up to date
    /// (or newer, which opening the database refuses).
    NothingToMigrate,
    /// The data directory was backed up to this file.
    BackedUp(PathBuf),
    /// Migrations are pending, but without a passphrase there is no backup.
    NotBackedUp,
}

/// Before a migration, writes a backup of `data_dir` into the backup
/// directory when a passphrase is configured, and logs a warning when not.
/// Call it before [`db::Database::open`], which migrates.
///
/// # Errors
/// Fails if the database cannot be read or the backup cannot be written; the
/// database is then unchanged, and the server must not migrate it.
pub fn back_up_before_migrating(
    data_dir: &Path,
    config: &BackupConfig,
    passphrase: Option<&Passphrase>,
) -> anyhow::Result<Outcome> {
    let to = db::schema_version();
    let from = match db::stored_schema_version(data_dir)? {
        Some(from) if from > 0 && from < to => from,
        _ => return Ok(Outcome::NothingToMigrate),
    };
    let Some(passphrase) = passphrase else {
        tracing::warn!(
            from,
            to,
            "migrating the database without a backup: set {PASSPHRASE_ENV} or \
             {PASSPHRASE_FILE_ENV} so that upgrades can be rolled back"
        );
        return Ok(Outcome::NotBackedUp);
    };
    let dir = config.dir(data_dir);
    write_backup(data_dir, &dir, passphrase, from, to).map(Outcome::BackedUp)
}

/// Writes the backup of `data_dir` before migrating from schema `from` to
/// `to` into `dir`, then prunes older ones there.
fn write_backup(
    data_dir: &Path,
    dir: &Path,
    passphrase: &Passphrase,
    from: u32,
    to: u32,
) -> anyhow::Result<PathBuf> {
    create_private_dir(dir).with_context(|| format!("cannot create {}", dir.display()))?;
    let path = dir.join(file_name(unix_time(), from, to));
    tracing::info!(from, to, path = %path.display(), "backing up before migrating");
    archive::export(data_dir, &path, passphrase).with_context(|| {
        format!(
            "cannot back up before migrating the database from schema {from} to {to}, so it \
             was not migrated; fix the cause, or start the previous version"
        )
    })?;
    prune(dir, &path);
    Ok(path)
}

/// Opens the database in `data_dir` for the server, with the server's lock
/// on it. When it needs migrating, it takes that lock exclusively, so that
/// no other server uses the data meanwhile, and backs up first
/// ([`back_up_before_migrating`]).
///
/// # Errors
/// Fails, leaving the database unchanged, if another server or an import
/// uses `data_dir` while it needs migrating, or if that backup fails;
/// otherwise as [`archive::lock_for_server`] and [`db::Database::open`].
pub fn open_database(
    data_dir: &Path,
    config: &BackupConfig,
    passphrase: Option<&Passphrase>,
) -> anyhow::Result<(ServerLock, db::Database)> {
    create_private_dir(data_dir)
        .with_context(|| format!("cannot create {}", data_dir.display()))?;
    if !db::needs_migrating(data_dir)? {
        let lock = archive::lock_for_server(data_dir)?;
        return Ok((lock, db::Database::open(data_dir)?));
    }
    let lock = archive::lock_for_migration(data_dir)?;
    back_up_before_migrating(data_dir, config, passphrase)?;
    let database = db::Database::open(data_dir)?;
    Ok((lock.share(data_dir)?, database))
}

/// Deletes all but the newest [`KEEP`] pre-migration backups in `dir`,
/// never `written`. A failure is only logged.
fn prune(dir: &Path, written: &Path) {
    match list(dir).and_then(|found| remove_oldest(found, KEEP, written)) {
        Ok(removed) => {
            for old in removed {
                tracing::info!(path = %old.display(), "deleted an old pre-migration backup");
            }
        }
        Err(error) => tracing::warn!(%error, "cannot delete old pre-migration backups"),
    }
}

/// `partycast-<UTC time>-pre-migration-<from>-to-<to>.tar.zst.age`. Scheduled
/// backups' retention ignores it.
pub fn file_name(unix_seconds: i64, from: u32, to: u32) -> String {
    format!(
        "{PREFIX}{}{MARKER}{from}-to-{to}.{}",
        utc_stamp(unix_seconds),
        archive::EXTENSION
    )
}

/// The pre-migration backups in `dir`, oldest first.
pub(crate) fn list(dir: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)?
        .filter_map(Result::ok)
        .filter(|entry| {
            entry.file_name().to_str().is_some_and(|name| {
                name.starts_with(PREFIX)
                    && name.contains(MARKER)
                    && name.ends_with(archive::EXTENSION)
            })
        })
        .map(|entry| entry.path())
        .collect();
    found.sort();
    Ok(found)
}

#[cfg(test)]
mod tests;
