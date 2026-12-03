//! A member's keys as devices (ADR 0029, 0031, chat.md §11): listing,
//! renaming and revoking them, and the keys revoked from members.

use partycast_protocol::{Device, EnrolledVia};
use rusqlite::{Connection, OptionalExtension, Row, params};

/// Seconds in a day: `lastSeenAt` is kept to the day.
const DAY: i64 = 24 * 60 * 60;

const COLUMNS: &str = "id, label, enrolled_via, added_at, added_by, last_seen_at";

/// Member `member_id`'s devices, oldest first. `current` is the session's
/// key id, marked as such.
///
/// # Errors
/// Fails on a database error.
pub fn list(
    connection: &Connection,
    member_id: u64,
    current: Option<u64>,
) -> rusqlite::Result<Vec<Device>> {
    let mut statement = connection.prepare(&format!(
        "SELECT {COLUMNS} FROM member_keys WHERE member_id = ?1 ORDER BY id"
    ))?;
    statement
        .query_map([member_id], |row| from_row(row, current))?
        .collect()
}

fn from_row(row: &Row<'_>, current: Option<u64>) -> rusqlite::Result<Device> {
    let id = row.get::<_, i64>(0)?.unsigned_abs();
    let enrolled_via: String = row.get(2)?;
    Ok(Device {
        id,
        label: row.get(1)?,
        enrolled_via: EnrolledVia::from_name(&enrolled_via),
        added_at: row.get::<_, i64>(3)?.unsigned_abs(),
        added_by: row.get::<_, Option<i64>>(4)?.map(i64::unsigned_abs),
        last_seen_at: row.get::<_, Option<i64>>(5)?.map(i64::unsigned_abs),
        current: current == Some(id),
    })
}

/// Names member `member_id`'s device `key_id`, with a label already
/// normalized. Returns whether the device is theirs.
///
/// # Errors
/// Fails on a database error.
pub fn rename(
    connection: &Connection,
    (member_id, key_id): (u64, u64),
    label: &str,
) -> rusqlite::Result<bool> {
    let changed = connection.execute(
        "UPDATE member_keys SET label = ?3 WHERE member_id = ?1 AND id = ?2",
        params![member_id, key_id, label],
    )?;
    Ok(changed > 0)
}

/// Names the device of `public_key`, at its join.
///
/// # Errors
/// Fails on a database error.
pub fn label(connection: &Connection, public_key: &str, label: &str) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE member_keys SET label = ?2 WHERE public_key = ?1",
        params![public_key, label],
    )?;
    Ok(())
}

/// Records that `public_key` signed in at `now`, to the day. Writes only
/// when the day changes.
///
/// # Errors
/// Fails on a database error.
pub fn seen(connection: &Connection, public_key: &str, now: i64) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE member_keys SET last_seen_at = ?2 \
         WHERE public_key = ?1 AND last_seen_at IS NOT ?2",
        params![public_key, day_of(now)],
    )?;
    Ok(())
}

/// Unix seconds at 00:00 UTC of the day of `time`.
pub const fn day_of(time: i64) -> i64 {
    time - time.rem_euclid(DAY)
}

/// How many keys member `member_id` signs in with.
///
/// # Errors
/// Fails on a database error.
pub fn count(connection: &Connection, member_id: u64) -> rusqlite::Result<u32> {
    connection.query_row(
        "SELECT count(*) FROM member_keys WHERE member_id = ?1",
        [member_id],
        |row| row.get(0),
    )
}

/// The ids of the keys member `member_id` signs in with.
///
/// # Errors
/// Fails on a database error.
pub fn key_ids(connection: &Connection, member_id: u64) -> rusqlite::Result<Vec<u64>> {
    let mut statement = connection.prepare("SELECT id FROM member_keys WHERE member_id = ?1")?;
    statement
        .query_map([member_id], |row| Ok(row.get::<_, i64>(0)?.unsigned_abs()))?
        .collect()
}

/// Whether key `key_id` is still one of member `member_id`'s.
///
/// # Errors
/// Fails on a database error.
pub fn is_enrolled(connection: &Connection, member_id: u64, key_id: u64) -> rusqlite::Result<bool> {
    connection.query_row(
        "SELECT EXISTS (SELECT 1 FROM member_keys WHERE member_id = ?1 AND id = ?2)",
        params![member_id, key_id],
        |row| row.get(0),
    )
}

/// The id of `public_key` among member `member_id`'s keys, if it is theirs.
///
/// # Errors
/// Fails on a database error.
pub fn id_of(
    connection: &Connection,
    member_id: u64,
    public_key: &str,
) -> rusqlite::Result<Option<u64>> {
    connection
        .query_row(
            "SELECT id FROM member_keys WHERE member_id = ?1 AND public_key = ?2",
            params![member_id, public_key],
            |row| row.get(0),
        )
        .optional()
}

/// When member `member_id`'s key `key_id` was added, if it is theirs.
///
/// # Errors
/// Fails on a database error.
pub fn added_at(
    connection: &Connection,
    member_id: u64,
    key_id: u64,
) -> rusqlite::Result<Option<i64>> {
    connection
        .query_row(
            "SELECT added_at FROM member_keys WHERE member_id = ?1 AND id = ?2",
            params![member_id, key_id],
            |row| row.get(0),
        )
        .optional()
}

/// When each key revoked from member `member_id` was revoked.
///
/// # Errors
/// Fails on a database error.
pub fn revoked_times(connection: &Connection, member_id: u64) -> rusqlite::Result<Vec<i64>> {
    let mut statement =
        connection.prepare("SELECT revoked_at FROM revoked_keys WHERE member_id = ?1")?;
    statement
        .query_map([member_id], |row| row.get(0))?
        .collect()
}

/// Whether `public_key` was revoked from a member who still is one.
///
/// # Errors
/// Fails on a database error.
pub fn is_revoked(connection: &Connection, public_key: &str) -> rusqlite::Result<bool> {
    connection.query_row(
        "SELECT EXISTS (SELECT 1 FROM revoked_keys WHERE public_key = ?1)",
        [public_key],
        |row| row.get(0),
    )
}

/// Whether the key whose id was `key_id` has been revoked.
///
/// # Errors
/// Fails on a database error.
pub fn is_revoked_id(connection: &Connection, key_id: u64) -> rusqlite::Result<bool> {
    connection.query_row(
        "SELECT EXISTS (SELECT 1 FROM revoked_keys WHERE key_id = ?1)",
        [key_id],
        |row| row.get(0),
    )
}

/// The keys revoked from member `member_id`, which a ban covers too.
///
/// # Errors
/// Fails on a database error.
pub fn revoked(connection: &Connection, member_id: u64) -> rusqlite::Result<Vec<String>> {
    let mut statement =
        connection.prepare("SELECT public_key FROM revoked_keys WHERE member_id = ?1")?;
    statement
        .query_map([member_id], |row| row.get(0))?
        .collect()
}

/// A key to revoke: member `member_id`'s key `key_id`, by `actor` (`None`
/// for the host).
#[derive(Debug, Clone, Copy)]
pub struct Revocation {
    pub member_id: u64,
    pub key_id: u64,
    pub actor: Option<u64>,
}

/// Moves the key from `member_keys` to `revoked_keys` (ADR 0031): its
/// sessions go with it, as do the sibling messages waiting for it or sent by
/// it; the device invitations it made and did not see used are revoked, and
/// any recovery change it asked for is cancelled, unless its wait is over.
/// Call it in the transaction that records the revocation. Returns whether the key was the
/// member's.
///
/// # Errors
/// Fails on a database error.
pub fn revoke(connection: &Connection, revocation: Revocation, now: i64) -> rusqlite::Result<bool> {
    let Revocation {
        member_id,
        key_id,
        actor,
    } = revocation;
    // The latest revocation of a key wins: one revoked from a member, who
    // joined again as another, keeps only the newer record.
    let moved = connection.execute(
        "INSERT OR REPLACE INTO revoked_keys \
             (public_key, member_id, key_id, revoked_at, revoked_by) \
         SELECT public_key, member_id, id, ?3, ?4 FROM member_keys \
         WHERE member_id = ?1 AND id = ?2",
        params![member_id, key_id, now, actor],
    )?;
    if moved == 0 {
        return Ok(false);
    }
    connection.execute(
        "DELETE FROM inbox WHERE member_id = ?1 AND (to_key = ?2 OR from_key = ?2)",
        params![member_id, key_id],
    )?;
    crate::enrollment::revoke_made_by_key(connection, key_id, now)?;
    crate::recovery::cancel_asked_by(connection, (member_id, key_id), now)?;
    // Its sessions go by their foreign key.
    connection.execute("DELETE FROM member_keys WHERE id = ?1", [key_id])?;
    Ok(true)
}

/// A key to add to an existing member, through a device invitation or a
/// recovery link.
#[derive(Debug, Clone, Copy)]
pub struct NewKey<'a> {
    pub public_key: &'a str,
    pub member_id: u64,
    pub label: Option<&'a str>,
    pub enrolled_via: EnrolledVia,
    /// The key whose device invitation enrolled this one.
    pub added_by: Option<u64>,
}

/// Adds the key and returns its device id, a new one even for a key revoked
/// from the member before: that record goes, since the key is theirs again.
///
/// # Errors
/// Fails on a database error, including when the key is a member's already.
pub fn add(connection: &Connection, key: NewKey<'_>, now: i64) -> rusqlite::Result<u64> {
    connection.execute(
        "DELETE FROM revoked_keys WHERE public_key = ?1 AND member_id = ?2",
        params![key.public_key, key.member_id],
    )?;
    connection.query_row(
        "INSERT INTO member_keys (public_key, member_id, added_at, label, enrolled_via, added_by) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id",
        params![
            key.public_key,
            key.member_id,
            now,
            key.label,
            key.enrolled_via.as_str(),
            key.added_by,
        ],
        |row| Ok(row.get::<_, i64>(0)?.unsigned_abs()),
    )
}

/// The member `public_key` was revoked from, if it was.
///
/// # Errors
/// Fails on a database error.
pub fn revoked_from(connection: &Connection, public_key: &str) -> rusqlite::Result<Option<u64>> {
    connection
        .query_row(
            "SELECT member_id FROM revoked_keys WHERE public_key = ?1",
            [public_key],
            |row| row.get(0),
        )
        .optional()
}

#[cfg(test)]
mod tests;
