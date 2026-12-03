//! A member's recovery phrase on this server (ADR 0033, chat.md §14): the
//! commitment in effect, a change waiting seven days, and the sealed snapshot
//! of their servers. Only commitments are stored, never anything a phrase
//! could be derived from.
//!
//! A pending change takes effect when its wait ends, whether or not anything
//! writes it: reads go through [`Phrase::at`], and [`find_member`] applies
//! the same rule in SQL. Writes first [`settle`] the member's row, so what is
//! stored catches up with what is in effect.

mod change;
mod rules;
mod view;

use partycast_protocol::AuditAction;
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::audit;
pub use change::{
    Outcome, Refusal, approve, cancel, cancel_asked_by, remove_now, replace_now, request,
};
pub use rules::{Action, Commitment, Pending, Phrase, WAIT, may_approve, only_key};
pub use view::{approvers, view};

/// The largest sealed snapshot, decoded (identity §14.6).
pub const MAX_SNAPSHOT: usize = partycast_identity::MAX_SNAPSHOT_SEALED;

const COLUMNS: &str = "commitment, created_at, created_by_key, \
    pending_action, pending_commitment, pending_at, pending_by_key";

/// Member `member_id`'s phrase as stored, which may lag what is in effect.
///
/// # Errors
/// Fails on a database error.
pub fn load(connection: &Connection, member_id: u64) -> rusqlite::Result<Phrase> {
    let phrase = connection
        .query_row(
            &format!("SELECT {COLUMNS} FROM recovery WHERE member_id = ?1"),
            [member_id],
            from_row,
        )
        .optional()?;
    Ok(phrase.unwrap_or_default())
}

/// Member `member_id`'s phrase in effect at `now`.
///
/// # Errors
/// Fails on a database error.
pub fn current(connection: &Connection, member_id: u64, now: i64) -> rusqlite::Result<Phrase> {
    Ok(load(connection, member_id)?.at(now))
}

fn from_row(row: &Row<'_>) -> rusqlite::Result<Phrase> {
    let commitment = |index| -> rusqlite::Result<Option<Commitment>> {
        let bytes: Option<Vec<u8>> = row.get(index)?;
        Ok(bytes.and_then(|bytes| bytes.try_into().ok().map(Commitment)))
    };
    let action: Option<String> = row.get(3)?;
    let pending = match action.as_deref().and_then(Action::from_name) {
        Some(action) => Some(Pending {
            action,
            commitment: commitment(4)?,
            at: row.get(5)?,
            by_key: row.get(6)?,
        }),
        None => None,
    };
    Ok(Phrase {
        commitment: commitment(0)?,
        created_at: row.get(1)?,
        created_by_key: row.get(2)?,
        pending,
    })
}

/// Stores `phrase` as member `member_id`'s, keeping their snapshot.
fn store(connection: &Connection, member_id: u64, phrase: &Phrase) -> rusqlite::Result<()> {
    let pending = phrase.pending.as_ref();
    connection.execute(
        &format!(
            "INSERT INTO recovery (member_id, {COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
             ON CONFLICT (member_id) DO UPDATE SET commitment = ?2, created_at = ?3, \
                 created_by_key = ?4, pending_action = ?5, pending_commitment = ?6, \
                 pending_at = ?7, pending_by_key = ?8"
        ),
        params![
            member_id,
            phrase.commitment.as_ref().map(|commitment| commitment.0),
            phrase.created_at,
            phrase.created_by_key,
            pending.map(|pending| pending.action.as_str()),
            pending.and_then(|pending| pending.commitment.as_ref().map(|new| new.0)),
            pending.map(|pending| pending.at),
            pending.map(|pending| pending.by_key),
        ],
    )?;
    Ok(())
}

/// Stores the change of member `member_id` whose wait is over, if any, and
/// records it in the audit log at the time it took effect. Returns whether
/// there was one.
///
/// # Errors
/// Fails on a database error.
pub fn settle(connection: &Connection, member_id: u64, now: i64) -> rusqlite::Result<bool> {
    let stored = load(connection, member_id)?;
    let Some(pending) = stored.pending.clone().filter(|pending| pending.is_due(now)) else {
        return Ok(false);
    };
    let (action, at) = (pending.action, pending.effective_at());
    store(connection, member_id, &stored.at(now))?;
    let audited = match action {
        Action::Set => AuditAction::RecoverySet,
        Action::Replace => AuditAction::RecoveryReplaced,
        Action::Remove => {
            clear_snapshot(connection, member_id)?;
            AuditAction::RecoveryRemoved
        }
    };
    record(
        connection,
        (Some(member_id), member_id),
        (audited, None),
        at,
    )?;
    Ok(true)
}

/// The member whose phrase in effect at `now` has `commitment`. One query
/// whatever the answer, which reads every row, so neither the answer nor its
/// timing tells an unknown commitment from a removed or pending one.
///
/// # Errors
/// Fails on a database error.
pub fn find_member(
    connection: &Connection,
    commitment: &Commitment,
    now: i64,
) -> rusqlite::Result<Option<u64>> {
    connection
        .query_row(
            "SELECT member_id FROM recovery \
             WHERE (commitment = ?1 AND NOT (pending_action IS NOT NULL AND pending_at <= ?2)) \
                OR (pending_commitment = ?1 \
                    AND pending_action IN ('set', 'replace') AND pending_at <= ?2) \
             LIMIT 1",
            params![commitment.0, now - WAIT],
            |row| row.get(0),
        )
        .optional()
}

/// Whether a member other than `member_id` has `commitment` in effect or
/// pending: one phrase recovers one membership.
///
/// # Errors
/// Fails on a database error.
pub fn taken(
    connection: &Connection,
    member_id: u64,
    commitment: &Commitment,
) -> rusqlite::Result<bool> {
    connection.query_row(
        "SELECT EXISTS (SELECT 1 FROM recovery WHERE member_id != ?1 \
             AND (commitment = ?2 OR pending_commitment = ?2))",
        params![member_id, commitment.0],
        |row| row.get(0),
    )
}

/// Stores member `member_id`'s sealed snapshot, replacing the last.
///
/// # Errors
/// Fails on a database error.
pub fn put_snapshot(
    connection: &Connection,
    member_id: u64,
    sealed: &[u8],
    now: i64,
) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO recovery (member_id, snapshot, snapshot_at) VALUES (?1, ?2, ?3) \
         ON CONFLICT (member_id) DO UPDATE SET snapshot = ?2, snapshot_at = ?3",
        params![member_id, sealed, now],
    )?;
    Ok(())
}

/// Member `member_id`'s sealed snapshot, if a device wrote one.
///
/// # Errors
/// Fails on a database error.
pub fn snapshot(connection: &Connection, member_id: u64) -> rusqlite::Result<Option<Vec<u8>>> {
    let snapshot = connection
        .query_row(
            "SELECT snapshot FROM recovery WHERE member_id = ?1",
            [member_id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(snapshot.flatten())
}

fn clear_snapshot(connection: &Connection, member_id: u64) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE recovery SET snapshot = NULL, snapshot_at = NULL WHERE member_id = ?1",
        [member_id],
    )?;
    Ok(())
}

/// Records `action` by `actor` (`None` for the host) on member `member_id`'s
/// phrase. Never the commitment.
fn record(
    connection: &Connection,
    (actor, member_id): (Option<u64>, u64),
    (action, detail): (AuditAction, Option<&str>),
    at: i64,
) -> rusqlite::Result<()> {
    let change = audit::Change {
        actor,
        action,
        target: Some(member_id),
        detail,
    };
    audit::record(connection, change, at)
}

#[cfg(test)]
mod tests;
