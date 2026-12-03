//! The password's row in `server_secrets` (data.md §2), and the audit
//! entries for changing it.

use partycast_protocol::{AuditAction, Role};
use rusqlite::{Connection, OptionalExtension, params};

use crate::audit;

/// What `server_secrets` holds. The hash never leaves the server.
#[derive(Clone, PartialEq, Eq)]
pub struct Stored {
    /// The Argon2id PHC string; `None` when no password is set.
    pub hash: Option<String>,
    /// The role people who join with the password get.
    pub role: Role,
    /// Unix seconds of the last change.
    pub changed_at: Option<i64>,
}

impl std::fmt::Debug for Stored {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Stored")
            .field("set", &self.hash.is_some())
            .field("role", &self.role)
            .field("changed_at", &self.changed_at)
            .finish()
    }
}

/// The roles a password may grant.
pub const fn is_password_role(role: Role) -> bool {
    matches!(role, Role::Member | Role::NewMember)
}

/// # Errors
/// Fails on a database error.
pub fn get(connection: &Connection) -> rusqlite::Result<Stored> {
    connection.query_row(
        "SELECT password_hash, password_role, password_changed_at FROM server_secrets WHERE id = 1",
        [],
        |row| {
            let role: String = row.get(1)?;
            Ok(Stored {
                hash: row.get(0)?,
                role: Role::from_name(&role).unwrap_or(Role::NewMember),
                changed_at: row.get(2)?,
            })
        },
    )
}

/// Whether a password is set.
///
/// # Errors
/// Fails on a database error.
pub fn is_set(connection: &Connection) -> rusqlite::Result<bool> {
    Ok(get(connection)?.hash.is_some())
}

/// Sets the password's hash and, if given, its role, as `actor` (`None`
/// for the host's command line), and records it. Returns the role it grants.
///
/// # Errors
/// Fails on a database error.
pub fn set(
    connection: &Connection,
    (hash, role): (&str, Option<Role>),
    actor: Option<u64>,
    now: i64,
) -> rusqlite::Result<Role> {
    let role: String = connection.query_row(
        "UPDATE server_secrets SET password_hash = ?1, \
         password_role = coalesce(?2, password_role), password_changed_at = ?3 \
         WHERE id = 1 RETURNING password_role",
        params![hash, role.map(Role::as_str), now],
        |row| row.get(0),
    )?;
    let role = Role::from_name(&role).unwrap_or(Role::NewMember);
    let change = audit::Change {
        actor,
        action: AuditAction::PasswordSet,
        target: None,
        detail: Some(role.as_str()),
    };
    audit::record(connection, change, now)?;
    Ok(role)
}

/// Removes the password as `actor`, and records it. Returns whether one
/// was set; removing none changes and records nothing.
///
/// # Errors
/// Fails on a database error.
pub fn remove(connection: &Connection, actor: Option<u64>, now: i64) -> rusqlite::Result<bool> {
    let removed = connection
        .query_row(
            "UPDATE server_secrets SET password_hash = NULL, password_changed_at = ?1 \
             WHERE id = 1 AND password_hash IS NOT NULL RETURNING id",
            [now],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if removed {
        let change = audit::Change {
            actor,
            action: AuditAction::PasswordRemoved,
            target: None,
            detail: None,
        };
        audit::record(connection, change, now)?;
    }
    Ok(removed)
}

/// Replaces hash `old` with `new`, made from the same password with the
/// current parameters. Changes nothing if the password changed meanwhile.
///
/// # Errors
/// Fails on a database error.
pub fn rehash(connection: &Connection, old: &str, new: &str) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE server_secrets SET password_hash = ?2 WHERE id = 1 AND password_hash = ?1",
        params![old, new],
    )?;
    Ok(())
}
