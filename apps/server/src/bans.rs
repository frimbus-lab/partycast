//! Bans: the keys of members a moderator removed for good, which no
//! invitation lets join again until the ban is lifted (ADR 0022).

use partycast_protocol::{Ban, Member, Role};
use rusqlite::{Connection, OptionalExtension, Row, params};

const COLUMNS: &str = "id, member_id, nickname, role, banned_by, banned_at";

/// Bans every key in `keys`, naming `member` as they were. Returns the ban.
///
/// # Errors
/// Fails on a database error.
pub fn create(
    connection: &Connection,
    member: &Member,
    keys: &[String],
    banned_by: u64,
    now: i64,
) -> rusqlite::Result<Ban> {
    let ban = connection.query_row(
        &format!(
            "INSERT INTO bans (member_id, nickname, role, banned_by, banned_at) \
             VALUES (?1, ?2, ?3, ?4, ?5) RETURNING {COLUMNS}"
        ),
        params![
            member.id,
            member.nickname,
            member.role.as_str(),
            banned_by,
            now
        ],
        from_row,
    )?;
    // A key revoked from this member may already be banned with another
    // member it joined as later; it stays with that ban.
    let mut insert = connection
        .prepare("INSERT OR IGNORE INTO banned_keys (public_key, ban_id) VALUES (?1, ?2)")?;
    for key in keys {
        insert.execute(params![key, ban.id])?;
    }
    Ok(ban)
}

/// Every ban, newest first.
///
/// # Errors
/// Fails on a database error.
pub fn list(connection: &Connection) -> rusqlite::Result<Vec<Ban>> {
    let banner = crate::members::former_nickname("bans.banned_by");
    let mut statement = connection.prepare(&format!(
        "SELECT {COLUMNS}, {banner} FROM bans ORDER BY id DESC"
    ))?;
    statement
        .query_map([], |row| {
            let banned_by_nickname = row.get(6)?;
            Ok(Ban {
                banned_by_nickname,
                ..from_row(row)?
            })
        })?
        .collect()
}

/// # Errors
/// Fails on a database error.
pub fn get(connection: &Connection, id: u64) -> rusqlite::Result<Option<Ban>> {
    connection
        .query_row(
            &format!("SELECT {COLUMNS} FROM bans WHERE id = ?1"),
            [id],
            from_row,
        )
        .optional()
}

/// Lifts ban `id`, freeing its keys. Returns whether it existed.
///
/// # Errors
/// Fails on a database error.
pub fn delete(connection: &Connection, id: u64) -> rusqlite::Result<bool> {
    Ok(connection.execute("DELETE FROM bans WHERE id = ?1", [id])? > 0)
}

/// Whether `public_key` is banned.
///
/// # Errors
/// Fails on a database error.
pub fn is_banned(connection: &Connection, public_key: &str) -> rusqlite::Result<bool> {
    connection.query_row(
        "SELECT EXISTS (SELECT 1 FROM banned_keys WHERE public_key = ?1)",
        [public_key],
        |row| row.get(0),
    )
}

fn from_row(row: &Row<'_>) -> rusqlite::Result<Ban> {
    let role: String = row.get(3)?;
    Ok(Ban {
        id: row.get(0)?,
        member_id: row.get(1)?,
        nickname: row.get(2)?,
        // A role this server does not know is taken as the highest, so that
        // only an owner may lift the ban.
        role: Role::from_name(&role).unwrap_or(Role::Owner),
        banned_by: row.get(4)?,
        banned_by_nickname: None,
        banned_at: row.get(5)?,
    })
}
