//! The community's own profile, one row in `server_profile` (chat.md §8).

use partycast_protocol::{AttachmentLimits, ServerProfile};
use rusqlite::{Connection, params};

/// The profile, with the host's `attachments` limits, which live in the
/// configuration rather than the database.
///
/// # Errors
/// Fails on a database error.
pub fn get(
    connection: &Connection,
    attachments: Option<AttachmentLimits>,
) -> rusqlite::Result<ServerProfile> {
    connection.query_row(
        "SELECT icon, welcome_channel_id FROM server_profile WHERE id = 1",
        [],
        |row| {
            Ok(ServerProfile {
                icon: row.get(0)?,
                welcome_channel_id: row.get(1)?,
                attachments,
            })
        },
    )
}

/// The welcome channel, if there is one.
///
/// # Errors
/// Fails on a database error.
pub fn welcome_channel(connection: &Connection) -> rusqlite::Result<Option<u64>> {
    connection.query_row(
        "SELECT welcome_channel_id FROM server_profile WHERE id = 1",
        [],
        |row| row.get(0),
    )
}

/// Makes `channel` the welcome channel, or with `None` leaves none.
///
/// # Errors
/// Fails on a database error, including a channel that does not exist.
pub fn set_welcome_channel(connection: &Connection, channel: Option<u64>) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE server_profile SET welcome_channel_id = ?1 WHERE id = 1",
        params![channel],
    )?;
    Ok(())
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
