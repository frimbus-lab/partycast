//! Invitations: codes that let a new key become a member with a given role.
//! The link format is specified in `docs/spec/joining.md`.

use data_encoding::BASE32_NOPAD;
use partycast_identity::{Fingerprint, Origin};
use partycast_protocol::Role;
use rusqlite::{Connection, OptionalExtension, params};

use crate::token;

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

/// Stores an invitation and returns its code. `created_by` is `None` when the
/// host creates it from the command line.
///
/// # Errors
/// Fails on a database error or when no randomness is available.
pub fn create(
    connection: &Connection,
    invitation: &NewInvitation,
    created_by: Option<i64>,
    now: i64,
) -> anyhow::Result<String> {
    let code = generate_code()?;
    connection.execute(
        "INSERT INTO invitations (code_hash, role, max_uses, expires_at, created_by, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            token::hash(&code),
            invitation.role.as_str(),
            invitation.max_uses,
            invitation.expires_at,
            created_by,
            now,
        ],
    )?;
    Ok(code)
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
            "UPDATE invitations SET uses = uses + 1 \
             WHERE code_hash = ?1 AND revoked_at IS NULL \
               AND (expires_at IS NULL OR expires_at > ?2) \
               AND (max_uses IS NULL OR uses < max_uses) \
             RETURNING role",
            params![token::hash(&code.to_ascii_lowercase()), now],
            |row| row.get(0),
        )
        .optional()?;
    Ok(role.as_deref().and_then(Role::from_name))
}

/// The web form of an invitation link: `<origin>/i/<code>#<fingerprint>`.
pub fn link(origin: &Origin, code: &str, server: &Fingerprint) -> String {
    format!("{origin}/i/{code}#{server}")
}

fn generate_code() -> anyhow::Result<String> {
    // Base32 rather than base64url: case-insensitive and free of `-` and `_`,
    // which chat apps tend to break links on.
    Ok(BASE32_NOPAD
        .encode(&token::random::<CODE_BYTES>()?)
        .to_ascii_lowercase())
}
