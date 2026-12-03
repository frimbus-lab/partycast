//! Recovery links (chat.md §12, ADR 0034): admins create them for members
//! ranked below them, owners for anyone; a member has at most one usable
//! link. Redeeming one is a sign-in with `enroll` (joining §5).

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_identity::EnrollmentCode;
use partycast_protocol::{AuditAction, CreateRecoveryLink, CreatedRecoveryLink, RecoveryLinkInfo};
use rusqlite::Connection;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, ApiJson, ApiPath, Authenticated, ErrorBody, Id, current_role};
use crate::db::unix_time;
use crate::enrollment::{self, Kind, NewCode, RECOVERY_LIFETIME, RECOVERY_MAX_LIFETIME};
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::members;
use crate::openapi::{Forbidden, NotFound, RateLimited};
use crate::permissions::{self, Permission};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(create))
        .routes(routes!(list))
        .routes(routes!(revoke))
}

/// Creates a recovery link for a member, revoking their earlier unused one.
///
/// Needs admin, and a role above the member's, or owner. The link is shown
/// once; redeeming it enrolls the key that signs in with it as the member's,
/// and by default revokes the member's other keys.
#[utoipa::path(
    post, path = "/members/{id}/recovery-links",
    operation_id = "createRecoveryLink", tag = "recovery",
    security(("session" = [])),
    params(Id),
    request_body = CreateRecoveryLink,
    responses(
        (status = 201, body = CreatedRecoveryLink),
        (status = 400, body = ErrorBody, description = "`expiresIn` is under 60 seconds or \
            over 7 days, or the request is malformed (`bad_request`)"),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn create(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
    ApiJson(request): ApiJson<CreateRecoveryLink>,
) -> Result<(StatusCode, Json<CreatedRecoveryLink>), ApiError> {
    let actor = session.member.id;
    state.limit(Limit::Change, Client::Member(actor))?;
    let lifetime =
        enrollment::lifetime(request.expires_in, RECOVERY_LIFETIME, RECOVERY_MAX_LIFETIME)
            .ok_or_else(|| ApiError::bad_request("expiresIn is 60 seconds to 7 days"))?;
    let now = unix_time();
    let code = NewCode {
        member_id: id,
        kind: Kind::Recovery,
        created_by: Some(actor),
        created_by_key: None,
        expires_at: now + lifetime.cast_signed(),
        sign_out_devices: request.sign_out_devices.unwrap_or(true),
    };
    let (link_id, secret) = issue(&state, actor, code, now).await?;
    let link = state.identity.recovery_link(secret);
    let created = CreatedRecoveryLink {
        id: link_id,
        link: link.web_link(),
        app_link: link.app_link(),
        expires_at: code.expires_at.unsigned_abs(),
    };
    Ok((StatusCode::CREATED, Json(created)))
}

/// Issues `code` for its member, if `actor` may.
async fn issue(
    state: &AppState,
    actor: u64,
    code: NewCode,
    now: i64,
) -> Result<(u64, EnrollmentCode), ApiError> {
    state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            may_recover(&transaction, actor, code.member_id)?;
            let issued = enrollment::issue_recovery(&transaction, &code, now)?;
            transaction.commit()?;
            Ok::<_, ApiError>(issued)
        })
        .await
}

/// The recovery links that can still be used, newest first. Codes are never
/// listed.
///
/// Needs admin.
#[utoipa::path(
    get, path = "/recovery-links",
    operation_id = "listRecoveryLinks", tag = "recovery",
    security(("session" = [])),
    responses(
        (status = 200, body = Vec<RecoveryLinkInfo>),
        (status = 403, response = Forbidden),
    ),
)]
async fn list(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Vec<RecoveryLinkInfo>>, ApiError> {
    let actor = session.member.id;
    let links = state
        .db
        .call(move |connection| {
            let role = current_role(connection, actor)?;
            if !permissions::allows(role, Permission::RecoverMembers) {
                return Err(ApiError::forbidden());
            }
            Ok(enrollment::list_recovery(connection, unix_time())?)
        })
        .await?;
    Ok(Json(links))
}

/// Revokes a recovery link that was not used yet.
///
/// Needs the rights to create one for its member.
#[utoipa::path(
    delete, path = "/recovery-links/{id}",
    operation_id = "revokeRecoveryLink", tag = "recovery",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The link was revoked"),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn revoke(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<StatusCode, ApiError> {
    let actor = session.member.id;
    state.limit(Limit::Change, Client::Member(actor))?;
    let now = unix_time();
    state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            let member_id = enrollment::recovery_member(&transaction, id, now)?
                .ok_or_else(|| ApiError::missing("recovery link"))?;
            may_recover(&transaction, actor, member_id)?;
            enrollment::revoke(&transaction, id, now)?;
            let change = (AuditAction::RecoveryLinkRevoked, (member_id, id));
            enrollment::record_link(&transaction, Some(actor), change, now)?;
            transaction.commit()?;
            Ok::<_, ApiError>(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Refuses unless `actor_id` may create or revoke recovery links for member
/// `member_id` (ADR 0034).
///
/// # Errors
/// `forbidden`, or `not_found` for no such member.
pub(super) fn may_recover(
    connection: &Connection,
    actor_id: u64,
    member_id: u64,
) -> Result<(), ApiError> {
    let actor = current_role(connection, actor_id)?;
    if !permissions::allows(actor, Permission::RecoverMembers) {
        return Err(ApiError::forbidden());
    }
    let member = members::get(connection, member_id)?.ok_or(ApiError::missing("member"))?;
    if actor_id == member_id || !permissions::can_recover(actor, member.role) {
        return Err(ApiError::forbidden());
    }
    Ok(())
}
