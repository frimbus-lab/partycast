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

/// The schema version this server writes: how many migrations it has.
pub fn schema_version() -> u32 {
    u32::try_from(MIGRATIONS.len()).unwrap_or(u32::MAX)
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
            "the database has schema version {applied}, newer than this server supports ({}); \
             upgrade partycast-server",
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

    #[cfg(unix)]
    fn mode(path: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[cfg(unix)]
    #[test]
    fn the_database_and_its_log_are_private_to_their_owner() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(dir.path()).unwrap();
        for name in ["partycast.db", "partycast.db-wal", "partycast.db-shm"] {
            assert_eq!(mode(&dir.path().join(name)), 0o600, "{name}");
        }
        drop(db);
    }

    #[cfg(unix)]
    #[test]
    fn an_existing_database_becomes_private_and_keeps_its_data() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        drop(Database::open(dir.path()).unwrap());
        let path = dir.path().join(FILE_NAME);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        let db = Database::open(dir.path()).unwrap();
        assert_eq!(mode(&path), 0o600);
        let version: u32 = db
            .connection
            .lock()
            .unwrap()
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(usize::try_from(version).unwrap(), MIGRATIONS.len());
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

    /// A database at schema `version`, as an older server left it, with `rows`.
    fn old_database(dir: &Path, version: usize, rows: &str) {
        let connection = Connection::open(dir.join(FILE_NAME)).unwrap();
        configure(&connection).unwrap();
        for migration in &MIGRATIONS[..version] {
            connection.execute_batch(migration).unwrap();
        }
        connection
            .pragma_update(None, "user_version", version)
            .unwrap();
        connection.execute_batch(rows).unwrap();
    }

    /// The voice migration rebuilds `channels`; rows that refer to channels
    /// must survive it, and foreign keys apply again afterwards.
    #[test]
    fn rebuilding_channels_keeps_their_messages() {
        let dir = tempfile::tempdir().unwrap();
        let rows = "INSERT INTO members (nickname, role, joined_at) VALUES ('Ana', 'owner', 1);
                    INSERT INTO messages (channel_id, author_id, content, created_at)
                        VALUES (1, 1, 'oi', 1);
                    INSERT INTO read_states VALUES (1, 1, 1);";
        old_database(dir.path(), 4, rows);
        let db = Database::open(dir.path()).unwrap();
        let connection = db.connection.lock().unwrap();
        let count = |table: &str| -> i64 {
            let query = format!("SELECT count(*) FROM {table}");
            connection.query_row(&query, [], |row| row.get(0)).unwrap()
        };
        assert_eq!((count("messages"), count("read_states")), (1, 1));
        let voice = "INSERT INTO channels (name, kind, position, created_at) VALUES ('Sala', 'voice', 1, 1)";
        connection.execute(voice, []).unwrap();
        let orphan = "INSERT INTO messages (channel_id, content, created_at) VALUES (99, 'x', 1)";
        assert!(connection.execute(orphan, []).is_err());
    }

    /// Servers upgrade from schema 5 with members and messages; they keep
    /// them, and members start without a picture.
    #[test]
    fn adding_profiles_keeps_members_and_gives_them_no_picture() {
        let dir = tempfile::tempdir().unwrap();
        let rows = "INSERT INTO members (nickname, role, joined_at) VALUES ('Ana', 'owner', 1);
                    INSERT INTO members (nickname, role, joined_at) VALUES ('Bia', 'member', 2);
                    INSERT INTO messages (channel_id, author_id, content, created_at)
                        VALUES (1, 2, 'oi', 3);";
        old_database(dir.path(), 5, rows);
        let db = Database::open(dir.path()).unwrap();
        let connection = db.connection.lock().unwrap();
        let avatars: Vec<Option<String>> = connection
            .prepare("SELECT avatar FROM members ORDER BY id")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(avatars, [None, None]);
        let messages: i64 = connection
            .query_row("SELECT count(*) FROM messages", [], |row| row.get(0))
            .unwrap();
        assert_eq!(messages, 1);
        let digest = "a".repeat(64);
        let other_kind = "INSERT INTO blobs (digest, kind, media_type, size, created_at) \
                          VALUES (?1, 'attachment', 'image/png', 1, 1)";
        assert!(connection.execute(other_kind, [&digest]).is_err());
        let unknown = "UPDATE members SET avatar = ?1 WHERE id = 1";
        assert!(connection.execute(unknown, [&digest]).is_err());
    }

    /// Opening an up-to-date database only reads it: a row that breaks a
    /// foreign key, written while they were off, does not stop the server.
    #[test]
    fn an_up_to_date_database_is_not_checked_again() {
        let dir = tempfile::tempdir().unwrap();
        drop(Database::open(dir.path()).unwrap());
        let connection = Connection::open(dir.path().join(FILE_NAME)).unwrap();
        connection
            .execute_batch(
                "PRAGMA foreign_keys = OFF;
                 INSERT INTO messages (channel_id, content, created_at) VALUES (99, 'x', 1);",
            )
            .unwrap();
        drop(connection);
        assert!(Database::open(dir.path()).is_ok());
    }
}
