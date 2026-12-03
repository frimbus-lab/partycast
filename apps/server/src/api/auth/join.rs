//! Joining (joining §2, §4): with an invitation, with the server password,
//! or through `request`. The server checks, in this order, the signature,
//! bans, the invitation or password, the nickname rules, then nickname
//! uniqueness (ADR 0021, 0035), so nobody who cannot join can probe
//! nicknames.
//!
//! The password is checked before the transaction that creates the member,
//! on a blocking thread and outside the database lock, at most two at once
//! (`AppState::hashes`).

use partycast_protocol::{AuditAction, JoinRequest, Member, Role};
use rusqlite::Connection;

use super::ApiError;
use crate::http::AppState;
use crate::limits::Client;
use crate::password::{self, Check, Password, store};
use crate::{audit, bans, devices, invitations, members, nicknames, text};

/// A join that passed the checks made before its transaction.
#[derive(Debug)]
pub(super) struct Admission {
    nickname: String,
    way: Way,
    /// The joining device's label, already normalized.
    label: Option<String>,
}

impl Admission {
    /// The same join, naming the device `label`.
    pub(super) fn labelled(self, label: Option<String>) -> Self {
        Self { label, ..self }
    }
}

#[derive(Debug)]
enum Way {
    Invitation(String),
    /// The password that was right: its stored hash, and a new hash with
    /// the current parameters if the stored one needs it.
    Password {
        hash: String,
        rehashed: Option<String>,
    },
    Request,
    /// The key is already a member, so the join is ignored.
    Ignored,
}

/// What the transaction sees before a join without an invitation.
struct Before {
    member: bool,
    banned: bool,
    stored: store::Stored,
}

/// Checks a join by `key` from `client` as far as can be done before its
/// transaction: bans, the address's attempts and the password.
///
/// # Errors
/// `banned`, `rate_limited`, `busy`, `password_incorrect`, or
/// `invitation_invalid` when the join has no way in.
pub(super) async fn admit(
    state: &AppState,
    client: Client,
    key: &str,
    join: JoinRequest,
) -> Result<Admission, ApiError> {
    let JoinRequest {
        invitation,
        password,
        nickname,
    } = join;
    if let Some(code) = invitation {
        let way = Way::Invitation(code);
        return Ok(Admission {
            nickname,
            way,
            label: None,
        });
    }
    let before = read_before(state, key.to_owned()).await?;
    let way = if before.member {
        Way::Ignored
    } else if before.banned {
        return Err(ApiError::banned());
    } else {
        without_invitation(state, client, password, before.stored).await?
    };
    Ok(Admission {
        nickname,
        way,
        label: None,
    })
}

async fn read_before(state: &AppState, key: String) -> Result<Before, ApiError> {
    state
        .db
        .call(move |connection| {
            Ok::<_, ApiError>(Before {
                member: members::find_by_key(connection, &key)?.is_some(),
                banned: bans::is_banned(connection, &key)?,
                stored: store::get(connection)?,
            })
        })
        .await
}

/// The password when one is given and set, otherwise `request` if the server
/// takes requests.
async fn without_invitation(
    state: &AppState,
    client: Client,
    password: Option<String>,
    stored: store::Stored,
) -> Result<Way, ApiError> {
    let takes_requests = state.joins.configured.request;
    if let (Some(given), Some(hash)) = (password, stored.hash) {
        let attempts = &state.joins.attempts;
        attempts.check(client).map_err(ApiError::rate_limited)?;
        let rehashed = check_password(state, client, &given, hash.clone()).await?;
        return Ok(Way::Password { hash, rehashed });
    }
    if !takes_requests {
        return Err(ApiError::invitation_invalid());
    }
    // Every attempt counts, refused or not, so concurrent ones cannot all pass.
    let attempts = &state.joins.attempts;
    attempts.take(client).map_err(ApiError::rate_limited)?;
    Ok(Way::Request)
}

/// Checks `given` against `hash`, counting a wrong one against `client`.
/// Returns the new hash when the stored one needs rehashing.
async fn check_password(
    state: &AppState,
    client: Client,
    given: &str,
    hash: String,
) -> Result<Option<String>, ApiError> {
    let Some(password) = Password::new(given) else {
        state.joins.attempts.record(client);
        return Err(ApiError::password_incorrect());
    };
    let check = state
        .joins
        .hash(move || password::check(&password, &hash))
        .await?;
    match check {
        Check::Right { rehashed } => Ok(rehashed),
        Check::Wrong => {
            state.joins.attempts.record(client);
            Err(ApiError::password_incorrect())
        }
    }
}

/// Makes `key` a member in the sign-in's transaction, and records it.
///
/// # Errors
/// `not_a_member` without a join; then as the checks in the module's order.
pub(super) fn join_with(
    connection: &Connection,
    key: &str,
    admission: Option<Admission>,
    now: i64,
) -> Result<Member, ApiError> {
    let admission = admission.ok_or_else(ApiError::not_a_member)?;
    // A refused join rolls the transaction back, so it spends no invitation use.
    let role = role_for(connection, admission.way, now)?;
    let nickname =
        text::normalize_name(&admission.nickname).ok_or_else(ApiError::invalid_nickname)?;
    if nicknames::is_taken(connection, &nickname, None)? {
        return Err(ApiError::nickname_taken());
    }
    let member = members::create(connection, &nickname, role, key, now)?;
    if let Some(label) = &admission.label {
        devices::label(connection, key, label)?;
    }
    let change = audit::Change {
        actor: Some(member.id),
        action: AuditAction::MemberJoined,
        target: Some(member.id),
        detail: Some(role.as_str()),
    };
    audit::record(connection, change, now)?;
    Ok(member)
}

/// The role `way` grants, spending an invitation use or storing a rehash.
fn role_for(connection: &Connection, way: Way, now: i64) -> Result<Role, ApiError> {
    match way {
        Way::Invitation(code) => {
            invitations::redeem(connection, &code, now)?.ok_or_else(ApiError::invitation_invalid)
        }
        Way::Password { hash, rehashed } => {
            let stored = store::get(connection)?;
            // The password changed while it was being checked.
            if stored.hash.as_deref() != Some(hash.as_str()) {
                return Err(ApiError::password_incorrect());
            }
            if let Some(new) = rehashed {
                store::rehash(connection, &hash, &new)?;
            }
            Ok(stored.role)
        }
        Way::Request => Ok(Role::NewMember),
        // The member was removed after the join was checked.
        Way::Ignored => Err(ApiError::not_a_member()),
    }
}
