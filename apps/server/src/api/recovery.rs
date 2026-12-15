//! A member's recovery phrase (chat.md §14, ADR 0033): reading it, asking
//! for a change with a step-up proof, approving a pending first phrase from a
//! second device, cancelling a change, the sealed snapshot, and an admin's
//! removal. Each change is announced to the member's own connections.

mod admin;

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_identity::StepUp;
use partycast_protocol::{PutRecoverySnapshot, Recovery, SetRecovery};
use rusqlite::Connection;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::devices::{PROOF_REFUSED, ProofHeader, still_signed_in};
use super::step_up::Proof;
use super::{ApiError, ApiJson, Authenticated, ErrorBody};
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{NotFound, RateLimited};
use crate::realtime::Hub;
use crate::recovery::{self, Commitment, Outcome, Refusal};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(read, change, remove))
        .routes(routes!(approve))
        .routes(routes!(cancel))
        .routes(routes!(put_snapshot))
        .merge(admin::routes())
}

/// The signed-in member's recovery phrase: whether one is in effect, and
/// any change waiting. A change whose wait is over shows as in effect.
#[utoipa::path(
    get, path = "/me/recovery",
    operation_id = "getMyRecovery", tag = "recovery",
    security(("session" = [])),
    responses((status = 200, body = Recovery)),
)]
async fn read(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Recovery>, ApiError> {
    let (member_id, key_id, now) = (session.member.id, session.key.id, state.now());
    let recovery = state
        .read(move |connection| Ok(recovery::view(connection, member_id, Some(key_id), now)?))
        .await?;
    Ok(Json(recovery))
}

/// Sets or replaces the signed-in member's phrase.
///
/// Needs a step-up proof whose action is `recovery` and whose subject is the
/// commitment. A first phrase takes effect at once (`200`) when this
/// session's key has been the member's only one for seven days, or since
/// they joined, counting revoked keys; any other change waits seven days
/// (`202`), replacing a change already waiting. Only a second device's
/// approval shortens the wait, and only for a first phrase.
#[utoipa::path(
    put, path = "/me/recovery",
    operation_id = "setMyRecovery", tag = "recovery",
    security(("session" = [])),
    params(ProofHeader),
    request_body = SetRecovery,
    responses(
        (status = 200, body = Recovery, description = "The phrase took effect"),
        (status = 202, body = Recovery, description = "The change waits; see `pending`"),
        (status = 400, body = ErrorBody, description = "`commitment` is not base64url of 32 \
            bytes, or the request is malformed (`bad_request`)"),
        (status = 401, body = ErrorBody, description = PROOF_REFUSED),
        (status = 409, body = ErrorBody, description = "Another member of this server has \
            this commitment, in effect or waiting (`key_in_use`): one phrase recovers one \
            membership"),
        (status = 429, response = RateLimited),
    ),
)]
async fn change(
    State(state): State<AppState>,
    session: Authenticated,
    proof: Proof,
    ApiJson(request): ApiJson<SetRecovery>,
) -> Result<(StatusCode, Json<Recovery>), ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let commitment = Commitment::parse(&request.commitment)
        .ok_or_else(|| ApiError::bad_request("commitment is base64url of 32 bytes"))?;
    proof.verify(
        &state,
        &session,
        &StepUp::recovery(Some(&commitment.to_identity())),
    )?;
    ask(&state, &session, Some(commitment)).await
}

/// Removes the signed-in member's phrase, after seven days.
///
/// Needs a step-up proof whose action is `recovery` and whose subject is
/// `-`. The removal waits seven days (`202`), replacing a change already
/// waiting; recovering with the phrase in that time cancels it.
#[utoipa::path(
    delete, path = "/me/recovery",
    operation_id = "removeMyRecovery", tag = "recovery",
    security(("session" = [])),
    params(ProofHeader),
    responses(
        (status = 202, body = Recovery, description = "The removal waits; see `pending`"),
        (status = 401, body = ErrorBody, description = PROOF_REFUSED),
        (status = 404, body = ErrorBody, description = "No phrase is in effect (`not_found`); \
            cancel a pending first phrase with `DELETE /me/recovery/pending`"),
        (status = 429, response = RateLimited),
    ),
)]
async fn remove(
    State(state): State<AppState>,
    session: Authenticated,
    proof: Proof,
) -> Result<(StatusCode, Json<Recovery>), ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    proof.verify(&state, &session, &StepUp::recovery(None))?;
    ask(&state, &session, None).await
}

/// Asks for the change, refusing it as `recovery::request` says.
async fn ask(
    state: &AppState,
    session: &Authenticated,
    new: Option<Commitment>,
) -> Result<(StatusCode, Json<Recovery>), ApiError> {
    let (member_id, key_id, now) = (session.member.id, session.key.id, state.now());
    state
        .transact(
            move |transaction| {
                still_signed_in(transaction, member_id, key_id)?;
                let asked = recovery::request(transaction, (member_id, key_id), new, now)?;
                let outcome = asked.map_err(refused)?;
                Ok((outcome, views(transaction, (member_id, key_id), now)?))
            },
            move |hub, (outcome, views)| {
                let status = match outcome {
                    Outcome::Immediate => StatusCode::OK,
                    Outcome::Waits => StatusCode::ACCEPTED,
                };
                (status, Json(announce(hub, member_id, views)))
            },
        )
        .await
}

/// Approves the member's pending first phrase from this second device, so
/// it takes effect at once.
///
/// Needs a step-up proof whose action is `approveRecovery` and whose subject
/// is the pending commitment, which the device learned from its sibling, not
/// from this server. This key must not be the one that asked, and both keys
/// must have been the member's for at least seven days.
#[utoipa::path(
    post, path = "/me/recovery/pending/approval",
    operation_id = "approveMyRecovery", tag = "recovery",
    security(("session" = [])),
    params(ProofHeader),
    responses(
        (status = 200, body = Recovery, description = "The phrase took effect"),
        (status = 401, body = ErrorBody, description = PROOF_REFUSED),
        (status = 403, body = ErrorBody, description = "Nothing approvable is pending, this key \
            asked for the change, or one of the two keys is younger than seven days \
            (`approval_not_allowed`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn approve(
    State(state): State<AppState>,
    session: Authenticated,
    proof: Proof,
) -> Result<Json<Recovery>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let (member_id, key_id, now) = (session.member.id, session.key.id, state.now());
    let checker = state.clone();
    state
        .transact(
            move |transaction| {
                still_signed_in(transaction, member_id, key_id)?;
                verify_approval(transaction, (&checker, &session, &proof), now)?;
                recovery::approve(transaction, (member_id, key_id), now)?.map_err(refused)?;
                Ok(views(transaction, (member_id, key_id), now)?)
            },
            move |hub, views| Json(announce(hub, member_id, views)),
        )
        .await
}

/// Checks the proof against the commitment pending now, read in the
/// transaction that approves it, so a proof for a change that was replaced
/// meanwhile fails. With no commitment pending there is nothing to approve.
fn verify_approval(
    connection: &Connection,
    (state, session, proof): (&AppState, &Authenticated, &Proof),
    now: i64,
) -> Result<(), ApiError> {
    let phrase = recovery::current(connection, session.member.id, now)?;
    let pending = phrase.pending.and_then(|pending| pending.commitment);
    let commitment = pending.ok_or_else(ApiError::approval_not_allowed)?;
    proof.verify(
        state,
        session,
        &StepUp::approve_recovery(&commitment.to_identity()),
    )
}

/// Cancels the signed-in member's pending change, from any of their
/// devices. Needs no proof: cancelling only keeps the phrase as it is.
#[utoipa::path(
    delete, path = "/me/recovery/pending",
    operation_id = "cancelMyRecoveryChange", tag = "recovery",
    security(("session" = [])),
    responses(
        (status = 204, description = "The change was cancelled"),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn cancel(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let (member_id, key_id, now) = (session.member.id, session.key.id, state.now());
    state
        .transact(
            move |transaction| {
                still_signed_in(transaction, member_id, key_id)?;
                if !recovery::cancel(transaction, member_id, now)? {
                    return Err(ApiError::missing("pending change"));
                }
                Ok(views(transaction, (member_id, key_id), now)?)
            },
            move |hub, views| {
                announce(hub, member_id, views);
                StatusCode::NO_CONTENT
            },
        )
        .await
}

/// Stores the signed-in member's sealed snapshot of their servers,
/// replacing the last. The server never reads it; only recovering with the
/// phrase returns it.
#[utoipa::path(
    put, path = "/me/recovery/snapshot",
    operation_id = "putMyRecoverySnapshot", tag = "recovery",
    security(("session" = [])),
    request_body = PutRecoverySnapshot,
    responses(
        (status = 204, description = "The snapshot was stored"),
        (status = 400, body = ErrorBody, description = "`sealed` is not base64url of 1 byte \
            to 64 KiB, or the request is malformed (`bad_request`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn put_snapshot(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(request): ApiJson<PutRecoverySnapshot>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let sealed = crate::inbox::decode(&request.sealed)
        .ok_or_else(|| ApiError::bad_request("sealed is base64url of 1 byte to 64 KiB"))?;
    let (member_id, key_id, now) = (session.member.id, session.key.id, state.now());
    state
        .commit(move |transaction| {
            still_signed_in(transaction, member_id, key_id)?;
            recovery::put_snapshot(transaction, member_id, &sealed, now)?;
            Ok(StatusCode::NO_CONTENT)
        })
        .await
}

/// A member's phrase after a change: as the key that made it sees it, and
/// what [`shared_view`] gives.
type Views = (Recovery, (Recovery, Vec<u64>));

/// Member `member_id`'s phrase as a change leaves it, read in the change's
/// transaction for [`announce`] once it is committed.
fn views(
    connection: &Connection,
    (member_id, key_id): (u64, u64),
    now: i64,
) -> rusqlite::Result<Views> {
    let seen = recovery::view(connection, member_id, Some(key_id), now)?;
    Ok((seen, shared_view(connection, member_id, now)?))
}

/// Announces a committed change to member `member_id`'s phrase to their
/// connections. Returns the phrase as the key that made the change sees it.
fn announce(hub: &Hub, member_id: u64, (seen, (shared, approvers)): Views) -> Recovery {
    hub.recovery_updated(member_id, shared, approvers);
    seen
}

/// Member `member_id`'s phrase as every connection receives it, and the
/// keys that may approve its pending change.
pub(super) fn shared_view(
    connection: &Connection,
    member_id: u64,
    now: i64,
) -> rusqlite::Result<(Recovery, Vec<u64>)> {
    let shared = recovery::view(connection, member_id, None, now)?;
    Ok((shared, recovery::approvers(connection, member_id, now)?))
}

pub(super) fn refused(refusal: Refusal) -> ApiError {
    match refusal {
        Refusal::NoPhrase => ApiError::missing("recovery phrase"),
        Refusal::Taken => ApiError::key_in_use(),
        Refusal::NotAllowed => ApiError::approval_not_allowed(),
    }
}
