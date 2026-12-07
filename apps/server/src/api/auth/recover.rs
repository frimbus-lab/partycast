//! Recovering a membership with the recovery phrase (joining §7, ADR 0033):
//! the recovery key signs the new device's key over a challenge, the server
//! finds the member by the commitment to that recovery key, and enrolls the
//! key as enrolling with a recovery link does, in one transaction.

use axum::Json;
use axum::extract::State;
use partycast_identity::{
    PublicKey, RecoveryCommitment, decode_signature, verify_member_auth, verify_recover,
};
use partycast_protocol::{AuditAction, EnrolledVia, RecoverRequest, RecoveredSession};
use rusqlite::{Connection, TransactionBehavior};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::enroll::{Enrolled, announce, record, sign_out_others};
use super::{ApiError, ApiJson, ClientIp, ErrorBody, device_label, open_session};
use crate::devices::{self, NewKey};
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::RateLimited;
use crate::recovery::{self, Commitment};
use crate::{bans, members};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(recover))
}

/// What a recovery asks for, its signatures checked.
#[derive(Debug)]
struct Recovery {
    /// The new device's key.
    key: String,
    /// The commitment to the recovery key that signed it.
    commitment: Commitment,
    label: Option<String>,
    sign_out_devices: bool,
    new_commitment: Option<Commitment>,
}

/// Recovers a membership with the recovery phrase.
///
/// The recovery key signs the recover message, and the new device's key the
/// member message, over one challenge. The member whose phrase in effect is
/// that recovery key's gets the new key (`enrolledVia: recoveryPhrase`); a
/// key already theirs is kept. Any change waiting is cancelled, the
/// member's other keys are revoked unless `signOutDevices` is `false`, and
/// `newCommitment` replaces the phrase at once. Returns a session and the
/// sealed snapshot of the member's servers.
#[utoipa::path(
    post, path = "/auth/recover",
    operation_id = "recover", tag = "auth",
    request_body = RecoverRequest,
    responses(
        (status = 200, body = RecoveredSession),
        (status = 400, body = ErrorBody, description = "The body is malformed, the label breaks \
            the nickname rules, or `newCommitment` is not base64url of 32 bytes \
            (`bad_request`)"),
        (status = 401, body = ErrorBody, description = "A signature or the challenge was \
            rejected, or no member has this phrase in effect (`authentication_failed`); \
            request a new challenge"),
        (status = 403, body = ErrorBody, description = "The key is banned (`banned`)"),
        (status = 409, body = ErrorBody, description = "The key belongs to another member, or \
            was revoked from one, or another member has `newCommitment` (`key_in_use`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn recover(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    ApiJson(request): ApiJson<RecoverRequest>,
) -> Result<Json<RecoveredSession>, ApiError> {
    state.limit(Limit::SignIn, Client::address(ip))?;
    let (key, commitment) = verify(&state, &request).ok_or_else(ApiError::authentication_failed)?;
    let label = request.label.as_deref().map(device_label).transpose()?;
    let new_commitment = (request.new_commitment.as_deref())
        .map(|text| {
            Commitment::parse(text)
                .ok_or_else(|| ApiError::bad_request("newCommitment is base64url of 32 bytes"))
        })
        .transpose()?;
    let recovery = Recovery {
        key: key.to_string(),
        commitment,
        label,
        sign_out_devices: request.sign_out_devices.unwrap_or(true),
        new_commitment,
    };
    sign_in(&state, recovery).await.map(Json)
}

/// Checks both signatures against a challenge this server issued, which is
/// consumed whether or not they verify. Returns the device's key and the
/// commitment to the recovery key on this server.
fn verify(state: &AppState, request: &RecoverRequest) -> Option<(PublicKey, Commitment)> {
    let pending = state.challenges.take(&request.server_nonce)?;
    let key: PublicKey = request.key.parse().ok()?;
    let recovery_key: PublicKey = request.recovery_key.parse().ok()?;
    let context = state
        .identity
        .context(
            &request.server_nonce,
            &pending.client_nonce,
            pending.issued_at,
        )
        .ok()?;
    let signature = decode_signature(&request.signature).ok()?;
    verify_member_auth(&key, &context, &signature).ok()?;
    let recovery_signature = decode_signature(&request.recovery_signature).ok()?;
    verify_recover(&recovery_key, &context, &key, &recovery_signature).ok()?;
    let commitment = RecoveryCommitment::of(state.identity.fingerprint(), &recovery_key);
    Some((key, Commitment::of(&commitment)))
}

/// Recovers, opens the session, and announces the member's devices and
/// phrase; signing out their other devices also takes them out of voice.
async fn sign_in(state: &AppState, recovery: Recovery) -> Result<RecoveredSession, ApiError> {
    let now = state.now();
    let (recovered, voice) = state
        .write(move |connection, hub| {
            let transaction =
                connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let (enrolled, snapshot) = recover_member(&transaction, &recovery, now)?;
            let member = enrolled.member().clone();
            let session = open_session(&transaction, &recovery.key, member, now)?;
            let (shared, approvers) =
                super::super::recovery::shared_view(&transaction, session.member.id, now)?;
            transaction.commit()?;
            hub.recovery_updated(session.member.id, shared, approvers);
            let snapshot = snapshot.map(|bytes| data_encoding::BASE64URL_NOPAD.encode(&bytes));
            Ok((
                RecoveredSession::new(session, snapshot),
                announce(hub, enrolled),
            ))
        })
        .await?;
    if let Some(livekit) = &state.voice {
        livekit.perform(voice);
    }
    crate::watch::settle(state, recovered.member.id).await;
    Ok(recovered)
}

/// Enrolls the key for the member whose phrase in effect has the
/// commitment, and returns what changed with their snapshot.
///
/// # Errors
/// `banned`, `authentication_failed` or `key_in_use`, in that order.
fn recover_member(
    connection: &Connection,
    recovery: &Recovery,
    now: i64,
) -> Result<(Enrolled, Option<Vec<u8>>), ApiError> {
    if bans::is_banned(connection, &recovery.key)? {
        return Err(ApiError::banned());
    }
    let member_id = recovery::find_member(connection, &recovery.commitment, now)?
        .ok_or_else(ApiError::authentication_failed)?;
    recovery::settle(connection, member_id, now)?;
    let key_id = key_for(connection, member_id, recovery, now)?;
    let detail = (AuditAction::MemberRecovered, "phrase");
    record(connection, member_id, detail, now)?;
    recovery::cancel(connection, member_id, now)?;
    if recovery.sign_out_devices {
        sign_out_others(connection, (member_id, key_id), now)?;
    }
    if let Some(new) = recovery.new_commitment.clone() {
        recovery::replace_now(connection, (member_id, key_id), new, now)?
            .map_err(super::super::recovery::refused)?;
    }
    let member = members::get(connection, member_id)?.ok_or_else(ApiError::not_a_member)?;
    let devices = devices::list(connection, member_id, None)?;
    let enrolled = Enrolled::Added {
        member,
        devices,
        signed_out: recovery.sign_out_devices,
    };
    Ok((enrolled, recovery::snapshot(connection, member_id)?))
}

/// The id of the recovering key as member `member_id`'s: kept when it is
/// theirs already, enrolled when it is no member's or was revoked from them.
///
/// # Errors
/// `key_in_use` for a key of another member, or one revoked from one.
fn key_for(
    connection: &Connection,
    member_id: u64,
    recovery: &Recovery,
    now: i64,
) -> Result<u64, ApiError> {
    let key = recovery.key.as_str();
    match members::find_by_key(connection, key)? {
        Some(member) if member.id == member_id => {
            return devices::id_of(connection, member_id, key)?
                .ok_or_else(ApiError::authentication_failed);
        }
        Some(_) => return Err(ApiError::key_in_use()),
        None => {}
    }
    if devices::revoked_from(connection, key)?.is_some_and(|from| from != member_id) {
        return Err(ApiError::key_in_use());
    }
    let new_key = NewKey {
        public_key: key,
        member_id,
        label: recovery.label.as_deref(),
        enrolled_via: EnrolledVia::RecoveryPhrase,
        added_by: None,
    };
    let key_id = devices::add(connection, new_key, now)?;
    let detail = (
        AuditAction::DeviceAdded,
        EnrolledVia::RecoveryPhrase.as_str(),
    );
    record(connection, member_id, detail, now)?;
    Ok(key_id)
}
