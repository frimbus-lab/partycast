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

/// `<data_dir>/partycast.db` at schema `version`, as an older server left it.
pub(crate) fn at_schema(data_dir: &std::path::Path, version: usize) {
    let connection = Connection::open(data_dir.join(super::FILE_NAME)).expect("SQLite opens");
    super::configure(&connection).expect("the database configures");
    for migration in &super::MIGRATIONS[..version] {
        connection
            .execute_batch(migration)
            .expect("migrations apply");
    }
    connection
        .pragma_update(None, "user_version", version)
        .expect("the schema version is set");
}
