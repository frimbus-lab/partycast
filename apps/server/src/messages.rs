//! Messages with their mentions and reactions.

use partycast_protocol::{Message, Reaction, SendMessage};
use rusqlite::{Connection, OptionalExtension, Row, params, params_from_iter};

use crate::text;

/// Default and largest page of history.
pub const DEFAULT_PAGE: u32 = 50;
pub const MAX_PAGE: u32 = 100;

const COLUMNS: &str = "id, channel_id, author_id, content, reply_to, created_at, edited_at, silent";

/// Which slice of a channel's history to read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Page {
    /// The newest messages, or the newest ones before an id.
    Before(Option<u64>),
    /// The oldest messages after an id, for catching up.
    After(u64),
    /// A message of the channel and the messages around it, for jumping to it.
    Around(u64),
}

/// Older and newer neighbours of a message, nearest first.
const OLDER: &str = "id < ?2 ORDER BY id DESC";
const NEWER: &str = "id > ?2 ORDER BY id";

/// Up to `limit` messages of `channel_id`, oldest first.
///
/// # Errors
/// Fails on a database error.
pub fn list(
    connection: &Connection,
    channel_id: u64,
    page: Page,
    limit: u32,
) -> rusqlite::Result<Vec<Message>> {
    let mut messages = match page {
        Page::Before(before) => {
            let before = before.unwrap_or(u64::MAX >> 1);
            let mut newest = select(connection, channel_id, OLDER, before, limit)?;
            newest.reverse();
            newest
        }
        Page::After(after) => select(connection, channel_id, NEWER, after, limit)?,
        Page::Around(id) => around(connection, channel_id, id, limit)?,
    };
    attach_details(connection, &mut messages)?;
    Ok(messages)
}

/// The message `id` with the nearest of the others, `limit` in all at most.
fn around(
    connection: &Connection,
    channel_id: u64,
    id: u64,
    limit: u32,
) -> rusqlite::Result<Vec<Message>> {
    let room = limit.saturating_sub(1);
    let mut older = select(connection, channel_id, OLDER, id, room)?;
    let newer = select(connection, channel_id, NEWER, id, room)?;
    let target = select(connection, channel_id, "id = ?2", id, 1)?;
    let (before, after) = split(room as usize, older.len(), newer.len());
    older.truncate(before);
    older.reverse();
    older.extend(target);
    older.extend(newer.into_iter().take(after));
    Ok(older)
}

/// How many of `older` and `newer` neighbours fit around a message in `room`:
/// half on each side, the older side taking an odd one, and each side
/// taking the room the other cannot fill.
pub(crate) fn split(room: usize, older: usize, newer: usize) -> (usize, usize) {
    let before = older.min(room.div_ceil(2).max(room.saturating_sub(newer)));
    (before, newer.min(room - before))
}

/// Up to `limit` messages of `channel_id` matching `condition`, which
/// compares with `cursor` as `?2`, without their details.
fn select(
    connection: &Connection,
    channel_id: u64,
    condition: &str,
    cursor: u64,
    limit: u32,
) -> rusqlite::Result<Vec<Message>> {
    let sql =
        format!("SELECT {COLUMNS} FROM messages WHERE channel_id = ?1 AND {condition} LIMIT ?3");
    let mut statement = connection.prepare_cached(&sql)?;
    statement
        .query_map(params![channel_id, cursor, limit], from_row)?
        .collect()
}

/// # Errors
/// Fails on a database error.
pub fn get(connection: &Connection, id: u64) -> rusqlite::Result<Option<Message>> {
    let sql = format!("SELECT {COLUMNS} FROM messages WHERE id = ?1");
    let Some(message) = connection.query_row(&sql, [id], from_row).optional()? else {
        return Ok(None);
    };
    let mut messages = [message];
    attach_details(connection, &mut messages)?;
    let [message] = messages;
    Ok(Some(message))
}

/// The channel and author of a message, without loading its details.
///
/// # Errors
/// Fails on a database error.
pub fn locate(connection: &Connection, id: u64) -> rusqlite::Result<Option<(u64, Option<u64>)>> {
    connection
        .query_row(
            "SELECT channel_id, author_id FROM messages WHERE id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
}

/// Stores a message from `author_id` and records whom it mentions.
///
/// # Errors
/// Fails on a database error.
pub fn create(
    connection: &Connection,
    channel_id: u64,
    author_id: u64,
    request: &SendMessage,
    now: i64,
) -> rusqlite::Result<Message> {
    let reply_mention = replied_author(connection, author_id, request)?;
    let id: u64 = connection.query_row(
        "INSERT INTO messages \
         (channel_id, author_id, content, reply_to, silent, reply_mention_id, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id",
        params![
            channel_id,
            author_id,
            request.content,
            request.reply_to,
            request.silent.unwrap_or(false),
            reply_mention,
            now
        ],
        |row| row.get(0),
    )?;
    record_mentions(connection, id, channel_id, &request.content)?;
    get(connection, id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

/// The member a reply mentions: the author of the message it replies to,
/// if the reply asks for it, the author is still a member and is not the
/// sender.
fn replied_author(
    connection: &Connection,
    author_id: u64,
    request: &SendMessage,
) -> rusqlite::Result<Option<u64>> {
    let Some(reply_to) = request
        .reply_to
        .filter(|_| request.mention_replied == Some(true))
    else {
        return Ok(None);
    };
    connection
        .query_row(
            "SELECT author_id FROM messages WHERE id = ?1 AND author_id != ?2",
            params![reply_to, author_id],
            |row| row.get(0),
        )
        .optional()
}

/// Replaces a message's content and the mentions in it. Whether it is silent
/// and whom its reply mentions stay as sent.
///
/// # Errors
/// Fails on a database error.
pub fn edit(
    connection: &Connection,
    id: u64,
    content: &str,
    now: i64,
) -> rusqlite::Result<Message> {
    let channel_id: u64 = connection.query_row(
        "UPDATE messages SET content = ?2, edited_at = ?3 WHERE id = ?1 RETURNING channel_id",
        params![id, content, now],
        |row| row.get(0),
    )?;
    connection.execute("DELETE FROM mentions WHERE message_id = ?1", [id])?;
    record_mentions(connection, id, channel_id, content)?;
    get(connection, id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

/// # Errors
/// Fails on a database error.
pub fn delete(connection: &Connection, id: u64) -> rusqlite::Result<()> {
    connection.execute("DELETE FROM messages WHERE id = ?1", [id])?;
    Ok(())
}

/// Most distinct emoji on one message.
pub const MAX_REACTIONS: u32 = 20;

/// Adds `member_id`'s `emoji` reaction; adding it twice changes nothing.
/// Returns `false`, changing nothing, if it would be a new emoji on a message
/// that already has [`MAX_REACTIONS`].
///
/// # Errors
/// Fails on a database error.
pub fn react(
    connection: &Connection,
    message_id: u64,
    emoji: &str,
    member_id: u64,
    now: i64,
) -> rusqlite::Result<bool> {
    let others: u32 = connection.query_row(
        "SELECT count(DISTINCT emoji) FROM reactions WHERE message_id = ?1 AND emoji != ?2",
        params![message_id, emoji],
        |row| row.get(0),
    )?;
    if others >= MAX_REACTIONS {
        return Ok(false);
    }
    connection.execute(
        "INSERT OR IGNORE INTO reactions (message_id, emoji, member_id, created_at) \
         VALUES (?1, ?2, ?3, ?4)",
        params![message_id, emoji, member_id, now],
    )?;
    Ok(true)
}

/// # Errors
/// Fails on a database error.
pub fn unreact(
    connection: &Connection,
    message_id: u64,
    emoji: &str,
    member_id: u64,
) -> rusqlite::Result<()> {
    connection.execute(
        "DELETE FROM reactions WHERE message_id = ?1 AND emoji = ?2 AND member_id = ?3",
        params![message_id, emoji, member_id],
    )?;
    Ok(())
}

/// Records the members `content` mentions, and the one the message's reply
/// mentions. Only ids of current members are recorded; other `<@id>` text
/// stays text.
fn record_mentions(
    connection: &Connection,
    message_id: u64,
    channel_id: u64,
    content: &str,
) -> rusqlite::Result<()> {
    let mut statement = connection.prepare_cached(
        "INSERT INTO mentions (member_id, message_id, channel_id) \
         SELECT id, ?2, ?3 FROM members WHERE id = ?1",
    )?;
    for member_id in text::mentions(content) {
        statement.execute(params![member_id, message_id, channel_id])?;
    }
    connection.execute(
        "INSERT OR IGNORE INTO mentions (member_id, message_id, channel_id) \
         SELECT reply_mention_id, id, channel_id FROM messages \
         WHERE id = ?1 AND reply_mention_id IS NOT NULL",
        [message_id],
    )?;
    Ok(())
}

/// Fills in mentions, reactions and attachments for `messages`, which are
/// sorted by id.
fn attach_details(connection: &Connection, messages: &mut [Message]) -> rusqlite::Result<()> {
    if messages.is_empty() {
        return Ok(());
    }
    let ids: Vec<u64> = messages.iter().map(|message| message.id).collect();
    attach_mentions(connection, messages, &ids)?;
    attach_reactions(connection, messages, &ids)?;
    for (message_id, attachment) in crate::attachments::records::of_messages(connection, &ids)? {
        if let Some(message) = find(messages, message_id) {
            message.attachments.push(attachment);
        }
    }
    Ok(())
}

fn placeholders(ids: &[u64]) -> String {
    vec!["?"; ids.len()].join(", ")
}

fn attach_mentions(
    connection: &Connection,
    messages: &mut [Message],
    ids: &[u64],
) -> rusqlite::Result<()> {
    let mut mentions = connection.prepare(&format!(
        "SELECT message_id, member_id FROM mentions WHERE message_id IN ({}) \
         ORDER BY member_id",
        placeholders(ids)
    ))?;
    let rows = mentions.query_map(params_from_iter(ids), |row| Ok((row.get(0)?, row.get(1)?)))?;
    for row in rows {
        let (message_id, member_id): (u64, u64) = row?;
        if let Some(message) = find(messages, message_id) {
            message.mentions.push(member_id);
        }
    }
    Ok(())
}

fn attach_reactions(
    connection: &Connection,
    messages: &mut [Message],
    ids: &[u64],
) -> rusqlite::Result<()> {
    let mut reactions = connection.prepare(&format!(
        "SELECT message_id, emoji, member_id FROM reactions WHERE message_id IN ({}) \
         ORDER BY created_at, member_id",
        placeholders(ids)
    ))?;
    let rows = reactions.query_map(params_from_iter(ids), |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?))
    })?;
    for row in rows {
        let (message_id, emoji, member_id): (u64, String, u64) = row?;
        if let Some(message) = find(messages, message_id) {
            add_reaction(&mut message.reactions, emoji, member_id);
        }
    }
    Ok(())
}

fn find(messages: &mut [Message], id: u64) -> Option<&mut Message> {
    let index = messages
        .binary_search_by_key(&id, |message| message.id)
        .ok()?;
    Some(&mut messages[index])
}

fn add_reaction(reactions: &mut Vec<Reaction>, emoji: String, member_id: u64) {
    match reactions
        .iter_mut()
        .find(|reaction| reaction.emoji == emoji)
    {
        Some(reaction) => reaction.member_ids.push(member_id),
        None => reactions.push(Reaction {
            emoji,
            member_ids: vec![member_id],
        }),
    }
}

fn from_row(row: &Row<'_>) -> rusqlite::Result<Message> {
    Ok(Message {
        id: row.get(0)?,
        channel_id: row.get(1)?,
        author_id: row.get(2)?,
        content: row.get(3)?,
        reply_to: row.get(4)?,
        mentions: Vec::new(),
        reactions: Vec::new(),
        attachments: Vec::new(),
        created_at: row.get(5)?,
        edited_at: row.get(6)?,
        silent: row.get(7)?,
    })
}

#[cfg(test)]
mod properties;
