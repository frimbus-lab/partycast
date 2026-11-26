//! Keeps a server and an import, or two imports, off the same data directory.
//!
//! `serve` holds a shared lock on `<data_dir>/.partycast.lock` while it runs,
//! and `import` an exclusive one from its first check until its data is in
//! place. As a second check, `import` takes an exclusive SQLite lock on
//! `partycast.db`: in WAL mode every open connection holds a shared lock on
//! the database, so this also fails while an older server, or a command such
//! as `invite`, has the database open.

use std::fs::{File, TryLockError};
use std::path::Path;

use anyhow::{Context, bail};
use rusqlite::{Connection, ErrorCode, OpenFlags};

use super::layout::{DATABASE, LOCK};
use crate::keys::private_file_options;

const IN_USE: &str = "stop the server before importing (with Docker, stop the container and run \
                      the import in a new container on the same volume)";

/// The lock a running server holds on its data directory.
#[derive(Debug)]
pub struct ServerLock {
    _file: File,
}

/// Takes the server's shared lock on `data_dir`, which must exist.
///
/// # Errors
/// Fails if an import is running on `data_dir`, or the lock file cannot be
/// created.
pub fn lock_for_server(data_dir: &Path) -> anyhow::Result<ServerLock> {
    let file = open(data_dir)?;
    match file.try_lock_shared() {
        Ok(()) => Ok(ServerLock { _file: file }),
        Err(TryLockError::WouldBlock) => bail!(
            "an import is running on {}; start the server once it has finished",
            data_dir.display()
        ),
        Err(TryLockError::Error(error)) => Err(error).context("cannot lock the data directory"),
    }
}

/// The locks an import holds.
#[derive(Debug)]
pub(crate) struct ImportLock {
    _file: File,
    database: Option<Connection>,
}

impl ImportLock {
    /// Locks `data_dir`, which must exist, for an import.
    ///
    /// # Errors
    /// Fails if a server or another import uses it.
    pub(crate) fn acquire(data_dir: &Path) -> anyhow::Result<Self> {
        let file = open(data_dir)?;
        match file.try_lock() {
            Ok(()) => {}
            Err(TryLockError::WouldBlock) => bail!(
                "{} is in use by a running partycast-server or another import; {IN_USE}",
                data_dir.display()
            ),
            Err(TryLockError::Error(error)) => {
                return Err(error).context("cannot lock the data directory");
            }
        }
        Ok(Self {
            _file: file,
            database: None,
        })
    }

    /// Also locks the database in `data_dir`, if there is one.
    ///
    /// # Errors
    /// Fails if another process has the database open.
    pub(crate) fn lock_database(&mut self, data_dir: &Path) -> anyhow::Result<()> {
        self.database = lock_database(&data_dir.join(DATABASE))?;
        Ok(())
    }

    /// Closes the database lock, keeping the directory lock: some systems
    /// cannot rename a file that is open. Closing the connection checkpoints
    /// the database and may remove its `-wal` and `-shm` files.
    pub(crate) fn release_database(&mut self) {
        self.database = None;
    }
}

fn open(data_dir: &Path) -> anyhow::Result<File> {
    let path = data_dir.join(LOCK);
    private_file_options()
        .create(true)
        .truncate(false)
        .open(&path)
        .with_context(|| format!("cannot open {}", path.display()))
}

/// An exclusive lock on the database at `path`, if there is one.
fn lock_database(path: &Path) -> anyhow::Result<Option<Connection>> {
    if !path.try_exists()? {
        return Ok(None);
    }
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .with_context(|| format!("cannot open {}", path.display()))?;
    match connection.execute_batch("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;") {
        Ok(()) => Ok(Some(connection)),
        Err(error)
            if matches!(
                error.sqlite_error_code(),
                Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked)
            ) =>
        {
            bail!(
                "{} is in use, most likely by a running partycast-server; {IN_USE}",
                path.display()
            )
        }
        Err(error) => {
            // Not a usable database, so no server can be running on it.
            tracing::warn!(path = %path.display(), %error, "cannot lock the database it replaces");
            Ok(None)
        }
    }
}
