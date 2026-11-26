//! SQLite storage: `partycast.db` in the data directory, migrated on open.
//!
//! One connection serves the whole server. A community's write rate is far
//! below what one SQLite connection sustains, and a single connection keeps
//! transactions simple. Queries run on Tokio's blocking pool.

use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{Context, bail};
use rusqlite::{Connection, TransactionBehavior};

const FILE_NAME: &str = "partycast.db";

/// Schema migrations, applied in order. Never edit one that has been released.
const MIGRATIONS: &[&str] = &[
    include_str!("migrations/0001_members.sql"),
    include_str!("migrations/0002_chat.sql"),
    include_str!("migrations/0003_audit.sql"),
    include_str!("migrations/0004_message_flags.sql"),
];

#[derive(Debug, Clone)]
pub struct Database {
    connection: Arc<Mutex<Connection>>,
}

impl Database {
    /// Opens or creates `<data_dir>/partycast.db` and applies pending migrations.
    /// A new data directory is created readable only by its owner.
    ///
    /// # Errors
    /// Fails if the file cannot be opened, a migration fails, or the database
    /// was written by a newer server.
    pub fn open(data_dir: &Path) -> anyhow::Result<Self> {
        crate::keys::create_private_dir(data_dir)
            .with_context(|| format!("cannot create {}", data_dir.display()))?;
        let path = data_dir.join(FILE_NAME);
        let mut connection =
            Connection::open(&path).with_context(|| format!("cannot open {}", path.display()))?;
        configure(&connection)?;
        migrate(&mut connection)?;
        Ok(Self {
            connection: Arc::new(Mutex::new(connection)),
        })
    }

    /// Like [`Database::open`], but fails if the database does not exist yet.
    ///
    /// # Errors
    /// Fails if `<data_dir>/partycast.db` is missing, or as [`Database::open`].
    pub fn open_existing(data_dir: &Path) -> anyhow::Result<Self> {
        let path = data_dir.join(FILE_NAME);
        if !path.exists() {
            bail!("{} does not exist", path.display());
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

/// Current Unix time in seconds, the unit of every stored timestamp.
pub fn unix_time() -> i64 {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX)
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

fn migrate(connection: &mut Connection) -> anyhow::Result<()> {
    // Immediate: a second process (the CLI next to a running server) waits
    // instead of applying the same migration twice.
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let applied: u32 = transaction.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let applied = usize::try_from(applied)?;
    if applied > MIGRATIONS.len() {
        bail!(
            "the database has schema version {applied}, newer than this server supports ({}); \
             upgrade partycast-server",
            MIGRATIONS.len()
        );
    }
    for (index, migration) in MIGRATIONS.iter().enumerate().skip(applied) {
        transaction
            .execute_batch(migration)
            .with_context(|| format!("migration {} failed", index + 1))?;
    }
    transaction.pragma_update(None, "user_version", u32::try_from(MIGRATIONS.len())?)?;
    transaction.commit()?;
    Ok(())
}

#[cfg(test)]
mod test_support;
#[cfg(test)]
pub(crate) use test_support::in_memory;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reopening_keeps_data_and_schema() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(dir.path()).unwrap();
        let connection = db.connection.lock().unwrap();
        connection
            .execute(
                "INSERT INTO members (nickname, role, joined_at) VALUES ('Ana', 'owner', 1)",
                [],
            )
            .unwrap();
        drop(connection);
        drop(db);
        let db = Database::open(dir.path()).unwrap();
        let count: i64 = db
            .connection
            .lock()
            .unwrap()
            .query_row("SELECT count(*) FROM members", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn a_newer_schema_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        drop(Database::open(dir.path()).unwrap());
        let connection = Connection::open(dir.path().join("partycast.db")).unwrap();
        connection
            .pragma_update(
                None,
                "user_version",
                u32::try_from(MIGRATIONS.len() + 1).unwrap(),
            )
            .unwrap();
        drop(connection);
        let error = Database::open(dir.path()).unwrap_err();
        assert!(error.to_string().contains("newer"), "{error}");
    }
}
