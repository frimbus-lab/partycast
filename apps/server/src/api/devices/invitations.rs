//! `POST /me/device-invitations` (chat.md §11, ADR 0029): a code that
//! enrolls another of the member's devices, made with a step-up proof.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_identity::StepUp;
use partycast_protocol::{CreateDeviceInvitation, CreatedDeviceInvitation};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::super::step_up::Proof;
use super::super::{ApiError, ApiJson, Authenticated, ErrorBody};
use super::{PROOF_REFUSED, ProofHeader};
use crate::db::unix_time;
use crate::enrollment::{self, DEVICE_LIFETIME, Kind, NewCode};
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::RateLimited;

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(create))
}

/// Creates a device invitation: a code, shown once, that enrolls another of
/// the signed-in member's devices when it signs in with `enroll`.
///
/// Needs a step-up proof whose action is `deviceInvitation`, with an empty
/// subject. The code is used once and expires after `expiresIn` seconds,
/// 30 days at most and by default.
#[utoipa::path(
    post, path = "/me/device-invitations",
    operation_id = "createDeviceInvitation", tag = "devices",
    security(("session" = [])),
    params(ProofHeader),
    request_body = CreateDeviceInvitation,
    responses(
        (status = 201, body = CreatedDeviceInvitation),
        (status = 400, body = ErrorBody, description = "`expiresIn` is under 60 seconds or \
            over 30 days, or the request is malformed (`bad_request`)"),
        (status = 401, body = ErrorBody, description = PROOF_REFUSED),
        (status = 429, response = RateLimited),
    ),
)]
async fn create(
    State(state): State<AppState>,
    session: Authenticated,
    proof: Proof,
    ApiJson(request): ApiJson<CreateDeviceInvitation>,
) -> Result<(StatusCode, Json<CreatedDeviceInvitation>), ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let lifetime = enrollment::lifetime(request.expires_in, DEVICE_LIFETIME, DEVICE_LIFETIME)
        .ok_or_else(|| ApiError::bad_request("expiresIn is 60 seconds to 30 days"))?;
    proof.verify(&state, &session, &StepUp::device_invitation())?;
    let now = unix_time();
    let code = NewCode {
        member_id: session.member.id,
        kind: Kind::Device,
        created_by: Some(session.member.id),
        created_by_key: Some(session.key.id),
        expires_at: now + lifetime.cast_signed(),
        sign_out_devices: false,
    };
    let created = state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            super::change::still_signed_in(&transaction, code.member_id, session.key.id)?;
            let (id, secret) = enrollment::create(&transaction, &code, now)?;
            transaction.commit()?;
            Ok::<_, ApiError>(CreatedDeviceInvitation {
                id,
                code: secret.as_str().to_owned(),
                expires_at: code.expires_at.unsigned_abs(),
            })
        })
        .await?;
    Ok((StatusCode::CREATED, Json(created)))
}
