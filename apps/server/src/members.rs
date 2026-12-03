//! Members and the keys they sign in with.

use partycast_protocol::{Member, Role};
use rusqlite::{Connection, OptionalExtension, Row, params};

/// The columns [`from_row`] expects, in order.
pub(crate) const COLUMNS: &str =
    "members.id, members.nickname, members.role, members.joined_at, members.avatar";

/// The member that `public_key` belongs to, if any.
///
/// # Errors
/// Fails on a database error.
pub fn find_by_key(connection: &Connection, public_key: &str) -> rusqlite::Result<Option<Member>> {
    connection
        .query_row(
            &format!(
                "SELECT {COLUMNS} FROM members \
                 JOIN member_keys ON member_keys.member_id = members.id \
                 WHERE member_keys.public_key = ?1"
            ),
            [public_key],
            from_row,
        )
        .optional()
}

/// Creates a member that signs in with `public_key`, a device enrolled by
/// joining.
///
/// Nicknames are unique (ADR 0021): the caller checks with
/// [`crate::nicknames::is_taken`] in the same transaction. That holds because
/// the server has one connection, and sign-in's transaction is `IMMEDIATE`:
/// no other write can add a matching nickname between the check and this.
///
/// # Errors
/// Fails on a database error, including when the key already belongs to a member.
pub fn create(
    connection: &Connection,
    nickname: &str,
    role: Role,
    public_key: &str,
    now: i64,
) -> rusqlite::Result<Member> {
    let id: i64 = connection.query_row(
        "INSERT INTO members (nickname, role, joined_at) VALUES (?1, ?2, ?3) RETURNING id",
        params![nickname, role.as_str(), now],
        |row| row.get(0),
    )?;
    connection.execute(
        "INSERT INTO member_keys (public_key, member_id, added_at, enrolled_via) \
         VALUES (?1, ?2, ?3, 'join')",
        params![public_key, id, now],
    )?;
    Ok(Member {
        id: id.unsigned_abs(),
        nickname: nickname.to_owned(),
        role,
        joined_at: now.unsigned_abs(),
        avatar: None,
    })
}

/// Maps a row selected with [`COLUMNS`].
pub(crate) fn from_row(row: &Row<'_>) -> rusqlite::Result<Member> {
    let role: String = row.get(2)?;
    Ok(Member {
        id: row.get::<_, i64>(0)?.unsigned_abs(),
        nickname: row.get(1)?,
        role: Role::from_name(&role).unwrap_or(Role::Member),
        joined_at: row.get::<_, i64>(3)?.unsigned_abs(),
        avatar: row.get(4)?,
    })
}

/// Every member, oldest first.
///
/// # Errors
/// Fails on a database error.
pub fn list(connection: &Connection) -> rusqlite::Result<Vec<Member>> {
    let mut statement =
        connection.prepare(&format!("SELECT {COLUMNS} FROM members ORDER BY id"))?;
    statement.query_map([], from_row)?.collect()
}

/// # Errors
/// Fails on a database error.
pub fn get(connection: &Connection, id: u64) -> rusqlite::Result<Option<Member>> {
    connection
        .query_row(
            &format!("SELECT {COLUMNS} FROM members WHERE id = ?1"),
            [id],
            from_row,
        )
        .optional()
}

/// # Errors
/// Fails on a database error.
pub fn set_role(connection: &Connection, id: u64, role: Role) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE members SET role = ?2 WHERE id = ?1",
        params![id, role.as_str()],
    )?;
    Ok(())
}

/// Sets member `id`'s nickname, already normalized.
///
/// # Errors
/// Fails on a database error.
pub fn set_nickname(connection: &Connection, id: u64, nickname: &str) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE members SET nickname = ?2 WHERE id = ?1",
        params![id, nickname],
    )?;
    Ok(())
}

/// Sets or, with `None`, removes member `id`'s picture: a digest in `blobs`.
///
/// # Errors
/// Fails on a database error, including a digest with no blob record.
pub fn set_avatar(connection: &Connection, id: u64, avatar: Option<&str>) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE members SET avatar = ?2 WHERE id = ?1",
        params![id, avatar],
    )?;
    Ok(())
}

/// SQL for a column holding the nickname a former member had, where `id` is
/// the SQL expression of their id; NULL while they are still a member.
/// Removed members are kept in `former_members`, so the audit log,
/// invitations and bans keep naming them.
pub(crate) fn former_nickname(id: &str) -> String {
    format!(
        "(SELECT nickname FROM former_members WHERE former_members.id = {id} \
         AND NOT EXISTS (SELECT 1 FROM members WHERE members.id = {id}))"
    )
}

/// Remembers who member `member` was before they are deleted.
///
/// # Errors
/// Fails on a database error.
pub fn remember(connection: &Connection, member: &Member, now: i64) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT OR REPLACE INTO former_members (id, nickname, removed_at) VALUES (?1, ?2, ?3)",
        params![member.id, member.nickname, now],
    )?;
    Ok(())
}

/// The public keys member `id` signs in with.
///
/// # Errors
/// Fails on a database error.
pub fn keys(connection: &Connection, id: u64) -> rusqlite::Result<Vec<String>> {
    let mut statement =
        connection.prepare("SELECT public_key FROM member_keys WHERE member_id = ?1")?;
    statement.query_map([id], |row| row.get(0))?.collect()
}

/// Deletes member `id` with their keys and sessions, reactions, mentions and
/// read states. Messages they wrote stay, without an author. Returns whether
/// the member existed.
///
/// # Errors
/// Fails on a database error.
pub fn delete(connection: &Connection, id: u64) -> rusqlite::Result<bool> {
    Ok(connection.execute("DELETE FROM members WHERE id = ?1", [id])? > 0)
}

/// How many members have `role`.
///
/// # Errors
/// Fails on a database error.
pub fn count_of(connection: &Connection, role: Role) -> rusqlite::Result<u32> {
    connection.query_row(
        "SELECT count(*) FROM members WHERE role = ?1",
        [role.as_str()],
        |row| row.get(0),
    )
}
