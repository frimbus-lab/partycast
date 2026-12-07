//! The `watch_links` table (data.md §2): live links, their codes stored only
//! as hashes, and the audit entries for creating and ending them.

use partycast_protocol::AuditAction;
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::audit;

/// How long a link lives at most: 24 hours.
pub const LIFETIME: i64 = 24 * 60 * 60;

/// A live link as stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Link {
    pub id: u64,
    pub member_id: u64,
    /// The key whose session created it; the member's participant must carry
    /// its key tag.
    pub key_id: u64,
    pub expires_at: i64,
}

/// Why a link ended, as its audit entry says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ending {
    /// Its member ended it.
    Ended,
    /// Its member created another.
    Replaced,
    Expired,
    /// Nobody shared into its room for longer than the grace.
    NotSharing,
    /// Its member may no longer share a screen.
    Permission,
    /// The host turned watch links off.
    FeatureOff,
}

impl Ending {
    const fn detail(self) -> &'static str {
        match self {
            Self::Ended => "ended",
            Self::Replaced => "replaced",
            Self::Expired => "expired",
            Self::NotSharing => "notSharing",
            Self::Permission => "permission",
            Self::FeatureOff => "featureOff",
        }
    }

    /// Who the audit log names: the member for their own acts, the server
    /// (nobody) for its rules.
    const fn actor(self, member_id: u64) -> Option<u64> {
        match self {
            Self::Ended | Self::Replaced => Some(member_id),
            _ => None,
        }
    }
}

/// A link to create for `member_id`, signed in with `key_id`.
#[derive(Debug, Clone, Copy)]
pub struct New<'a> {
    pub member_id: u64,
    pub key_id: u64,
    pub code: &'a str,
}

/// Creates the member's link, ending their earlier one, and records both.
/// Returns the new link and the id of the one it replaced.
///
/// # Errors
/// Fails on a database error.
pub fn create(
    connection: &Connection,
    new: New<'_>,
    now: i64,
) -> rusqlite::Result<(Link, Option<u64>)> {
    let replaced = of_member(connection, new.member_id)?;
    if let Some(old) = replaced {
        end(connection, old, Ending::Replaced, now)?;
    }
    connection.execute(
        "INSERT INTO watch_links (code_hash, member_id, key_id, created_at, expires_at) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            crate::token::hash(new.code),
            new.member_id,
            new.key_id,
            now,
            now + LIFETIME
        ],
    )?;
    let link = Link {
        id: connection.last_insert_rowid().cast_unsigned(),
        member_id: new.member_id,
        key_id: new.key_id,
        expires_at: now + LIFETIME,
    };
    record(connection, AuditAction::WatchLinkCreated, link, None, now)?;
    Ok((link, replaced.map(|old| old.id)))
}

/// Deletes `link` and records why it ended.
///
/// # Errors
/// Fails on a database error.
pub fn end(connection: &Connection, link: Link, why: Ending, now: i64) -> rusqlite::Result<()> {
    connection.execute("DELETE FROM watch_links WHERE id = ?1", [link.id])?;
    record(
        connection,
        AuditAction::WatchLinkEnded,
        link,
        Some(why),
        now,
    )
}

fn record(
    connection: &Connection,
    action: AuditAction,
    link: Link,
    why: Option<Ending>,
    now: i64,
) -> rusqlite::Result<()> {
    let change = audit::Change {
        actor: why.map_or(Some(link.member_id), |why| why.actor(link.member_id)),
        action,
        target: Some(link.id),
        detail: why.map(Ending::detail),
    };
    audit::record(connection, change, now)
}

const COLUMNS: &str = "id, member_id, key_id, expires_at";

fn link(row: &Row<'_>) -> rusqlite::Result<Link> {
    Ok(Link {
        id: row.get(0)?,
        member_id: row.get(1)?,
        key_id: row.get(2)?,
        expires_at: row.get(3)?,
    })
}

/// The link whose code is `code`, looked up by its hash.
///
/// # Errors
/// Fails on a database error.
pub fn by_code(connection: &Connection, code: &str) -> rusqlite::Result<Option<Link>> {
    let sql = format!("SELECT {COLUMNS} FROM watch_links WHERE code_hash = ?1");
    let hash = crate::token::hash(code);
    connection.query_row(&sql, [hash], link).optional()
}

/// # Errors
/// Fails on a database error.
pub fn of_member(connection: &Connection, member_id: u64) -> rusqlite::Result<Option<Link>> {
    let sql = format!("SELECT {COLUMNS} FROM watch_links WHERE member_id = ?1");
    connection.query_row(&sql, [member_id], link).optional()
}

/// # Errors
/// Fails on a database error.
pub fn get(connection: &Connection, id: u64) -> rusqlite::Result<Option<Link>> {
    let sql = format!("SELECT {COLUMNS} FROM watch_links WHERE id = ?1");
    connection.query_row(&sql, [id], link).optional()
}

/// Every link, oldest first.
///
/// # Errors
/// Fails on a database error.
pub fn all(connection: &Connection) -> rusqlite::Result<Vec<Link>> {
    let sql = format!("SELECT {COLUMNS} FROM watch_links ORDER BY id");
    let mut statement = connection.prepare(&sql)?;
    statement.query_map([], link)?.collect()
}
