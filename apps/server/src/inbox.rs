//! Sibling messages (ADR 0032, chat.md §13): sealed messages from one of a
//! member's keys to another, kept until the recipient deletes them, the
//! recipient key is revoked, or 30 days pass. The server never reads them.

use data_encoding::BASE64URL_NOPAD;
use partycast_protocol::InboxMessage;
use rusqlite::{Connection, Row, params};

use crate::devices;

/// The largest sealed message, decoded (identity §16).
pub const MAX_SEALED: usize = partycast_identity::MAX_SIBLING_SEALED;
/// Messages kept for one recipient key at once.
pub const MAX_WAITING: u32 = 200;
/// How long a message waits before it is deleted unread.
pub const LIFETIME: i64 = 30 * 24 * 60 * 60;

/// A message to post: from key `from_key` of member `member_id` to their key
/// `to_key`.
#[derive(Debug, Clone, Copy)]
pub struct Post<'a> {
    pub member_id: u64,
    pub from_key: u64,
    pub to_key: u64,
    pub sealed: &'a [u8],
}

/// Why a message was not posted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// The recipient is not another current key of the member.
    NoRecipient,
    /// The recipient has [`MAX_WAITING`] messages already.
    Full,
}

/// Stores a message, after forgetting expired ones.
///
/// # Errors
/// Fails on a database error.
pub fn post(
    connection: &Connection,
    post: Post<'_>,
    now: i64,
) -> rusqlite::Result<Result<InboxMessage, Refusal>> {
    forget_expired(connection, now)?;
    let recipient = post.to_key != post.from_key
        && devices::is_enrolled(connection, post.member_id, post.to_key)?;
    if !recipient {
        return Ok(Err(Refusal::NoRecipient));
    }
    if waiting(connection, post.to_key)? >= MAX_WAITING {
        return Ok(Err(Refusal::Full));
    }
    let message = connection.query_row(
        "INSERT INTO inbox (member_id, to_key, from_key, sealed, created_at, expires_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id, from_key, sealed, created_at",
        params![
            post.member_id,
            post.to_key,
            post.from_key,
            post.sealed,
            now,
            now + LIFETIME
        ],
        from_row,
    )?;
    Ok(Ok(message))
}

fn waiting(connection: &Connection, to_key: u64) -> rusqlite::Result<u32> {
    connection.query_row(
        "SELECT count(*) FROM inbox WHERE to_key = ?1",
        [to_key],
        |row| row.get(0),
    )
}

/// The messages waiting for key `to_key`, oldest first.
///
/// # Errors
/// Fails on a database error.
pub fn list(connection: &Connection, to_key: u64, now: i64) -> rusqlite::Result<Vec<InboxMessage>> {
    let mut statement = connection.prepare(
        "SELECT id, from_key, sealed, created_at FROM inbox \
         WHERE to_key = ?1 AND expires_at > ?2 ORDER BY id",
    )?;
    statement
        .query_map(params![to_key, now], from_row)?
        .collect()
}

/// Deletes message `id` if it waits for key `to_key`. Returns whether it did.
///
/// # Errors
/// Fails on a database error.
pub fn delete(connection: &Connection, to_key: u64, id: u64) -> rusqlite::Result<bool> {
    let deleted = connection.execute(
        "DELETE FROM inbox WHERE id = ?1 AND to_key = ?2",
        params![id, to_key],
    )?;
    Ok(deleted > 0)
}

/// Deletes the messages that waited 30 days.
///
/// # Errors
/// Fails on a database error.
pub fn forget_expired(connection: &Connection, now: i64) -> rusqlite::Result<usize> {
    connection.execute("DELETE FROM inbox WHERE expires_at <= ?1", [now])
}

fn from_row(row: &Row<'_>) -> rusqlite::Result<InboxMessage> {
    let sealed: Vec<u8> = row.get(2)?;
    Ok(InboxMessage {
        id: row.get(0)?,
        from_key: row.get(1)?,
        sealed: BASE64URL_NOPAD.encode(&sealed),
        created_at: row.get::<_, i64>(3)?.unsigned_abs(),
    })
}

/// The bytes of a sealed message as posted: base64url without padding, 1 to
/// [`MAX_SEALED`] bytes decoded. `None` otherwise.
pub fn decode(sealed: &str) -> Option<Vec<u8>> {
    // Checked before decoding, so an oversized body is not decoded.
    if sealed.len() > MAX_SEALED.div_ceil(3) * 4 {
        return None;
    }
    let bytes = BASE64URL_NOPAD.decode(sealed.as_bytes()).ok()?;
    (1..=MAX_SEALED).contains(&bytes.len()).then_some(bytes)
}

#[cfg(test)]
mod tests;
