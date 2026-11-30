//! Kicking and banning members, and lifting bans (ADR 0022).

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{AuditAction, Ban, CreateBan, Member, Role, close};
use rusqlite::Connection;
use tokio::time::Instant;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::avatars::discard;
use super::{ApiError, ApiJson, ApiPath, Authenticated, Id, current_role};
use crate::blobs::records;
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{Forbidden, NotFound, RateLimited};
use crate::permissions::{self, Permission};
use crate::realtime::Hub;
use crate::voice::state::Action;
use crate::{audit, bans, invitations, members};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(kick))
        .routes(routes!(list_bans, ban))
        .routes(routes!(unban))
}

/// Removes a member. They may join again with a new invitation.
///
/// Needs moderator, and a role above the member's. Their sessions end, their
/// realtime connections close with `4005`, and they leave voice. Their
/// messages stay, without an author.
#[utoipa::path(
    delete, path = "/members/{id}",
    operation_id = "kickMember", tag = "community",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The member was removed"),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn kick(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    remove(&state, (session.member.id, id), Removal::Kick).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Removes a member and bans every key they sign in with.
///
/// As kicking, and no invitation lets those keys join again until the ban is
/// lifted. Their connections close with `4006`.
#[utoipa::path(
    post, path = "/bans",
    operation_id = "banMember", tag = "community",
    security(("session" = [])),
    request_body = CreateBan,
    responses(
        (status = 201, body = Ban),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn ban(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(request): ApiJson<CreateBan>,
) -> Result<(StatusCode, Json<Ban>), ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let actor = session.member.id;
    let ban = remove(&state, (actor, request.member_id), Removal::Ban).await?;
    let ban = ban.ok_or_else(|| anyhow::anyhow!("a ban was not recorded"))?;
    Ok((StatusCode::CREATED, Json(ban)))
}

/// Every ban, newest first. Needs moderator.
#[utoipa::path(
    get, path = "/bans",
    operation_id = "listBans", tag = "community",
    security(("session" = [])),
    responses(
        (status = 200, body = Vec<Ban>),
        (status = 403, response = Forbidden),
    ),
)]
async fn list_bans(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Vec<Ban>>, ApiError> {
    session.require(Permission::RemoveMembers)?;
    let list = state
        .db
        .call(|connection| Ok::<_, ApiError>(bans::list(connection)?))
        .await?;
    Ok(Json(list))
}

/// Lifts a ban: its keys may join again with an invitation.
///
/// Needs moderator, and a role above the one the banned member had.
#[utoipa::path(
    delete, path = "/bans/{id}",
    operation_id = "unbanMember", tag = "community",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The ban was lifted"),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn unban(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let (actor_id, now) = (session.member.id, unix_time());
    state
        .db
        .call(move |connection| lift(connection, (actor_id, id), now))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Lifts ban `id` on behalf of `actor_id`.
fn lift(connection: &mut Connection, (actor_id, id): (u64, u64), now: i64) -> Result<(), ApiError> {
    let transaction = connection.transaction()?;
    let actor = current_role(&transaction, actor_id)?;
    let ban = bans::get(&transaction, id)?.ok_or(ApiError::missing("ban"))?;
    if !permissions::can_remove(actor, ban.role) {
        return Err(ApiError::forbidden());
    }
    bans::delete(&transaction, id)?;
    let change = audit::Change {
        actor: Some(actor_id),
        action: AuditAction::MemberUnbanned,
        target: Some(id),
        detail: Some(&ban.nickname),
    };
    audit::record(&transaction, change, now)?;
    transaction.commit()?;
    Ok(())
}

/// How a member stops being one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Removal {
    Kick,
    Ban,
    /// The member leaves on their own.
    Leave,
}

impl Removal {
    const fn action(self) -> AuditAction {
        match self {
            Self::Kick => AuditAction::MemberKicked,
            Self::Ban => AuditAction::MemberBanned,
            Self::Leave => AuditAction::MemberLeft,
        }
    }

    const fn close_code(self) -> u16 {
        match self {
            Self::Kick => close::KICKED,
            Self::Ban => close::BANNED,
            Self::Leave => close::LEFT,
        }
    }

    /// Refuses unless `actor_id` may remove `member` this way. A member
    /// leaves only themselves, and the last owner cannot leave; nobody kicks
    /// or bans themselves.
    fn check(
        self,
        connection: &Connection,
        actor_id: u64,
        member: &Member,
    ) -> Result<(), ApiError> {
        let actor = current_role(connection, actor_id)?;
        let allowed = match self {
            Self::Leave => actor_id == member.id,
            Self::Kick | Self::Ban => {
                actor_id != member.id && permissions::can_remove(actor, member.role)
            }
        };
        if !allowed {
            return Err(ApiError::forbidden());
        }
        let last_owner =
            member.role == Role::Owner && members::count_of(connection, Role::Owner)? <= 1;
        if self == Self::Leave && last_owner {
            return Err(ApiError::last_owner());
        }
        Ok(())
    }
}

/// What removing a member left to do outside the database.
#[derive(Debug)]
struct Removed {
    ban: Option<Ban>,
    /// Pictures nobody can show any more, whose bytes go.
    unused: Vec<String>,
    /// What LiveKit is asked to do: disconnect them from voice.
    voice: Vec<Action>,
}

/// Removes member `id` on behalf of `actor_id`, then deletes the pictures
/// nobody shows any more and disconnects them from voice. Returns the ban.
pub(super) async fn remove(
    state: &AppState,
    (actor_id, id): (u64, u64),
    removal: Removal,
) -> Result<Option<Ban>, ApiError> {
    let now = unix_time();
    let removed = state
        .write(move |connection, hub| remove_member(connection, hub, (actor_id, id), removal, now))
        .await?;
    if let Some(voice) = &state.voice {
        voice.perform(removed.voice);
    }
    discard(state, removed.unused).await;
    Ok(removed.ban)
}

fn remove_member(
    connection: &mut Connection,
    hub: &Hub,
    (actor_id, id): (u64, u64),
    removal: Removal,
    now: i64,
) -> Result<Removed, ApiError> {
    let transaction = connection.transaction()?;
    let member = members::get(&transaction, id)?.ok_or(ApiError::missing("member"))?;
    removal.check(&transaction, actor_id, &member)?;
    let ban = match removal {
        Removal::Ban => {
            let keys = members::keys(&transaction, id)?;
            Some(bans::create(&transaction, &member, &keys, actor_id, now)?)
        }
        Removal::Kick | Removal::Leave => None,
    };
    if removal != Removal::Leave {
        revoke_invitations(&transaction, (actor_id, id), now)?;
    }
    let change = audit::Change {
        actor: Some(actor_id),
        action: removal.action(),
        target: Some(id),
        detail: Some(&member.nickname),
    };
    audit::record(&transaction, change, now)?;
    let unused = delete_member(&transaction, &member, now)?;
    transaction.commit()?;
    hub.remove_member(id, removal.close_code());
    let voice = hub.voice(|voice| voice.remove(id, Instant::now()));
    Ok(Removed { ban, unused, voice })
}

/// Revokes the invitations a kicked or banned member made, which no longer
/// vouch for anyone, and records each as the moderator's.
fn revoke_invitations(
    connection: &Connection,
    (actor_id, id): (u64, u64),
    now: i64,
) -> Result<(), ApiError> {
    for invitation in invitations::revoke_by(connection, id, now)? {
        let change = audit::Change {
            actor: Some(actor_id),
            action: AuditAction::InvitationRevoked,
            target: Some(invitation),
            detail: None,
        };
        audit::record(connection, change, now)?;
    }
    Ok(())
}

/// Deletes `member`, remembering who they were, with the pictures they
/// uploaded that nothing shows and their own if nobody else shows it. Returns
/// those pictures' digests.
fn delete_member(
    connection: &Connection,
    member: &Member,
    now: i64,
) -> Result<Vec<String>, ApiError> {
    members::remember(connection, member, now)?;
    let mut unused = records::forget_unused_uploads(connection, member.id)?;
    members::delete(connection, member.id)?;
    if let Some(avatar) = &member.avatar
        && records::forget_unused_avatar(connection, avatar)?
    {
        unused.push(avatar.clone());
    }
    Ok(unused)
}
