//! A member's phrase as they see it (`Recovery`), with whether a key may
//! approve its pending change.

use partycast_protocol::{PendingRecovery, Recovery, RecoveryAction};
use rusqlite::Connection;

use super::{Action, Pending, current, may_approve};
use crate::devices;

/// Member `member_id`'s phrase in effect at `now`, with `approvable` for
/// key `key` (`None`: no key may).
///
/// # Errors
/// Fails on a database error.
pub fn view(
    connection: &Connection,
    member_id: u64,
    key: Option<u64>,
    now: i64,
) -> rusqlite::Result<Recovery> {
    let phrase = current(connection, member_id, now)?;
    let pending = match phrase.pending {
        Some(pending) => {
            let approvable = match key {
                Some(key) => approvable(connection, (member_id, key), &pending, now)?,
                None => false,
            };
            Some(PendingRecovery {
                action: wire(pending.action),
                effective_at: pending.effective_at().unsigned_abs(),
                requested_by: pending.by_key,
                approvable,
            })
        }
        None => None,
    };
    Ok(Recovery {
        set: phrase.commitment.is_some(),
        created_at: phrase.created_at.map(i64::unsigned_abs),
        created_by: phrase.created_by_key,
        pending,
    })
}

/// The keys of member `member_id` that may approve their pending change at
/// `now`.
///
/// # Errors
/// Fails on a database error.
pub fn approvers(connection: &Connection, member_id: u64, now: i64) -> rusqlite::Result<Vec<u64>> {
    let Some(pending) = current(connection, member_id, now)?.pending else {
        return Ok(Vec::new());
    };
    let mut keys = Vec::new();
    for key in devices::key_ids(connection, member_id)? {
        if approvable(connection, (member_id, key), &pending, now)? {
            keys.push(key);
        }
    }
    Ok(keys)
}

fn approvable(
    connection: &Connection,
    (member_id, key): (u64, u64),
    pending: &Pending,
    now: i64,
) -> rusqlite::Result<bool> {
    let approver = devices::added_at(connection, member_id, key)?;
    let requester = devices::added_at(connection, member_id, pending.by_key)?;
    Ok(approver.is_some_and(|added_at| may_approve(pending, (key, added_at), requester, now)))
}

const fn wire(action: Action) -> RecoveryAction {
    match action {
        Action::Set => RecoveryAction::Set,
        Action::Replace => RecoveryAction::Replace,
        Action::Remove => RecoveryAction::Remove,
    }
}
