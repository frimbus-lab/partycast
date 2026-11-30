//! The audit log: administrative changes, written in the same transaction as
//! the change itself so the two never disagree.

use partycast_protocol::{AuditAction, AuditEntry};
use rusqlite::{Connection, params};

/// One change to record.
#[derive(Debug, Clone, Copy)]
pub struct Change<'a> {
    /// `None` for the host acting from the command line.
    pub actor: Option<u64>,
    pub action: AuditAction,
    pub target: Option<u64>,
    pub detail: Option<&'a str>,
}

/// # Errors
/// Fails on a database error.
pub fn record(connection: &Connection, change: Change<'_>, now: i64) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO audit_log (at, actor_id, action, target_id, detail) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            now,
            change.actor,
            change.action.as_str(),
            change.target,
            change.detail
        ],
    )?;
    Ok(())
}

/// Up to `limit` entries older than `before`, newest first.
///
/// # Errors
/// Fails on a database error.
pub fn list(
    connection: &Connection,
    before: Option<u64>,
    limit: u32,
) -> rusqlite::Result<Vec<AuditEntry>> {
    let mut statement = connection.prepare(&format!(
        "SELECT id, at, actor_id, action, target_id, detail, {} FROM audit_log \
         WHERE id < ?1 ORDER BY id DESC LIMIT ?2",
        crate::members::former_nickname("audit_log.actor_id")
    ))?;
    let before = before.unwrap_or(i64::MAX.unsigned_abs());
    statement
        .query_map(params![before, limit], |row| {
            let action: String = row.get(3)?;
            Ok(AuditEntry {
                id: row.get(0)?,
                at: row.get(1)?,
                actor_id: row.get(2)?,
                actor_nickname: row.get(6)?,
                action: AuditAction::from_name(&action),
                target_id: row.get(4)?,
                detail: row.get(5)?,
            })
        })?
        .collect()
}
