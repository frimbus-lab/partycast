//! Device invitations and recovery links (ADR 0029, 0034, joining §5): codes
//! bound to an existing member that enroll another key for them, used once,
//! stored only as hashes. The codes and their hashes are those of identity
//! §13 ([`EnrollmentCode`]).

use partycast_identity::EnrollmentCode;
use partycast_protocol::{AuditAction, EnrolledVia, RecoveryLinkInfo};
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::{audit, token};

/// Not used, revoked or expired, with `?1` the current time.
const USABLE: &str = "used_at IS NULL AND revoked_at IS NULL AND expires_at > ?1";

/// The longest a device invitation lasts, and its default (ADR 0029).
pub const DEVICE_LIFETIME: u64 = 30 * 24 * 60 * 60;
/// The longest a recovery link lasts (ADR 0034).
pub const RECOVERY_MAX_LIFETIME: u64 = 7 * 24 * 60 * 60;
/// How long a recovery link lasts unless its creator says otherwise.
pub const RECOVERY_LIFETIME: u64 = 24 * 60 * 60;
/// The shortest lifetime either may be given.
pub const MIN_LIFETIME: u64 = 60;

/// Which of the two a code is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// A member's own, for another of their devices.
    Device,
    /// An admin's or the host's, for another member.
    Recovery,
}

impl Kind {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Device => "device",
            Self::Recovery => "recovery",
        }
    }

    /// How a key it enrolls is listed.
    pub const fn enrolled_via(self) -> EnrolledVia {
        match self {
            Self::Device => EnrolledVia::Device,
            Self::Recovery => EnrolledVia::RecoveryLink,
        }
    }
}

/// A code to create.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NewCode {
    pub member_id: u64,
    pub kind: Kind,
    /// The member who makes it; `None` for the host.
    pub created_by: Option<u64>,
    /// The key that makes a device invitation.
    pub created_by_key: Option<u64>,
    /// Unix seconds.
    pub expires_at: i64,
    pub sign_out_devices: bool,
}

/// Stores a code and returns its id and the code, which is never stored.
///
/// # Errors
/// Fails on a database error or when no randomness is available.
pub fn create(
    connection: &Connection,
    code: &NewCode,
    now: i64,
) -> anyhow::Result<(u64, EnrollmentCode)> {
    let secret = EnrollmentCode::from_bytes(&token::random()?);
    let id = connection.query_row(
        "INSERT INTO device_invitations (code_hash, member_id, kind, created_by, \
             created_by_key, created_at, expires_at, sign_out_devices) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING id",
        params![
            secret.hash(),
            code.member_id,
            code.kind.as_str(),
            code.created_by,
            code.created_by_key,
            now,
            code.expires_at,
            code.sign_out_devices,
        ],
        |row| row.get(0),
    )?;
    Ok((id, secret))
}

/// Creates recovery link `code`, revoking the member's earlier usable ones
/// first so that they have at most one (ADR 0034), and records both in the
/// audit log. Returns the new link's id and code.
///
/// # Errors
/// Fails on a database error or when no randomness is available.
pub fn issue_recovery(
    connection: &Connection,
    code: &NewCode,
    now: i64,
) -> anyhow::Result<(u64, EnrollmentCode)> {
    let link = |id| (code.member_id, id);
    for earlier in revoke_recovery_of(connection, code.member_id, now)? {
        let change = (AuditAction::RecoveryLinkRevoked, link(earlier));
        record_link(connection, code.created_by, change, now)?;
    }
    let (id, secret) = create(connection, code, now)?;
    let change = (AuditAction::RecoveryLinkCreated, link(id));
    record_link(connection, code.created_by, change, now)?;
    Ok((id, secret))
}

/// Records `action` on recovery link `link_id` of member `member_id`, by
/// `actor` (`None` for the host): the member is the target and the link's id
/// the detail, never its code.
///
/// # Errors
/// Fails on a database error.
pub fn record_link(
    connection: &Connection,
    actor: Option<u64>,
    (action, (member_id, link_id)): (AuditAction, (u64, u64)),
    now: i64,
) -> rusqlite::Result<()> {
    let detail = link_id.to_string();
    let change = audit::Change {
        actor,
        action,
        target: Some(member_id),
        detail: Some(&detail),
    };
    audit::record(connection, change, now)
}

/// A code that can be used now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Usable {
    pub id: u64,
    pub member_id: u64,
    pub kind: Kind,
    /// The member who made it; `None` for the host.
    pub created_by: Option<u64>,
    pub created_by_key: Option<u64>,
    pub sign_out_devices: bool,
}

/// The usable code `text`, in any letter case. Unknown, used, revoked and
/// expired codes are all one indexed lookup that finds nothing, so neither
/// the answer nor its timing tells them apart; a malformed one is not looked
/// up.
///
/// # Errors
/// Fails on a database error.
pub fn find(connection: &Connection, text: &str, now: i64) -> rusqlite::Result<Option<Usable>> {
    let Ok(code) = text.parse::<EnrollmentCode>() else {
        return Ok(None);
    };
    connection
        .query_row(
            &format!(
                "SELECT id, member_id, kind, created_by, created_by_key, sign_out_devices \
                 FROM device_invitations WHERE code_hash = ?2 AND {USABLE}"
            ),
            params![now, code.hash()],
            |row| {
                let kind: String = row.get(2)?;
                Ok(Usable {
                    id: row.get(0)?,
                    member_id: row.get(1)?,
                    kind: if kind == "recovery" {
                        Kind::Recovery
                    } else {
                        Kind::Device
                    },
                    created_by: row.get(3)?,
                    created_by_key: row.get(4)?,
                    sign_out_devices: row.get(5)?,
                })
            },
        )
        .optional()
}

/// Marks code `id` used by key `key_id`. Run it in the transaction that
/// enrolls the key, so a refused enrollment spends nothing.
///
/// # Errors
/// Fails on a database error.
pub fn spend(connection: &Connection, id: u64, key_id: u64, now: i64) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE device_invitations SET used_at = ?2, used_by_key = ?3 WHERE id = ?1",
        params![id, now, key_id],
    )?;
    Ok(())
}

/// The recovery links that can still be used, newest first.
///
/// # Errors
/// Fails on a database error.
pub fn list_recovery(connection: &Connection, now: i64) -> rusqlite::Result<Vec<RecoveryLinkInfo>> {
    let mut statement = connection.prepare(&format!(
        "SELECT id, member_id, created_by, created_at, expires_at, sign_out_devices \
         FROM device_invitations WHERE kind = 'recovery' AND {USABLE} ORDER BY id DESC"
    ))?;
    statement.query_map([now], link_from_row)?.collect()
}

fn link_from_row(row: &Row<'_>) -> rusqlite::Result<RecoveryLinkInfo> {
    Ok(RecoveryLinkInfo {
        id: row.get(0)?,
        member_id: row.get(1)?,
        created_by: row.get(2)?,
        created_at: row.get::<_, i64>(3)?.unsigned_abs(),
        expires_at: row.get::<_, i64>(4)?.unsigned_abs(),
        sign_out_devices: row.get(5)?,
    })
}

/// The member usable recovery link `id` recovers, if it is one.
///
/// # Errors
/// Fails on a database error.
pub fn recovery_member(
    connection: &Connection,
    id: u64,
    now: i64,
) -> rusqlite::Result<Option<u64>> {
    connection
        .query_row(
            &format!(
                "SELECT member_id FROM device_invitations \
                 WHERE id = ?2 AND kind = 'recovery' AND {USABLE}"
            ),
            params![now, id],
            |row| row.get(0),
        )
        .optional()
}

/// Revokes the usable recovery links of member `member_id`, returning their
/// ids: a member has at most one usable link (ADR 0034).
///
/// # Errors
/// Fails on a database error.
pub fn revoke_recovery_of(
    connection: &Connection,
    member_id: u64,
    now: i64,
) -> rusqlite::Result<Vec<u64>> {
    revoke_where(
        connection,
        "kind = 'recovery' AND member_id = ?2",
        member_id,
        now,
    )
}

/// Revokes usable code `id`. Returns whether it was usable.
///
/// # Errors
/// Fails on a database error.
pub fn revoke(connection: &Connection, id: u64, now: i64) -> rusqlite::Result<bool> {
    Ok(!revoke_where(connection, "id = ?2", id, now)?.is_empty())
}

/// Revokes the usable device invitations key `key_id` made, as when it is
/// revoked: a lost device's invitations stop vouching for anyone.
///
/// # Errors
/// Fails on a database error.
pub fn revoke_made_by_key(connection: &Connection, key_id: u64, now: i64) -> rusqlite::Result<()> {
    revoke_where(
        connection,
        "kind = 'device' AND created_by_key = ?2",
        key_id,
        now,
    )?;
    Ok(())
}

fn revoke_where(
    connection: &Connection,
    condition: &str,
    value: u64,
    now: i64,
) -> rusqlite::Result<Vec<u64>> {
    let mut statement = connection.prepare(&format!(
        "UPDATE device_invitations SET revoked_at = ?1 \
         WHERE {condition} AND {USABLE} RETURNING id"
    ))?;
    statement
        .query_map(params![now, value], |row| row.get(0))?
        .collect()
}

/// Seconds of lifetime asked for, within `MIN_LIFETIME..=max`, or `default`.
/// `None` when out of range.
pub fn lifetime(asked: Option<u64>, default: u64, max: u64) -> Option<u64> {
    let seconds = asked.unwrap_or(default);
    (MIN_LIFETIME..=max).contains(&seconds).then_some(seconds)
}

#[cfg(test)]
mod tests;
