//! Changing a member's phrase (chat.md §14): asking for a change, which
//! takes effect at once or waits seven days; approving a pending first
//! phrase; cancelling a change; and the changes that need no wait, an admin's
//! removal and a recovery's new phrase.

use partycast_protocol::AuditAction;
use rusqlite::Connection;

use super::{
    Action, Commitment, Pending, Phrase, clear_snapshot, current, load, may_approve, only_key,
    record, settle, store, taken,
};
use crate::{devices, members};

/// How a change asked for went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// It took effect.
    Immediate,
    /// It waits seven days, or a second device's approval.
    Waits,
}

/// Why a change was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// There is no phrase to remove.
    NoPhrase,
    /// Another member has this commitment, in effect or pending.
    Taken,
    /// This key may not approve the pending change.
    NotAllowed,
}

/// Key `key_id` of member `member_id` asks to set or replace the phrase
/// with `new`, or to remove it with `None`. A first phrase takes effect at
/// once from a key that has been the member's only one for seven days, or
/// since they joined; every other change waits, replacing any change already
/// pending.
///
/// # Errors
/// Fails on a database error.
pub fn request(
    connection: &Connection,
    (member_id, key_id): (u64, u64),
    new: Option<Commitment>,
    now: i64,
) -> rusqlite::Result<Result<Outcome, Refusal>> {
    settle(connection, member_id, now)?;
    let phrase = load(connection, member_id)?;
    if let Some(new) = &new
        && taken(connection, member_id, new)?
    {
        return Ok(Err(Refusal::Taken));
    }
    let action = match (&new, &phrase.commitment) {
        (None, None) => return Ok(Err(Refusal::NoPhrase)),
        (None, Some(_)) => Action::Remove,
        (Some(_), Some(_)) => Action::Replace,
        (Some(_), None) => Action::Set,
    };
    if action == Action::Set && lone(connection, (member_id, key_id), now)? {
        set_now(connection, (member_id, key_id), new, now)?;
        let change = (AuditAction::RecoverySet, None);
        record(connection, (Some(member_id), member_id), change, now)?;
        return Ok(Ok(Outcome::Immediate));
    }
    let pending = Pending {
        action,
        commitment: new,
        at: now,
        by_key: key_id,
    };
    wait(connection, member_id, phrase, pending)?;
    Ok(Ok(Outcome::Waits))
}

/// Stores `pending` as member `member_id`'s change, in place of any other,
/// and records that it was asked for.
fn wait(
    connection: &Connection,
    member_id: u64,
    phrase: Phrase,
    pending: Pending,
) -> rusqlite::Result<()> {
    let (action, at) = (pending.action, pending.at);
    let waiting = Phrase {
        pending: Some(pending),
        ..phrase
    };
    store(connection, member_id, &waiting)?;
    let change = (AuditAction::RecoveryChangeRequested, Some(action.as_str()));
    record(connection, (Some(member_id), member_id), change, at)
}

/// Whether key `key_id` has been member `member_id`'s only one for seven
/// days, or since they joined, counting keys revoked since.
fn lone(
    connection: &Connection,
    (member_id, key_id): (u64, u64),
    now: i64,
) -> rusqlite::Result<bool> {
    let Some(member) = members::get(connection, member_id)? else {
        return Ok(false);
    };
    let Some(added_at) = devices::added_at(connection, member_id, key_id)? else {
        return Ok(false);
    };
    let others = devices::count(connection, member_id)?.saturating_sub(1);
    let revoked = devices::revoked_times(connection, member_id)?;
    let joined_at = member.joined_at.cast_signed();
    Ok(only_key(
        (added_at, joined_at),
        others as usize,
        &revoked,
        now,
    ))
}

/// Puts `new` in effect at once, set by key `key_id`, dropping any pending
/// change.
fn set_now(
    connection: &Connection,
    (member_id, key_id): (u64, u64),
    new: Option<Commitment>,
    now: i64,
) -> rusqlite::Result<()> {
    let phrase = Phrase {
        commitment: new,
        created_at: Some(now),
        created_by_key: Some(key_id),
        pending: None,
    };
    store(connection, member_id, &phrase)
}

/// Key `key_id` of member `member_id` approves their pending first phrase,
/// which takes effect at once.
///
/// # Errors
/// Fails on a database error.
pub fn approve(
    connection: &Connection,
    (member_id, key_id): (u64, u64),
    now: i64,
) -> rusqlite::Result<Result<(), Refusal>> {
    settle(connection, member_id, now)?;
    let Some(pending) = load(connection, member_id)?.pending else {
        return Ok(Err(Refusal::NotAllowed));
    };
    let approver = devices::added_at(connection, member_id, key_id)?;
    let requester = devices::added_at(connection, member_id, pending.by_key)?;
    let allowed =
        approver.is_some_and(|added_at| may_approve(&pending, (key_id, added_at), requester, now));
    if !allowed {
        return Ok(Err(Refusal::NotAllowed));
    }
    store(connection, member_id, &Phrase::applied(pending, now))?;
    let change = (AuditAction::RecoveryApproved, None);
    record(connection, (Some(member_id), member_id), change, now)?;
    Ok(Ok(()))
}

/// Cancels member `member_id`'s pending change. Returns whether there was
/// one.
///
/// # Errors
/// Fails on a database error.
pub fn cancel(connection: &Connection, member_id: u64, now: i64) -> rusqlite::Result<bool> {
    settle(connection, member_id, now)?;
    let phrase = load(connection, member_id)?;
    if phrase.pending.is_none() {
        return Ok(false);
    }
    let kept = Phrase {
        pending: None,
        ..phrase
    };
    store(connection, member_id, &kept)?;
    Ok(true)
}

/// Cancels member `member_id`'s pending change if key `key_id` asked for
/// it, as revoking that key does (chat.md §11). A change whose wait is over
/// has taken effect and stays. Returns whether one was cancelled.
///
/// # Errors
/// Fails on a database error.
pub fn cancel_asked_by(
    connection: &Connection,
    (member_id, key_id): (u64, u64),
    now: i64,
) -> rusqlite::Result<bool> {
    settle(connection, member_id, now)?;
    let phrase = load(connection, member_id)?;
    if phrase
        .pending
        .as_ref()
        .is_none_or(|pending| pending.by_key != key_id)
    {
        return Ok(false);
    }
    cancel(connection, member_id, now)
}

/// Removes member `member_id`'s phrase, any pending change and their
/// snapshot at once, by `actor` (`None` for the host). Returns whether there
/// was a phrase or a change.
///
/// # Errors
/// Fails on a database error.
pub fn remove_now(
    connection: &Connection,
    (actor, member_id): (Option<u64>, u64),
    now: i64,
) -> rusqlite::Result<bool> {
    let phrase = current(connection, member_id, now)?;
    if phrase == Phrase::default() {
        return Ok(false);
    }
    store(connection, member_id, &Phrase::default())?;
    clear_snapshot(connection, member_id)?;
    record(
        connection,
        (actor, member_id),
        (AuditAction::RecoveryRemoved, None),
        now,
    )?;
    Ok(true)
}

/// Replaces member `member_id`'s phrase with `new` at once, as recovering
/// with the old one does, by key `key_id`.
///
/// # Errors
/// Fails on a database error.
pub fn replace_now(
    connection: &Connection,
    (member_id, key_id): (u64, u64),
    new: Commitment,
    now: i64,
) -> rusqlite::Result<Result<(), Refusal>> {
    if taken(connection, member_id, &new)? {
        return Ok(Err(Refusal::Taken));
    }
    set_now(connection, (member_id, key_id), Some(new), now)?;
    let change = (AuditAction::RecoveryReplaced, None);
    record(connection, (Some(member_id), member_id), change, now)?;
    Ok(Ok(()))
}
