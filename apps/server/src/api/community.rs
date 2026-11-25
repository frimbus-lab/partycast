//! Members, their roles, and invitations.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{delete, get, patch};
use axum::{Json, Router};
use partycast_protocol::{
    CreateInvitation, CreatedInvitation, Invitation, Member, Role, ServerFrame, UpdateMember,
};

use rusqlite::Connection;

use super::{ApiError, ApiJson, ApiPath, Authenticated, current_role, known};
use crate::db::unix_time;
use crate::http::AppState;
use crate::invitations::{self, NewInvitation};
use crate::members;
use crate::permissions::{self, Permission};
use crate::realtime::Hub;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/members", get(list_members))
        .route("/members/{id}", patch(update_member))
        .route(
            "/invitations",
            get(list_invitations).post(create_invitation),
        )
        .route("/invitations/{id}", delete(revoke_invitation))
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
    let role = known(update.role)?;
    let actor_id = session.member.id;
    let member = state
        .write(move |connection, hub| change_role(connection, hub, actor_id, id, role))
        .await?;
    Ok(Json(member))
}

fn change_role(
    connection: &mut Connection,
    hub: &Hub,
    actor_id: u64,
    id: u64,
    role: Role,
) -> Result<Member, ApiError> {
    let transaction = connection.transaction()?;
    let actor = current_role(&transaction, actor_id)?;
    let member = members::get(&transaction, id)?.ok_or(ApiError::missing("member"))?;
    if !permissions::can_change_role(actor, member.role, role) {
        return Err(ApiError::forbidden());
    }
    members::set_role(&transaction, id, role)?;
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
    session.require(Permission::ManageInvitations)?;
    let now = unix_time();
    let revoked = state
        .db
        .call(move |connection| Ok::<_, ApiError>(invitations::revoke(connection, id, now)?))
        .await?;
    if revoked {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::missing("invitation"))
    }
}
