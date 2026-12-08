//! Renaming and revoking devices, each in one transaction that announces the
//! member's new device list to their own connections (ADR 0031).

use partycast_protocol::{AuditAction, Device, Recovery};
use rusqlite::Connection;
use tokio::time::Instant;

use super::super::recovery::shared_view;
use super::super::{ApiError, Authenticated, current_role};
use crate::devices::{self, Revocation};
use crate::http::AppState;
use crate::{audit, members, permissions, recovery};

/// Who revokes, which decides the rules.
#[derive(Debug, Clone, Copy)]
pub(super) enum By {
    /// The member, from the session signed in with `session_key`. They may
    /// not revoke their last key.
    Member { session_key: u64 },
    /// A moderator, under the rank rules of kicking. They may revoke the
    /// member's last key.
    Moderator,
}

/// Member `member_id`'s key `key_id`, revoked by `actor`.
#[derive(Debug, Clone, Copy)]
pub(super) struct Revoke {
    pub actor: u64,
    pub member_id: u64,
    pub key_id: u64,
    pub by: By,
}

/// Refuses unless `actor_id` may see and revoke member `member_id`'s
/// devices as a moderator: they may kick them, so they are not that member.
///
/// # Errors
/// `forbidden`, or `not_found` for no such member.
pub(super) fn may_moderate(
    connection: &Connection,
    actor_id: u64,
    member_id: u64,
) -> Result<(), ApiError> {
    let actor = current_role(connection, actor_id)?;
    if !permissions::allows(actor, permissions::Permission::RemoveMembers) {
        return Err(ApiError::forbidden());
    }
    let member = members::get(connection, member_id)?.ok_or(ApiError::missing("member"))?;
    if actor_id == member_id || !permissions::can_remove(actor, member.role) {
        return Err(ApiError::forbidden());
    }
    Ok(())
}

/// Revokes the key, then removes the member's voice participant: a
/// participant is a member, so another of their devices in voice rejoins.
pub(super) async fn revoke(state: &AppState, revoke: Revoke) -> Result<(), ApiError> {
    let now = state.now();
    let voice = state
        .transact(
            move |transaction| revoke_key(transaction, revoke, now),
            move |hub, (list, recovery)| {
                if let Some((recovery, approvers)) = recovery {
                    hub.recovery_updated(revoke.member_id, recovery, approvers);
                }
                hub.devices_updated(revoke.member_id, list, Some(revoke.key_id));
                hub.voice(|voice| voice.remove(revoke.member_id, Instant::now()))
            },
        )
        .await?;
    if let Some(livekit) = &state.voice {
        livekit.perform(voice);
    }
    crate::watch::settle(state, revoke.member_id).await;
    Ok(())
}

/// What revoking a key leaves to announce: the member's devices and, when
/// the key had asked for a recovery change, which goes with it, what
/// [`shared_view`] gives of their phrase.
type Revoked = (Vec<Device>, Option<(Recovery, Vec<u64>)>);

fn revoke_key(connection: &Connection, revoke: Revoke, now: i64) -> Result<Revoked, ApiError> {
    check(connection, revoke)?;
    let revocation = Revocation {
        member_id: revoke.member_id,
        key_id: revoke.key_id,
        actor: Some(revoke.actor),
    };
    let (member_id, key_id) = (revoke.member_id, revoke.key_id);
    let asked = recovery::current(connection, member_id, now)?.pending;
    devices::revoke(connection, revocation, now)?;
    record(connection, revocation, now)?;
    let list = devices::list(connection, member_id, None)?;
    let cancelled = asked.is_some_and(|pending| pending.by_key == key_id);
    let recovery = (cancelled.then(|| shared_view(connection, member_id, now))).transpose()?;
    Ok((list, recovery))
}

/// Records the revocation in the audit log: the key's device id, never the
/// key.
fn record(connection: &Connection, revocation: Revocation, now: i64) -> rusqlite::Result<()> {
    let detail = revocation.key_id.to_string();
    let change = audit::Change {
        actor: revocation.actor,
        action: AuditAction::DeviceRevoked,
        target: Some(revocation.member_id),
        detail: Some(&detail),
    };
    audit::record(connection, change, now)
}

/// Refuses a revocation its rules do not allow, or of a key that is not the
/// member's.
fn check(connection: &Connection, revoke: Revoke) -> Result<(), ApiError> {
    let Revoke {
        actor,
        member_id,
        key_id,
        by,
    } = revoke;
    match by {
        By::Member { session_key } => still_signed_in(connection, member_id, session_key)?,
        By::Moderator => may_moderate(connection, actor, member_id)?,
    }
    if !devices::is_enrolled(connection, member_id, key_id)? {
        return Err(ApiError::missing("device"));
    }
    let own = matches!(by, By::Member { .. });
    if own && devices::count(connection, member_id)? <= 1 {
        return Err(ApiError::last_device());
    }
    Ok(())
}

/// Refuses a session whose key was revoked while its request was on the way.
pub(in crate::api) fn still_signed_in(
    connection: &Connection,
    member_id: u64,
    key: u64,
) -> Result<(), ApiError> {
    if devices::is_enrolled(connection, member_id, key)? {
        Ok(())
    } else {
        Err(ApiError::unauthorized())
    }
}

/// Renames the session member's device `key_id` and announces the new list.
pub(super) async fn rename(
    state: &AppState,
    (session, key_id): (&Authenticated, u64),
    label: String,
) -> Result<Device, ApiError> {
    let (member_id, session_key) = (session.member.id, session.key.id);
    state
        .transact(
            move |transaction| {
                still_signed_in(transaction, member_id, session_key)?;
                if !devices::rename(transaction, (member_id, key_id), &label)? {
                    return Err(ApiError::missing("device"));
                }
                Ok(devices::list(transaction, member_id, Some(session_key))?)
            },
            move |hub, list| {
                let device = list.iter().find(|device| device.id == key_id).cloned();
                hub.devices_updated(member_id, list, None);
                device
            },
        )
        .await?
        .ok_or_else(|| ApiError::missing("device"))
}
