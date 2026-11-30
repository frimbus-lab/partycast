//! The community's own profile, one row in `server_profile` (chat.md §8).

use partycast_protocol::ServerProfile;
use rusqlite::{Connection, params};

/// # Errors
/// Fails on a database error.
pub fn get(connection: &Connection) -> rusqlite::Result<ServerProfile> {
    connection.query_row("SELECT icon FROM server_profile WHERE id = 1", [], |row| {
        Ok(ServerProfile { icon: row.get(0)? })
    })
}

/// Sets or, with `None`, removes the icon: a digest in `blobs`.
///
/// # Errors
/// Fails on a database error, including a digest with no blob record.
pub fn set_icon(connection: &Connection, icon: Option<&str>) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE server_profile SET icon = ?1 WHERE id = 1",
        params![icon],
    )?;
    Ok(())
}
