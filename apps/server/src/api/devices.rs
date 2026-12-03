//! A member's devices (chat.md §11, ADR 0031): the member lists, renames and
//! revokes their own with step-up proofs; moderators list and revoke a
//! member's under the rank rules of kicking.

mod change;
mod invitations;

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_identity::StepUp;
use partycast_protocol::{Device, UpdateDevice};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::step_up::Proof;
use super::{ApiError, ApiJson, ApiPath, Authenticated, ErrorBody, Id};
use crate::devices;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{Forbidden, NotFound, RateLimited};
pub(super) use change::still_signed_in;
use change::{By, Revoke};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_mine))
        .routes(routes!(rename_mine, revoke_mine))
        .routes(routes!(list_members))
        .routes(routes!(revoke_members))
        .merge(invitations::routes())
}

/// `{id}` and `{device}` in a path.
#[derive(Debug, serde::Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Path)]
struct MemberDevice {
    /// The member's id.
    #[param(minimum = 1)]
    id: u64,
    /// The device's id.
    #[param(minimum = 1)]
    device: u64,
}

/// The signed-in member's devices, oldest first; `current` marks this
/// session's own.
#[utoipa::path(
    get, path = "/me/devices",
    operation_id = "listMyDevices", tag = "devices",
    security(("session" = [])),
    responses((status = 200, body = Vec<Device>)),
)]
async fn list_mine(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Vec<Device>>, ApiError> {
    let (member_id, current) = (session.member.id, session.key.id);
    let list = state
        .db
        .call(move |connection| {
            Ok::<_, ApiError>(devices::list(connection, member_id, Some(current))?)
        })
        .await?;
    Ok(Json(list))
}

/// Renames one of the signed-in member's devices.
///
/// Needs a step-up proof whose action is `renameDevice` and whose subject is
/// the device's id, a line feed, and the label exactly as sent.
#[utoipa::path(
    patch, path = "/me/devices/{id}",
    operation_id = "renameMyDevice", tag = "devices",
    security(("session" = [])),
    params(Id, ProofHeader),
    request_body = UpdateDevice,
    responses(
        (status = 200, body = Device),
        (status = 400, body = ErrorBody, description = "The label breaks the nickname rules, \
            or the request is malformed (`bad_request`)"),
        (status = 401, body = ErrorBody, description = PROOF_REFUSED),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn rename_mine(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
    proof: Proof,
    ApiJson(request): ApiJson<UpdateDevice>,
) -> Result<Json<Device>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let label = super::auth::device_label(&request.label)?;
    let step_up = StepUp::rename_device(id, &request.label)
        .map_err(|_| ApiError::bad_request("labels are one line"))?;
    proof.verify(&state, &session, &step_up)?;
    let device = change::rename(&state, (&session, id), label).await?;
    Ok(Json(device))
}

/// Revokes one of the signed-in member's devices; revoking this session's
/// own signs this device out.
///
/// Needs a step-up proof whose action is `revokeDevice` and whose subject is
/// the device's id. The key's sessions end, its realtime connections close
/// with `4009`, and the member leaves voice.
#[utoipa::path(
    delete, path = "/me/devices/{id}",
    operation_id = "revokeMyDevice", tag = "devices",
    security(("session" = [])),
    params(Id, ProofHeader),
    responses(
        (status = 204, description = "The device was revoked"),
        (status = 401, body = ErrorBody, description = PROOF_REFUSED),
        (status = 404, response = NotFound),
        (status = 409, body = ErrorBody, description = "It is the member's only device \
            (`last_device`); leave the server instead"),
        (status = 429, response = RateLimited),
    ),
)]
async fn revoke_mine(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
    proof: Proof,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let step_up = StepUp::revoke_device(id).map_err(|_| ApiError::missing("device"))?;
    proof.verify(&state, &session, &step_up)?;
    let by = By::Member {
        session_key: session.key.id,
    };
    let revoke = Revoke {
        actor: session.member.id,
        member_id: session.member.id,
        key_id: id,
        by,
    };
    change::revoke(&state, revoke).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A member's devices, oldest first.
///
/// Needs moderator, and a role above the member's, as kicking does.
#[utoipa::path(
    get, path = "/members/{id}/devices",
    operation_id = "listMemberDevices", tag = "devices",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 200, body = Vec<Device>),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
    ),
)]
async fn list_members(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<Json<Vec<Device>>, ApiError> {
    let actor = session.member.id;
    let list = state
        .db
        .call(move |connection| {
            change::may_moderate(connection, actor, id)?;
            Ok::<_, ApiError>(devices::list(connection, id, None)?)
        })
        .await?;
    Ok(Json(list))
}

/// Revokes one of a member's devices, which may be their last: without a
/// key, they come back with their recovery phrase or a recovery link.
///
/// Needs moderator, and a role above the member's, as kicking does.
#[utoipa::path(
    delete, path = "/members/{id}/devices/{device}",
    operation_id = "revokeMemberDevice", tag = "devices",
    security(("session" = [])),
    params(MemberDevice),
    responses(
        (status = 204, description = "The device was revoked"),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn revoke_members(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(MemberDevice { id, device }): ApiPath<MemberDevice>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let revoke = Revoke {
        actor: session.member.id,
        member_id: id,
        key_id: device,
        by: By::Moderator,
    };
    change::revoke(&state, revoke).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Why a request that needs a step-up proof is refused with `401`.
pub(super) const PROOF_REFUSED: &str = "The session token is missing, unknown or expired \
    (`unauthorized`), or the step-up proof is missing, malformed, already used, or does \
    not verify for this action, subject and session (`authentication_failed`)";

/// The `PartyCast-Proof` header, as the OpenAPI document describes it.
#[derive(Debug, utoipa::IntoParams)]
#[into_params(parameter_in = Header)]
#[expect(dead_code, reason = "only describes the header; `Proof` reads it")]
pub(super) struct ProofHeader {
    /// A step-up proof (identity §12): `<server_nonce> <signature>`, the
    /// nonce of a challenge from `POST /auth/challenge` and the session
    /// key's signature over the step-up message.
    #[param(rename = "PartyCast-Proof")]
    partycast_proof: String,
}
