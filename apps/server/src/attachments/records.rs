//! Attachment rows (`attachments`, docs/spec/data.md): pending until a
//! message takes them, then part of it. Their bytes are blobs of kind
//! `attachment`, recorded in `blobs`.

use partycast_protocol::Attachment;
use rusqlite::{Connection, OptionalExtension, Row, params, params_from_iter};

const SELECT: &str = "SELECT a.id, a.name, b.media_type, b.size, b.width, b.height \
     FROM attachments a JOIN blobs b ON b.digest = a.digest";

/// An upload waiting for a message: what it is, and where.
#[derive(Debug, Clone)]
pub struct NewAttachment<'a> {
    pub digest: &'a str,
    pub name: &'a str,
    pub channel_id: u64,
    pub uploader: u64,
}

/// Records a pending upload of a recorded blob, and returns it.
///
/// # Errors
/// Fails on a database error.
pub fn insert(
    connection: &Connection,
    new: &NewAttachment<'_>,
    now: i64,
) -> rusqlite::Result<Attachment> {
    let id: u64 = connection.query_row(
        "INSERT INTO attachments (digest, name, channel_id, uploaded_by, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id",
        params![new.digest, new.name, new.channel_id, new.uploader, now],
        |row| row.get(0),
    )?;
    connection.query_row(&format!("{SELECT} WHERE a.id = ?1"), [id], from_row)
}

/// How many uploads `member` has that no message took yet.
///
/// # Errors
/// Fails on a database error.
pub fn pending_count(connection: &Connection, member: u64) -> rusqlite::Result<u32> {
    connection.query_row(
        "SELECT count(*) FROM attachments WHERE uploaded_by = ?1 AND message_id IS NULL",
        [member],
        |row| row.get(0),
    )
}

/// Gives message `message_id` the pending uploads `ids`, in order. Returns
/// `false`, having changed only some, unless every id is `author`'s own
/// pending upload to `channel_id`, listed once; the caller then rolls back.
///
/// # Errors
/// Fails on a database error.
pub fn bind(
    connection: &Connection,
    message_id: u64,
    channel_id: u64,
    author: u64,
    ids: &[u64],
) -> rusqlite::Result<bool> {
    let mut statement = connection.prepare_cached(
        "UPDATE attachments SET message_id = ?1, position = ?2 \
         WHERE id = ?3 AND message_id IS NULL AND channel_id = ?4 AND uploaded_by = ?5",
    )?;
    for (position, id) in ids.iter().enumerate() {
        if statement.execute(params![message_id, position, id, channel_id, author])? != 1 {
            return Ok(false);
        }
    }
    Ok(true)
}

/// The attachments of `messages`, as `(message id, attachment)` in order.
///
/// # Errors
/// Fails on a database error.
pub fn of_messages(
    connection: &Connection,
    messages: &[u64],
) -> rusqlite::Result<Vec<(u64, Attachment)>> {
    let placeholders = vec!["?"; messages.len()].join(", ");
    let mut statement = connection.prepare(&format!(
        "SELECT a.message_id, a.id, a.name, b.media_type, b.size, b.width, b.height \
         FROM attachments a JOIN blobs b ON b.digest = a.digest \
         WHERE a.message_id IN ({placeholders}) ORDER BY a.message_id, a.position"
    ))?;
    statement
        .query_map(params_from_iter(messages), |row| {
            let message: u64 = row.get(0)?;
            Ok((message, attachment(row, 1)?))
        })?
        .collect()
}

/// Where an attachment is and who may act on it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Located {
    pub attachment: Attachment,
    pub digest: String,
    pub channel_id: u64,
    /// `None` while pending.
    pub message_id: Option<u64>,
    pub uploader: Option<u64>,
    /// The author of its message.
    pub author: Option<u64>,
}

/// # Errors
/// Fails on a database error.
pub fn locate(connection: &Connection, id: u64) -> rusqlite::Result<Option<Located>> {
    connection
        .query_row(
            "SELECT a.id, a.name, b.media_type, b.size, b.width, b.height, \
             a.digest, a.channel_id, a.message_id, a.uploaded_by, m.author_id \
             FROM attachments a JOIN blobs b ON b.digest = a.digest \
             LEFT JOIN messages m ON m.id = a.message_id WHERE a.id = ?1",
            [id],
            |row| {
                Ok(Located {
                    attachment: attachment(row, 0)?,
                    digest: row.get(6)?,
                    channel_id: row.get(7)?,
                    message_id: row.get(8)?,
                    uploader: row.get(9)?,
                    author: row.get(10)?,
                })
            },
        )
        .optional()
}

/// The digests of `message_id`'s attachments, before it is deleted.
///
/// # Errors
/// Fails on a database error.
pub fn digests_of_message(
    connection: &Connection,
    message_id: u64,
) -> rusqlite::Result<Vec<String>> {
    let mut statement =
        connection.prepare_cached("SELECT digest FROM attachments WHERE message_id = ?1")?;
    statement
        .query_map([message_id], |row| row.get(0))?
        .collect()
}

/// How many attachments `message_id` has.
///
/// # Errors
/// Fails on a database error.
pub fn count_of_message(connection: &Connection, message_id: u64) -> rusqlite::Result<u32> {
    connection.query_row(
        "SELECT count(*) FROM attachments WHERE message_id = ?1",
        [message_id],
        |row| row.get(0),
    )
}

/// Deletes one attachment row.
///
/// # Errors
/// Fails on a database error.
pub fn delete(connection: &Connection, id: u64) -> rusqlite::Result<()> {
    connection.execute("DELETE FROM attachments WHERE id = ?1", [id])?;
    Ok(())
}

/// Deletes pending uploads created before `before`, returning their digests.
///
/// # Errors
/// Fails on a database error.
pub fn expire_pending(connection: &Connection, before: i64) -> rusqlite::Result<Vec<String>> {
    let mut statement = connection.prepare(
        "DELETE FROM attachments WHERE message_id IS NULL AND created_at < ?1 RETURNING digest",
    )?;
    statement.query_map([before], |row| row.get(0))?.collect()
}

fn from_row(row: &Row<'_>) -> rusqlite::Result<Attachment> {
    attachment(row, 0)
}

/// The attachment in the six columns of `row` from `first`.
fn attachment(row: &Row<'_>, first: usize) -> rusqlite::Result<Attachment> {
    Ok(Attachment {
        id: row.get(first)?,
        name: row.get(first + 1)?,
        media_type: row.get(first + 2)?,
        size: row.get(first + 3)?,
        width: row.get(first + 4)?,
        height: row.get(first + 5)?,
    })
}
