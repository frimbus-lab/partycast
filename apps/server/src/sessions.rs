//! Opaque session tokens, stored only as hashes. A session belongs to the key
//! that signed in, so revoking a device key ends its sessions.

use partycast_protocol::Member;
use rusqlite::{Connection, OptionalExtension, params};

use crate::{members, token};

/// How long a session lasts. Clients sign in again before it ends.
pub const LIFETIME_SECONDS: i64 = 24 * 60 * 60;

/// A new session for `public_key`. Returns the token and its expiry.
///
/// # Errors
/// Fails on a database error or when no randomness is available.
pub fn create(
    connection: &Connection,
    public_key: &str,
    now: i64,
) -> anyhow::Result<(String, i64)> {
    // Expired sessions are useless; clearing them here keeps the table small
    // without a background task.
    connection.execute("DELETE FROM sessions WHERE expires_at <= ?1", [now])?;
    let token = token::generate::<32>()?;
    let expires_at = now + LIFETIME_SECONDS;
    connection.execute(
        "INSERT INTO sessions (token_hash, public_key, created_at, expires_at) \
         VALUES (?1, ?2, ?3, ?4)",
        params![token::hash(&token), public_key, now, expires_at],
    )?;
    Ok((token, expires_at))
}

/// The key a session signed in with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionKey {
    /// Its id in `member_keys`, `Device.id`.
    pub id: u64,
    pub public_key: String,
}

/// A live session: its member and its key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Signed {
    pub member: Member,
    pub key: SessionKey,
}

/// The member a live session token belongs to, and the key it signed in with.
///
/// # Errors
/// Fails on a database error.
pub fn authenticate(
    connection: &Connection,
    token: &str,
    now: i64,
) -> rusqlite::Result<Option<Signed>> {
    connection
        .query_row(
            &format!(
                "SELECT {}, member_keys.id, member_keys.public_key FROM sessions \
                 JOIN member_keys ON member_keys.public_key = sessions.public_key \
                 JOIN members ON members.id = member_keys.member_id \
                 WHERE sessions.token_hash = ?1 AND sessions.expires_at > ?2",
                members::COLUMNS
            ),
            params![token::hash(token), now],
            |row| {
                let key = SessionKey {
                    id: row.get::<_, i64>(5)?.unsigned_abs(),
                    public_key: row.get(6)?,
                };
                let member = members::from_row(row)?;
                Ok(Signed { member, key })
            },
        )
        .optional()
}

/// Ends the session `token` belongs to. Unknown tokens are ignored.
///
/// # Errors
/// Fails on a database error.
pub fn delete(connection: &Connection, token: &str) -> rusqlite::Result<()> {
    connection.execute(
        "DELETE FROM sessions WHERE token_hash = ?1",
        [token::hash(token)],
    )?;
    Ok(())
}

#[cfg(test)]
mod properties;
