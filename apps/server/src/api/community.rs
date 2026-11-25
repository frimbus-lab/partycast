//! Members, their roles, and invitations.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{delete, get, patch};
use axum::{Json, Router};
use partycast_protocol::{
    AuditAction, AuditEntry, CreateInvitation, CreatedInvitation, Invitation, Member, Role,
    ServerFrame, UpdateMember,
};

use rusqlite::Connection;
use serde::Deserialize;

use super::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated, current_role, known};
use crate::db::unix_time;
use crate::http::AppState;
use crate::invitations::{self, NewInvitation};
use crate::limits::{Client, Limit};
use crate::permissions::{self, Permission};
use crate::realtime::Hub;
use crate::{audit, members};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/members", get(list_members))
        .route("/members/{id}", patch(update_member))
        .route(
            "/invitations",
            get(list_invitations).post(create_invitation),
        )
        .route("/invitations/{id}", delete(revoke_invitation))
        .route("/audit-log", get(audit_log))
}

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

async fn update_member(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(id): ApiPath<u64>,
    ApiJson(update): ApiJson<UpdateMember>,
) -> Result<Json<Member>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let role = known(update.role)?;
    let (actor_id, now) = (session.member.id, unix_time());
    let member = state
        .write(move |connection, hub| change_role(connection, hub, (actor_id, id), role, now))
        .await?;
    Ok(Json(member))
}

/// Changes member `id`'s role on behalf of `actor_id`.
fn change_role(
    connection: &mut Connection,
    hub: &Hub,
    (actor_id, id): (u64, u64),
    role: Role,
    now: i64,
) -> Result<Member, ApiError> {
    let transaction = connection.transaction()?;
    let actor = current_role(&transaction, actor_id)?;
    let member = members::get(&transaction, id)?.ok_or(ApiError::missing("member"))?;
    if !permissions::can_change_role(actor, member.role, role) {
        return Err(ApiError::forbidden());
    }
    members::set_role(&transaction, id, role)?;
    let change = audit::Change {
        actor: Some(actor_id),
        action: AuditAction::RoleChanged,
        target: Some(id),
        detail: Some(role.as_str()),
    };
    audit::record(&transaction, change, now)?;
    transaction.commit()?;
    let member = Member { role, ..member };
    let updated = member.clone();
    hub.broadcast(|seq| ServerFrame::MemberUpdated {
        seq,
        member: updated,
    });
    Ok(member)
}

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

async fn create_invitation(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(request): ApiJson<CreateInvitation>,
) -> Result<(StatusCode, Json<CreatedInvitation>), ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let now = unix_time();
    let new = new_invitation(&request, now)?;
    let role = new.role;
    let creator = session.member.id;
    let (invitation, code) = state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            if !permissions::can_invite_as(current_role(&transaction, creator)?, role) {
                return Err(ApiError::forbidden());
            }
            let created = invitations::create(&transaction, &new, Some(creator), now)?;
            audit::record(
                &transaction,
                invitations::created(&created.0, Some(creator)),
                now,
            )?;
            transaction.commit()?;
            Ok(created)
        })
        .await?;
    let link = state.identity.invitation_link(&code);
    Ok((
        StatusCode::CREATED,
        Json(CreatedInvitation { invitation, link }),
    ))
}

fn new_invitation(request: &CreateInvitation, now: i64) -> Result<NewInvitation, ApiError> {
    if request.max_uses == Some(0) || request.expires_in == Some(0) {
        return Err(ApiError::bad_request(
            "maxUses and expiresIn must be positive",
        ));
    }
    Ok(NewInvitation {
        role: known(request.role)?,
        max_uses: request.max_uses,
        expires_at: request.expires_in.map(|seconds| now + i64::from(seconds)),
    })
}

async fn revoke_invitation(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(id): ApiPath<u64>,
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
#[derive(Debug, Deserialize)]
struct AuditQuery {
    before: Option<u64>,
    limit: Option<u32>,
}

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
