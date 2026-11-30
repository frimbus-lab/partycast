//! Invitations: codes that let a new key become a member with a given role.
//! The link format is specified in `docs/spec/joining.md`.

use data_encoding::BASE32_NOPAD;
use partycast_identity::{Fingerprint, Origin};
use partycast_protocol::{AuditAction, Invitation, Role};
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::{audit, token};

const COLUMNS: &str = "id, role, uses, max_uses, expires_at, created_by, created_at";

/// Not revoked, expired or used up, with `?1` the current time.
const USABLE: &str = "revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?1) \
     AND (max_uses IS NULL OR uses < max_uses)";

/// 80 random bits: far beyond online guessing, short enough for a chat message.
const CODE_BYTES: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NewInvitation {
    /// The role a member who joins with it receives.
    pub role: Role,
    /// `None` allows any number of uses.
    pub max_uses: Option<u32>,
    /// Unix seconds; `None` never expires.
    pub expires_at: Option<i64>,
}

/// Stores an invitation and returns it with its code. `created_by` is `None`
/// when the host creates it from the command line.
///
/// # Errors
/// Fails on a database error or when no randomness is available.
pub fn create(
    connection: &Connection,
    invitation: &NewInvitation,
    created_by: Option<u64>,
    now: i64,
) -> anyhow::Result<(Invitation, String)> {
    let code = generate_code()?;
    let invitation = connection.query_row(
        &format!(
            "INSERT INTO invitations (code_hash, role, max_uses, expires_at, created_by, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING {COLUMNS}"
        ),
        params![
            token::hash(&code),
            invitation.role.as_str(),
            invitation.max_uses,
            invitation.expires_at,
            created_by,
            now,
        ],
        from_row,
    )?;
    Ok((invitation, code))
}

/// The audit entry for a new invitation.
pub fn created(invitation: &Invitation, actor: Option<u64>) -> audit::Change<'static> {
    audit::Change {
        actor,
        action: AuditAction::InvitationCreated,
        target: Some(invitation.id),
        detail: Some(invitation.role.as_str()),
    }
}

/// Invitations that can still be used, newest first.
///
/// # Errors
/// Fails on a database error.
pub fn list_usable(connection: &Connection, now: i64) -> rusqlite::Result<Vec<Invitation>> {
    let creator = crate::members::former_nickname("invitations.created_by");
    let mut statement = connection.prepare(&format!(
        "SELECT {COLUMNS}, {creator} FROM invitations WHERE {USABLE} ORDER BY id DESC"
    ))?;
    statement
        .query_map([now], |row| {
            let creator_nickname = row.get(7)?;
            Ok(Invitation {
                creator_nickname,
                ..from_row(row)?
            })
        })?
        .collect()
}

/// Revokes the usable invitations member `creator` made, as when they are
/// removed (chat.md §9). Returns their ids.
///
/// # Errors
/// Fails on a database error.
pub fn revoke_by(connection: &Connection, creator: u64, now: i64) -> rusqlite::Result<Vec<u64>> {
    let mut statement = connection.prepare(&format!(
        "UPDATE invitations SET revoked_at = ?1 WHERE created_by = ?2 AND {USABLE} RETURNING id"
    ))?;
    statement
        .query_map(params![now, creator], |row| row.get(0))?
        .collect()
}

/// Revokes the usable invitations member `creator` made, as `actor`, and
/// records each revocation: when the creator is kicked, banned or made a new
/// member, their invitations no longer vouch for anyone (ADR 0022, 0024).
///
/// # Errors
/// Fails on a database error.
pub fn revoke_all_by(
    connection: &Connection,
    (actor, creator): (u64, u64),
    now: i64,
) -> rusqlite::Result<()> {
    for invitation in revoke_by(connection, creator, now)? {
        let change = audit::Change {
            actor: Some(actor),
            action: AuditAction::InvitationRevoked,
            target: Some(invitation),
            detail: None,
        };
        audit::record(connection, change, now)?;
    }
    Ok(())
}

/// Revokes an invitation. Returns whether it existed and was not yet revoked.
///
/// # Errors
/// Fails on a database error.
pub fn revoke(connection: &Connection, id: u64, now: i64) -> rusqlite::Result<bool> {
    let changed = connection.execute(
        "UPDATE invitations SET revoked_at = ?2 WHERE id = ?1 AND revoked_at IS NULL",
        params![id, now],
    )?;
    Ok(changed > 0)
}

/// Uses `code` (in any letter case) once and returns the role it grants, or `None` if it is
/// unknown, revoked, expired or used up. Run it in the transaction that
/// creates the member, so a failed join does not spend a use.
///
/// # Errors
/// Fails on a database error.
pub fn redeem(connection: &Connection, code: &str, now: i64) -> rusqlite::Result<Option<Role>> {
    let role: Option<String> = connection
        .query_row(
            &format!(
                "UPDATE invitations SET uses = uses + 1 \
             WHERE code_hash = ?2 AND {USABLE} RETURNING role"
            ),
            params![now, token::hash(&code.to_ascii_lowercase())],
            |row| row.get(0),
        )
        .optional()?;
    Ok(role.as_deref().and_then(Role::from_name))
}

/// The web form of an invitation link: `<origin>/i/<code>#<fingerprint>`.
pub fn link(origin: &Origin, code: &str, server: &Fingerprint) -> String {
    format!("{origin}/i/{code}#{server}")
}

fn from_row(row: &Row<'_>) -> rusqlite::Result<Invitation> {
    let role: String = row.get(1)?;
    Ok(Invitation {
        id: row.get(0)?,
        role: Role::from_name(&role).unwrap_or(Role::Member),
        uses: row.get(2)?,
        max_uses: row.get(3)?,
        expires_at: row.get(4)?,
        created_by: row.get(5)?,
        creator_nickname: None,
        created_at: row.get(6)?,
    })
}

fn generate_code() -> anyhow::Result<String> {
    // Base32 rather than base64url: case-insensitive and free of `-` and `_`,
    // which chat apps tend to break links on.
    Ok(BASE32_NOPAD
        .encode(&token::random::<CODE_BYTES>()?)
        .to_ascii_lowercase())
}

#[cfg(test)]
mod properties;
