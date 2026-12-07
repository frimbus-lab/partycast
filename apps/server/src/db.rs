//! SQLite storage: `partycast.db` in the data directory, migrated on open.
//!
//! One connection serves the whole server. A community's write rate is far
//! below what one SQLite connection sustains, and a single connection keeps
//! transactions simple. Queries run on Tokio's blocking pool.

use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{Context, bail};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};

const FILE_NAME: &str = "partycast.db";

/// Schema migrations, applied in order. Never edit one that has been released.
const MIGRATIONS: &[&str] = &[
    include_str!("migrations/0001_members.sql"),
    include_str!("migrations/0002_chat.sql"),
    include_str!("migrations/0003_audit.sql"),
    include_str!("migrations/0004_message_flags.sql"),
    include_str!("migrations/0005_voice_channels.sql"),
    include_str!("migrations/0006_profiles.sql"),
    include_str!("migrations/0007_moderation.sql"),
    include_str!("migrations/0008_welcome.sql"),
    include_str!("migrations/0009_attachments.sql"),
    include_str!("migrations/0010_server_secrets.sql"),
    include_str!("migrations/0011_devices.sql"),
    include_str!("migrations/0012_watch_links.sql"),
];

#[derive(Debug, Clone)]
pub struct Database {
    connection: Arc<Mutex<Connection>>,
}

impl Database {
    /// Opens or creates `<data_dir>/partycast.db` and applies pending migrations.
    /// A new data directory and the database are readable only by their owner.
    ///
    /// # Errors
    /// Fails if the file cannot be opened, a migration fails, or the database
    /// was written by a newer server.
    pub fn open(data_dir: &Path) -> anyhow::Result<Self> {
        crate::keys::create_private_dir(data_dir)
            .with_context(|| format!("cannot create {}", data_dir.display()))?;
        let path = data_dir.join(FILE_NAME);
        make_private(&path).with_context(|| format!("cannot create {}", path.display()))?;
        let mut connection =
            Connection::open(&path).with_context(|| format!("cannot open {}", path.display()))?;
        configure(&connection)?;
        migrate(&mut connection)?;
        Ok(Self {
            connection: Arc::new(Mutex::new(connection)),
        })
    }

    /// Like [`Database::open`], but never creates or migrates the database:
    /// for commands other than `serve`, which backs up before migrating.
    ///
    /// # Errors
    /// Fails if `<data_dir>/partycast.db` is missing or needs migrating, or
    /// as [`Database::open`].
    pub fn open_existing(data_dir: &Path) -> anyhow::Result<Self> {
        let path = data_dir.join(FILE_NAME);
        let Some(stored) = stored_schema_version(data_dir)? else {
            bail!("{} does not exist", path.display());
        };
        if stored < schema_version() {
            bail!(
                "{} has schema version {stored}, and this version of partycast-server migrates \
                 it to {}; start the server to migrate it (it backs up first), then run this again",
                path.display(),
                schema_version()
            );
        }
        Self::open(data_dir)
    }

    /// Runs `query` on the blocking pool with exclusive use of the connection.
    ///
    /// # Errors
    /// Returns the query's error, or an internal error if the task panicked.
    pub async fn call<T, E, F>(&self, query: F) -> Result<T, E>
    where
        F: FnOnce(&mut Connection) -> Result<T, E> + Send + 'static,
        T: Send + 'static,
        E: From<anyhow::Error> + Send + 'static,
    {
        let connection = Arc::clone(&self.connection);
        tokio::task::spawn_blocking(move || {
            // A panic mid-query leaves no transaction open (it rolls back on
            // drop), so the connection is still safe to use.
            let mut connection = connection.lock().unwrap_or_else(PoisonError::into_inner);
            query(&mut connection)
        })
        .await
        .context("database task failed")?
    }
}

/// The schema version this server writes: how many migrations it has.
pub fn schema_version() -> u32 {
    u32::try_from(MIGRATIONS.len()).unwrap_or(u32::MAX)
}

/// Whether opening the database in `data_dir` writes its schema: it does not
/// exist yet, or has an older schema version.
///
/// # Errors
/// Fails if the database exists but cannot be read.
pub fn needs_migrating(data_dir: &Path) -> anyhow::Result<bool> {
    Ok(stored_schema_version(data_dir)?.is_none_or(|stored| stored < schema_version()))
}

/// The schema version of `<data_dir>/partycast.db`, read without changing
/// it, or `None` when there is no database yet.
///
/// # Errors
/// Fails if the database exists but cannot be read, or is locked by an
/// import.
pub fn stored_schema_version(data_dir: &Path) -> anyhow::Result<Option<u32>> {
    let path = data_dir.join(FILE_NAME);
    if !path.try_exists()? {
        return Ok(None);
    }
    // Read-write without create, as a snapshot opens it: a read-only
    // connection to a WAL database fails where its index cannot be created.
    let flags =
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let connection = Connection::open_with_flags(&path, flags)
        .with_context(|| format!("cannot open {}", path.display()))?;
    connection.busy_timeout(Duration::from_secs(5))?;
    match connection.query_row("PRAGMA user_version", [], |row| row.get(0)) {
        Ok(version) => Ok(Some(version)),
        // An import holds the database exclusively until its data is in place.
        Err(error)
            if matches!(
                error.sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
            ) =>
        {
            bail!(
                "{} is locked, most likely because an import is running; try again once it has \
                 finished",
                path.display()
            )
        }
        Err(error) => Err(error).with_context(|| format!("cannot read {}", path.display())),
    }
}

/// Current Unix time in seconds, the unit of every stored timestamp.
pub fn unix_time() -> i64 {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX)
}

/// Creates the database file owner-only before SQLite opens it, and makes an
/// existing one owner-only. SQLite gives the write-ahead log and shared-memory
/// files the database file's mode, so they follow.
#[cfg(unix)]
fn make_private(path: &Path) -> std::io::Result<()> {
    use std::fs::{Permissions, set_permissions};
    use std::os::unix::fs::PermissionsExt;
    crate::keys::private_file_options()
        .create(true)
        .truncate(false)
        .open(path)?;
    set_permissions(path, Permissions::from_mode(0o600))
}

#[cfg(not(unix))]
fn make_private(_path: &Path) -> std::io::Result<()> {
    Ok(())
}

fn configure(connection: &Connection) -> anyhow::Result<()> {
    connection.busy_timeout(Duration::from_secs(5))?;
    let mode: String = connection.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;
    if !mode.eq_ignore_ascii_case("wal") {
        bail!("the database file system does not support WAL mode (got {mode})");
    }
    connection.execute_batch("PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;")?;
    Ok(())
}

/// Applies pending migrations in one transaction. Foreign keys are off while
/// they run, so a migration can rebuild a table (SQLite's procedure for
/// changes `ALTER TABLE` cannot make); they are checked before committing.
/// A database already up to date is only read, so opening one next to a
/// running server takes no write lock.
fn migrate(connection: &mut Connection) -> anyhow::Result<()> {
    if pending(connection)? == 0 {
        return Ok(());
    }
    connection.execute_batch("PRAGMA foreign_keys = OFF;")?;
    let migrated = apply_migrations(connection);
    connection.execute_batch("PRAGMA foreign_keys = ON;")?;
    migrated
}

/// How many migrations the database lacks.
///
/// # Errors
/// Fails when the database was written by a newer server.
fn pending(connection: &Connection) -> anyhow::Result<usize> {
    let applied: u32 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let applied = usize::try_from(applied)?;
    if applied > MIGRATIONS.len() {
        bail!(
            "the database has schema version {applied}, newer than this server supports ({}): \
             a newer partycast-server migrated it. Run that version, or restore the \
             `*-pre-migration-*` backup it wrote in the backup directory with this one; see \
             \"Rolling back\" in deploy/docker/README.md",
            MIGRATIONS.len()
        );
    }
    Ok(MIGRATIONS.len() - applied)
}

fn apply_migrations(connection: &mut Connection) -> anyhow::Result<()> {
    // Immediate: a second process (the CLI next to a running server) waits
    // instead of applying the same migration twice, and finds none pending.
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let applied = MIGRATIONS.len() - pending(&transaction)?;
    if applied == MIGRATIONS.len() {
        return Ok(());
    }
    for (index, migration) in MIGRATIONS.iter().enumerate().skip(applied) {
        transaction
            .execute_batch(migration)
            .with_context(|| format!("migration {} failed", index + 1))?;
    }
    let broken: Option<String> = transaction
        .query_row("PRAGMA foreign_key_check", [], |row| row.get(0))
        .optional()?;
    if let Some(table) = broken {
        bail!(
            "after migrations {} to {}, rows in {table} refer to missing rows",
            applied + 1,
            MIGRATIONS.len()
        );
    }
    transaction.pragma_update(None, "user_version", u32::try_from(MIGRATIONS.len())?)?;
    transaction.commit()?;
    Ok(())
}

#[cfg(test)]
mod test_support;
#[cfg(test)]
pub(crate) use test_support::{at_schema, in_memory};

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_devices;
