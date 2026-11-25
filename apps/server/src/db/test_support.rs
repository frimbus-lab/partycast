//! Databases for unit tests.

use rusqlite::Connection;

use super::migrate;

/// A migrated in-memory database.
pub(crate) fn in_memory() -> Connection {
    let mut connection = Connection::open_in_memory().expect("SQLite opens in memory");
    connection
        .execute_batch("PRAGMA foreign_keys = ON;")
        .expect("foreign keys can be enabled");
    migrate(&mut connection).expect("migrations apply");
    connection
}
