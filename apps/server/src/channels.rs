//! Channels and each member's read state in them.

use partycast_protocol::{Channel, ChannelKind, ReadState, UpdateChannel};
use rusqlite::{Connection, OptionalExtension, Row, params};

/// Largest position a client may set, so positions always fit the protocol.
pub const MAX_POSITION: u32 = 65_535;

const SELECT: &str = "SELECT id, name, kind, position, \
     (SELECT max(id) FROM messages WHERE messages.channel_id = channels.id) \
     FROM channels";

/// Every channel, in display order.
///
/// # Errors
/// Fails on a database error.
pub fn list(connection: &Connection) -> rusqlite::Result<Vec<Channel>> {
    let mut statement = connection.prepare(&format!("{SELECT} ORDER BY position, id"))?;
    statement.query_map([], from_row)?.collect()
}

/// # Errors
/// Fails on a database error.
pub fn get(connection: &Connection, id: u64) -> rusqlite::Result<Option<Channel>> {
    connection
        .query_row(&format!("{SELECT} WHERE id = ?1"), [id], from_row)
        .optional()
}

/// Adds a channel after the last one.
///
/// # Errors
/// Fails on a database error.
pub fn create(
    connection: &Connection,
    name: &str,
    kind: ChannelKind,
    now: i64,
) -> rusqlite::Result<Channel> {
    let id: u64 = connection.query_row(
        "INSERT INTO channels (name, kind, position, created_at) \
         VALUES (?1, ?2, (SELECT coalesce(max(position) + 1, 0) FROM channels), ?3) \
         RETURNING id",
        params![name, kind_name(kind), now],
        |row| row.get(0),
    )?;
    get(connection, id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

/// Applies the fields present in `update`. Returns the channel, or `None` if
/// it does not exist.
///
/// # Errors
/// Fails on a database error.
pub fn update(
    connection: &Connection,
    id: u64,
    update: &UpdateChannel,
) -> rusqlite::Result<Option<Channel>> {
    connection.execute(
        "UPDATE channels SET name = coalesce(?2, name), position = coalesce(?3, position) \
         WHERE id = ?1",
        params![id, update.name, update.position],
    )?;
    get(connection, id)
}

/// Deletes a channel with its messages. Returns whether it existed.
///
/// # Errors
/// Fails on a database error.
pub fn delete(connection: &Connection, id: u64) -> rusqlite::Result<bool> {
    Ok(connection.execute("DELETE FROM channels WHERE id = ?1", [id])? > 0)
}

/// Marks `channel_id` read up to `message_id`, or up to its newest message if
/// that is older. Read state never moves backwards, so a stale client cannot
/// resurrect unread messages.
///
/// # Errors
/// Fails on a database error.
pub fn mark_read(
    connection: &Connection,
    member_id: u64,
    channel_id: u64,
    message_id: u64,
) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO read_states (member_id, channel_id, last_read_id) \
         SELECT ?1, ?2, min(?3, max(id)) FROM messages WHERE channel_id = ?2 \
         HAVING min(?3, max(id)) > 0 \
         ON CONFLICT (member_id, channel_id) \
         DO UPDATE SET last_read_id = max(last_read_id, excluded.last_read_id)",
        params![member_id, channel_id, message_id],
    )?;
    Ok(())
}

/// The member's read state in every channel.
///
/// # Errors
/// Fails on a database error.
pub fn read_states(connection: &Connection, member_id: u64) -> rusqlite::Result<Vec<ReadState>> {
    query_read_states(connection, member_id, None)
}

/// The member's read state in one channel, if it exists.
///
/// # Errors
/// Fails on a database error.
pub fn read_state(
    connection: &Connection,
    member_id: u64,
    channel_id: u64,
) -> rusqlite::Result<Option<ReadState>> {
    Ok(query_read_states(connection, member_id, Some(channel_id))?.pop())
}

fn query_read_states(
    connection: &Connection,
    member_id: u64,
    channel_id: Option<u64>,
) -> rusqlite::Result<Vec<ReadState>> {
    let mut statement = connection.prepare_cached(
        "SELECT channels.id, read_states.last_read_id, \
             (SELECT count(*) FROM mentions WHERE mentions.member_id = ?1 \
                 AND mentions.channel_id = channels.id \
                 AND mentions.message_id > coalesce(read_states.last_read_id, 0)) \
         FROM channels LEFT JOIN read_states \
             ON read_states.channel_id = channels.id AND read_states.member_id = ?1 \
         WHERE ?2 IS NULL OR channels.id = ?2 \
         ORDER BY channels.position, channels.id",
    )?;
    statement
        .query_map(params![member_id, channel_id], |row| {
            Ok(ReadState {
                channel_id: row.get(0)?,
                last_read_id: row.get(1)?,
                mentions: row.get(2)?,
            })
        })?
        .collect()
}

const fn kind_name(kind: ChannelKind) -> &'static str {
    match kind {
        ChannelKind::Voice => "voice",
        ChannelKind::Text | ChannelKind::Unknown => "text",
    }
}

fn from_row(row: &Row<'_>) -> rusqlite::Result<Channel> {
    let kind: String = row.get(2)?;
    Ok(Channel {
        id: row.get(0)?,
        name: row.get(1)?,
        kind: match kind.as_str() {
            "text" => ChannelKind::Text,
            "voice" => ChannelKind::Voice,
            _ => ChannelKind::Unknown,
        },
        position: row.get(3)?,
        last_message_id: row.get(4)?,
    })
}
