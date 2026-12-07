//! Members, their roles, and invitations.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{
    AuditAction, AuditEntry, CreateInvitation, CreatedInvitation, Invitation, Member, Role,
    ServerFrame, UpdateMember,
};
use rusqlite::Connection;
use serde::Deserialize;
use utoipa::IntoParams;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated, Id, current_role, known};
use crate::db::unix_time;
use crate::http::AppState;
use crate::invitations::{self, NewInvitation};
use crate::limits::{Client, Limit};
use crate::openapi::{Forbidden, NotFound, RateLimited};
use crate::permissions::{self, Permission};
use crate::realtime::Hub;
use crate::voice::state::Action;
use crate::{audit, members};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_members))
        .routes(routes!(update_member))
        .routes(routes!(list_invitations, create_invitation))
        .routes(routes!(revoke_invitation))
        .routes(routes!(audit_log))
}

/// Every member.
#[utoipa::path(
    get, path = "/members",
    operation_id = "listMembers", tag = "community",
    security(("session" = [])),
    responses((status = 200, body = Vec<Member>)),
)]
async fn list_members(
    State(state): State<AppState>,
    _session: Authenticated,
) -> Result<Json<Vec<Member>>, ApiError> {
    let members = state
        .db
        .call(|connection| Ok::<_, ApiError>(members::list(connection)?))
        .await?;
    Ok(Json(members))
}

/// Changes a member's role.
///
/// Needs admin, and the current and new role must rank below one's own; or,
/// to approve a new member by making them a member, moderator. A member who
/// becomes or stops being a new member has their realtime connections closed
/// with `4008`, to reconnect with what they may now see.
#[utoipa::path(
    patch, path = "/members/{id}",
    operation_id = "updateMember", tag = "community",
    security(("session" = [])),
    params(Id),
    request_body = UpdateMember,
    responses(
        (status = 200, body = Member),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn update_member(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
    ApiJson(update): ApiJson<UpdateMember>,
) -> Result<Json<Member>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let role = known(update.role)?;
    let (actor_id, now) = (session.member.id, unix_time());
    let (member, voice) = state
        .write(move |connection, hub| change_role(connection, hub, (actor_id, id), role, now))
        .await?;
    if let Some(service) = &state.voice {
        service.perform(voice);
    }
    crate::watch::settle(&state, id).await;
    Ok(Json(member))
}

/// Changes member `id`'s role on behalf of `actor_id`.
fn change_role(
    connection: &mut Connection,
    hub: &Hub,
    (actor_id, id): (u64, u64),
    role: Role,
    now: i64,
) -> Result<(Member, Vec<Action>), ApiError> {
    let transaction = connection.transaction()?;
    let actor = current_role(&transaction, actor_id)?;
    let member = members::get(&transaction, id)?.ok_or(ApiError::missing("member"))?;
    if permissions::is_repeat_approval(actor, member.role, role) {
        return Ok((member, Vec::new()));
    }
    if !permissions::can_change_role(actor, member.role, role) {
        return Err(ApiError::forbidden());
    }
    set_role(&transaction, (actor_id, &member), role, now)?;
    transaction.commit()?;
    let crossed = (member.role == Role::NewMember) != (role == Role::NewMember);
    let member = Member { role, ..member };
    let voice = announce_role(hub, &member, crossed);
    Ok((member, voice))
}

/// Gives `member` `role` on behalf of `actor_id`, and records it. Made a new
/// member, they no longer vouch for anyone: their invitations are revoked
/// (ADR 0024).
fn set_role(
    connection: &Connection,
    (actor_id, member): (u64, &Member),
    role: Role,
    now: i64,
) -> rusqlite::Result<()> {
    members::set_role(connection, member.id, role)?;
    let change = audit::Change {
        actor: Some(actor_id),
        action: AuditAction::RoleChanged,
        target: Some(member.id),
        detail: Some(role.as_str()),
    };
    audit::record(connection, change, now)?;
    if role == Role::NewMember && member.role != Role::NewMember {
        invitations::revoke_all_by(connection, (actor_id, member.id), now)?;
    }
    Ok(())
}

/// Tells everyone of `member`'s new role. When they became or stopped being a
/// new member (`crossed`), what they may see changed, and a new member leaves
/// voice (ADR 0024): returns what LiveKit is asked to do.
fn announce_role(hub: &Hub, member: &Member, crossed: bool) -> Vec<Action> {
    let updated = member.clone();
    hub.broadcast(|seq| ServerFrame::MemberUpdated {
        seq,
        member: updated,
    });
    if crossed {
        hub.access_changed(member.id);
    }
    if member.role == Role::NewMember {
        hub.voice(|voice| voice.remove(member.id, tokio::time::Instant::now()))
    } else {
        Vec::new()
    }
}

/// Usable invitations, newest first. Needs admin.
#[utoipa::path(
    get, path = "/invitations",
    operation_id = "listInvitations", tag = "community",
    security(("session" = [])),
    responses(
        (status = 200, body = Vec<Invitation>),
        (status = 403, response = Forbidden),
    ),
)]
async fn list_invitations(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Vec<Invitation>>, ApiError> {
    session.require(Permission::ManageInvitations)?;
    let now = unix_time();
    let list = state
        .db
        .call(move |connection| Ok::<_, ApiError>(invitations::list_usable(connection, now)?))
        .await?;
    Ok(Json(list))
}

/// Creates an invitation.
///
/// The role is one below the creator's own: `newMember` (joins needing
/// approval) for members, and `member` too for moderators and above. A member
/// who asks for `member` gets `newMember`. The link is returned only here.
#[utoipa::path(
    post, path = "/invitations",
    operation_id = "createInvitation", tag = "community",
    security(("session" = [])),
    request_body = CreateInvitation,
    responses(
        (status = 201, body = CreatedInvitation),
        (status = 403, response = Forbidden),
        (status = 429, response = RateLimited),
    ),
)]
async fn create_invitation(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(request): ApiJson<CreateInvitation>,
) -> Result<(StatusCode, Json<CreatedInvitation>), ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let now = unix_time();
    let requested = new_invitation(&request, now)?;
    let creator = session.member.id;
    let (invitation, code) = state
        .db
        .call(move |connection| store_invitation(connection, creator, requested, now))
        .await?;
    let link = state.identity.invitation_link(&code);
    Ok((
        StatusCode::CREATED,
        Json(CreatedInvitation { invitation, link }),
    ))
}

/// The most uses, or seconds, an invitation may be given: the `int32` range the API
/// documents, which clients may hold in a signed 32-bit integer.
const MAX_INVITATION_LIMIT: u32 = 2_147_483_647;

/// Stores the invitation `creator` asked for, with the role they may grant.
fn store_invitation(
    connection: &mut Connection,
    creator: u64,
    requested: NewInvitation,
    now: i64,
) -> Result<(Invitation, String), ApiError> {
    let transaction = connection.transaction()?;
    let actor = current_role(&transaction, creator)?;
    let role = permissions::invitation_role(actor, requested.role);
    if !permissions::can_invite_as(actor, role) {
        return Err(ApiError::forbidden());
    }
    let new = NewInvitation { role, ..requested };
    let created = invitations::create(&transaction, &new, Some(creator), now)?;
    let change = invitations::created(&created.0, Some(creator));
    audit::record(&transaction, change, now)?;
    transaction.commit()?;
    Ok(created)
}

fn new_invitation(request: &CreateInvitation, now: i64) -> Result<NewInvitation, ApiError> {
    let fits = |limit: Option<u32>| limit.is_none_or(|n| (1..=MAX_INVITATION_LIMIT).contains(&n));
    if !fits(request.max_uses) || !fits(request.expires_in) {
        return Err(ApiError::bad_request(
            "maxUses and expiresIn must be between 1 and 2147483647",
        ));
    }
    Ok(NewInvitation {
        role: known(request.role)?,
        max_uses: request.max_uses,
        expires_at: request.expires_in.map(|seconds| now + i64::from(seconds)),
    })
}

/// Revokes an invitation. Needs admin.
#[utoipa::path(
    delete, path = "/invitations/{id}",
    operation_id = "revokeInvitation", tag = "community",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The invitation was revoked"),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn revoke_invitation(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    session.require(Permission::ManageInvitations)?;
    let now = unix_time();
    let actor = Some(session.member.id);
    let revoked = state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            let revoked = invitations::revoke(&transaction, id, now)?;
            if revoked {
                let change = audit::Change {
                    actor,
                    action: AuditAction::InvitationRevoked,
                    target: Some(id),
                    detail: None,
                };
                audit::record(&transaction, change, now)?;
            }
            transaction.commit()?;
            Ok::<_, ApiError>(revoked)
        })
        .await?;
    if revoked {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::missing("invitation"))
    }
}

/// `?before=<id>` and `limit`, newest first.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct AuditQuery {
    /// Entries older than this id.
    before: Option<u64>,
    #[param(minimum = 1, maximum = 100, default = 50)]
    limit: Option<u32>,
}

/// Audit entries, newest first. Needs admin.
#[utoipa::path(
    get, path = "/audit-log",
    operation_id = "listAuditLog", tag = "community",
    security(("session" = [])),
    params(AuditQuery),
    responses(
        (status = 200, body = Vec<AuditEntry>),
        (status = 403, response = Forbidden),
    ),
)]
async fn audit_log(
    State(state): State<AppState>,
    session: Authenticated,
    ApiQuery(query): ApiQuery<AuditQuery>,
) -> Result<Json<Vec<AuditEntry>>, ApiError> {
    session.require(Permission::ViewAuditLog)?;
    let limit = query.limit.unwrap_or(50);
    if !(1..=100).contains(&limit) {
        return Err(ApiError::bad_request("limit must be between 1 and 100"));
    }
    let entries = state
        .db
        .call(move |connection| Ok::<_, ApiError>(audit::list(connection, query.before, limit)?))
        .await?;
    Ok(Json(entries))
}
