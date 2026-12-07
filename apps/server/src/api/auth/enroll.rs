//! Signing in with `enroll` (joining §5): a device invitation or a recovery
//! link adds the key to the member it names. The server checks, in this
//! order, the signature, bans, the code (and, for a recovery link, that its
//! maker may still make one for the member), then the key: a key of the code's
//! member just signs in, a key of another member or revoked from one is
//! `key_in_use`, and any other key, or one revoked from this member, is
//! enrolled. Everything happens in the sign-in's transaction, so a refused
//! enrollment spends no code.

use partycast_protocol::{AuditAction, Device, Member, Session};
use rusqlite::{Connection, TransactionBehavior};
use tokio::time::Instant;

use super::{ApiError, open_session};
use crate::devices::{self, NewKey, Revocation};
use crate::enrollment::{self, Kind, Usable};
use crate::http::AppState;
use crate::realtime::Hub;
use crate::voice::state::Action;
use crate::{audit, bans, members, permissions};

/// Enrolls `key`, already verified, with `code`, and opens its session.
/// Then announces the member's new device list; a recovery link that signed
/// out their other devices closes those devices' connections and takes the
/// member out of voice, as revoking does.
pub(super) async fn sign_in(
    state: &AppState,
    (key, label): (String, Option<String>),
    code: String,
) -> Result<Session, ApiError> {
    let now = state.now();
    let (session, voice) = state
        .write(move |connection, hub| {
            let transaction =
                connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let enrolled = enroll(&transaction, (&key, label.as_deref()), &code, now)?;
            let session = open_session(&transaction, &key, enrolled.member().clone(), now)?;
            transaction.commit()?;
            Ok((session, announce(hub, enrolled)))
        })
        .await?;
    if let Some(livekit) = &state.voice {
        livekit.perform(voice);
    }
    crate::watch::settle(state, session.member.id).await;
    Ok(session)
}

/// Publishes what enrolling changed; returns what LiveKit is to be asked.
pub(super) fn announce(hub: &Hub, enrolled: Enrolled) -> Vec<Action> {
    let Enrolled::Added {
        member,
        devices,
        signed_out,
    } = enrolled
    else {
        return Vec::new();
    };
    if !signed_out {
        hub.devices_updated(member.id, devices, None);
        return Vec::new();
    }
    hub.devices_signed_out(member.id, devices);
    hub.voice(|voice| voice.remove(member.id, Instant::now()))
}

/// What enrolling did.
#[derive(Debug)]
pub(super) enum Enrolled {
    /// The key was the member's already: the code is left unused.
    Already(Member),
    /// The key was added to `member`, whose devices are now `devices`.
    Added {
        member: Member,
        devices: Vec<Device>,
        /// Whether a recovery link revoked every other key.
        signed_out: bool,
    },
}

impl Enrolled {
    pub(super) const fn member(&self) -> &Member {
        match self {
            Self::Already(member) | Self::Added { member, .. } => member,
        }
    }
}

/// Enrolls `key` with code `code`, naming the device `label`.
///
/// # Errors
/// `banned`, `invitation_invalid` or `key_in_use`, in that order.
pub(super) fn enroll(
    connection: &Connection,
    (key, label): (&str, Option<&str>),
    code: &str,
    now: i64,
) -> Result<Enrolled, ApiError> {
    if bans::is_banned(connection, key)? {
        return Err(ApiError::banned());
    }
    let usable =
        enrollment::find(connection, code, now)?.ok_or_else(ApiError::invitation_invalid)?;
    if !still_vouched_for(connection, usable)? {
        return Err(ApiError::invitation_invalid());
    }
    match members::find_by_key(connection, key)? {
        Some(member) if member.id == usable.member_id => return Ok(Enrolled::Already(member)),
        Some(_) => return Err(ApiError::key_in_use()),
        None => {}
    }
    let revoked_from = devices::revoked_from(connection, key)?;
    if revoked_from.is_some_and(|member_id| member_id != usable.member_id) {
        return Err(ApiError::key_in_use());
    }
    let key_id = add_key(connection, (key, label), usable, now)?;
    let signed_out = usable.kind == Kind::Recovery && usable.sign_out_devices;
    if signed_out {
        sign_out_others(connection, (usable.member_id, key_id), now)?;
    }
    let member = members::get(connection, usable.member_id)?.ok_or_else(ApiError::not_a_member)?;
    let devices = devices::list(connection, member.id, None)?;
    Ok(Enrolled::Added {
        member,
        devices,
        signed_out,
    })
}

/// Whether the maker of a recovery link may still make one for its member
/// (chat.md §12): a link outlives neither its maker's membership or rank nor
/// the member's rise to the maker's rank. The host's links and device
/// invitations, which members make for themselves, always are.
fn still_vouched_for(connection: &Connection, usable: Usable) -> rusqlite::Result<bool> {
    let (Kind::Recovery, Some(maker_id)) = (usable.kind, usable.created_by) else {
        return Ok(true);
    };
    let maker = members::get(connection, maker_id)?;
    let member = members::get(connection, usable.member_id)?;
    Ok(maker
        .zip(member)
        .is_some_and(|(maker, member)| permissions::can_recover(maker.role, member.role)))
}

/// Adds the key, spends the code and records how the key came.
fn add_key(
    connection: &Connection,
    (key, label): (&str, Option<&str>),
    usable: Usable,
    now: i64,
) -> Result<u64, ApiError> {
    let member_id = usable.member_id;
    let enrolled_via = usable.kind.enrolled_via();
    let new_key = NewKey {
        public_key: key,
        member_id,
        label,
        enrolled_via,
        added_by: usable
            .created_by_key
            .filter(|_| usable.kind == Kind::Device),
    };
    let key_id = devices::add(connection, new_key, now)?;
    enrollment::spend(connection, usable.id, key_id, now)?;
    record(
        connection,
        member_id,
        (AuditAction::DeviceAdded, enrolled_via.as_str()),
        now,
    )?;
    if usable.kind == Kind::Recovery {
        record(
            connection,
            member_id,
            (AuditAction::MemberRecovered, "link"),
            now,
        )?;
    }
    Ok(key_id)
}

/// Revokes every key of member `member_id` but `kept`, each recorded as the
/// member's own revocation.
pub(super) fn sign_out_others(
    connection: &Connection,
    (member_id, kept): (u64, u64),
    now: i64,
) -> Result<(), ApiError> {
    for key_id in devices::key_ids(connection, member_id)? {
        if key_id == kept {
            continue;
        }
        let revocation = Revocation {
            member_id,
            key_id,
            actor: Some(member_id),
        };
        devices::revoke(connection, revocation, now)?;
        let detail = key_id.to_string();
        record(
            connection,
            member_id,
            (AuditAction::DeviceRevoked, &detail),
            now,
        )?;
    }
    Ok(())
}

/// Records `action` by member `member_id` on themselves.
pub(super) fn record(
    connection: &Connection,
    member_id: u64,
    (action, detail): (AuditAction, &str),
    now: i64,
) -> rusqlite::Result<()> {
    let change = audit::Change {
        actor: Some(member_id),
        action,
        target: Some(member_id),
        detail: Some(detail),
    };
    audit::record(connection, change, now)
}
