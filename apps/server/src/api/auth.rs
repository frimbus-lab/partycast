//! Sign-in (identity spec §7) and sessions. The flow is specified in
//! `docs/spec/joining.md`.

use axum::Json;
use axum::extract::{FromRequestParts, State};
use axum::http::StatusCode;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use partycast_identity::{
    AuthContext, EnrollmentCode, Fingerprint, IdentityError, Origin, PublicKey, RecoveryLink,
    SigningKey, decode_signature, encode_signature, sign_server_proof, verify_member_auth,
};
use partycast_protocol::{
    Challenge, ChallengeRequest, Member, ServerFrame, Session, SessionRequest,
};
use rusqlite::{Connection, TransactionBehavior};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, ApiJson, ClientIp, ErrorBody};
use crate::challenges::Pending;
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::RateLimited;
use crate::permissions::{self, Permission};
use crate::sessions::SessionKey;
use crate::{bans, devices, invitations, members, sessions, text, token};

/// What the server signs with, and the origin and fingerprint it signs for.
#[derive(Debug)]
pub struct ServerIdentity {
    origin: Origin,
    fingerprint: Fingerprint,
    key: SigningKey,
}

impl ServerIdentity {
    pub fn new(origin: Origin, key: SigningKey) -> Self {
        Self {
            origin,
            fingerprint: PublicKey::of(&key).fingerprint(),
            key,
        }
    }

    pub const fn fingerprint(&self) -> &Fingerprint {
        &self.fingerprint
    }

    /// The origin members reach the server at.
    pub const fn origin(&self) -> &Origin {
        &self.origin
    }

    /// The recovery link for `code`, in both forms (identity §13).
    pub fn recovery_link(&self, code: EnrollmentCode) -> RecoveryLink {
        RecoveryLink::new(self.origin.clone(), code, self.fingerprint.clone())
    }

    /// The invitation link for `code`.
    pub fn invitation_link(&self, code: &str) -> String {
        invitations::link(&self.origin, code, &self.fingerprint)
    }

    pub(super) fn context(
        &self,
        server_nonce: &str,
        client_nonce: &str,
        issued_at: u64,
    ) -> Result<AuthContext, IdentityError> {
        let (origin, fingerprint) = (self.origin.clone(), self.fingerprint.clone());
        AuthContext::new(origin, fingerprint, server_nonce, client_nonce, issued_at)
    }
}

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(challenge))
        .routes(routes!(sign_in, sign_out))
        .merge(recover::routes())
}

/// Starts a sign-in.
///
/// The server proves its identity and issues a single-use challenge that
/// expires after 60 seconds.
#[utoipa::path(
    post, path = "/auth/challenge",
    operation_id = "createChallenge", tag = "auth",
    request_body = ChallengeRequest,
    responses(
        (status = 200, body = Challenge),
        (status = 429, response = RateLimited),
        (status = 503, description = "Too many sign-ins in progress (`busy`)", body = ErrorBody),
    ),
)]
async fn challenge(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    ApiJson(request): ApiJson<ChallengeRequest>,
) -> Result<Json<Challenge>, ApiError> {
    state.limit(Limit::SignIn, Client::address(ip))?;
    let server_nonce = token::generate::<32>()?;
    let issued_at = unix_time().unsigned_abs();
    let context = state
        .identity
        .context(&server_nonce, &request.client_nonce, issued_at)
        .map_err(|_| ApiError::bad_request("clientNonce must be base64url of 32 bytes"))?;
    let proof = encode_signature(&sign_server_proof(&state.identity.key, &context));
    let pending = Pending {
        client_nonce: request.client_nonce,
        issued_at,
    };
    if !state.challenges.insert(server_nonce.clone(), pending) {
        return Err(ApiError::busy());
    }
    Ok(Json(Challenge {
        server_nonce,
        issued_at,
        proof,
    }))
}

/// Signs in with a signed challenge.
///
/// A key that is not a member yet joins first with `join`: with an
/// invitation, with the server password, or, when discovery's `access` lists
/// `request`, with only a nickname, as a new member who waits for approval.
/// Or it enrolls with `enroll`, the code of a device invitation or a recovery
/// link, as a key of the member the code names.
#[utoipa::path(
    post, path = "/auth/session",
    operation_id = "signIn", tag = "auth",
    request_body = SessionRequest,
    responses(
        (status = 200, body = Session),
        (status = 400, body = ErrorBody, description = "The body is malformed, has both \
            `join` and `enroll`, or the label breaks the nickname rules (`bad_request`), or the nickname breaks the rules \
            (`invalid_nickname`)"),
        (status = 401, body = ErrorBody, description = "The challenge or signature was rejected \
            (`authentication_failed`); request a new challenge"),
        (status = 403, body = ErrorBody, description = "The key is not a member (`not_a_member`), \
            the key was revoked from its member and signs in without joining \
            (`device_revoked`), the invitation, device invitation or recovery link is unknown, \
            expired, revoked or used up, or the join has neither \
            an invitation nor a correct password on a server without `request` \
            (`invitation_invalid`), the server password is wrong (`password_incorrect`), \
            or the key is banned (`banned`)"),
        (status = 409, body = ErrorBody, description = "Another member's nickname matches the \
            one to join with (`nickname_taken`); choose another; or the key to enroll \
            belongs to another member, or was revoked from one (`key_in_use`)"),
        (status = 429, response = RateLimited),
        (status = 503, body = ErrorBody, description = "Two server passwords are being \
            checked already (`busy`); retry after `Retry-After` seconds"),
    ),
)]
async fn sign_in(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    ApiJson(request): ApiJson<SessionRequest>,
) -> Result<Json<Session>, ApiError> {
    let client = Client::address(ip);
    state.limit(Limit::SignIn, client)?;
    if request.join.is_some() && request.enroll.is_some() {
        return Err(ApiError::bad_request("join and enroll are alternatives"));
    }
    let key = verify(&state, &request)
        .ok_or_else(ApiError::authentication_failed)?
        .to_string();
    let label = request.label.as_deref().map(device_label).transpose()?;
    if let Some(enroll) = request.enroll {
        return enroll::sign_in(&state, (key, label), enroll.code)
            .await
            .map(Json);
    }
    let admission = match request.join {
        Some(join) => Some(
            join::admit(&state, client, &key, join)
                .await?
                .labelled(label),
        ),
        None => None,
    };
    join_session(&state, key, admission).await.map(Json)
}

/// Signs in `key`, already verified, joining first with `admission`, and
/// announces a member who joined.
async fn join_session(
    state: &AppState,
    key: String,
    admission: Option<join::Admission>,
) -> Result<Session, ApiError> {
    let now = state.now();
    state
        .write(move |connection, hub| {
            let (session, joined) = start_session(connection, &key, admission, now)?;
            if joined {
                let member = session.member.clone();
                hub.broadcast(|seq| ServerFrame::MemberJoined { seq, member });
            }
            Ok(session)
        })
        .await
}

/// Checks the member's signature against a challenge this server issued. The
/// challenge is consumed whether or not the check passes.
fn verify(state: &AppState, request: &SessionRequest) -> Option<PublicKey> {
    let pending = state.challenges.take(&request.server_nonce)?;
    let key: PublicKey = request.key.parse().ok()?;
    let signature = decode_signature(&request.signature).ok()?;
    let context = state
        .identity
        .context(
            &request.server_nonce,
            &pending.client_nonce,
            pending.issued_at,
        )
        .ok()?;
    verify_member_auth(&key, &context, &signature).ok()?;
    Some(key)
}

/// Signs in an existing member, or joins first. One transaction, so a
/// failed join neither spends the invitation nor leaves a member without a
/// session. Also returns whether the key just joined.
fn start_session(
    connection: &mut Connection,
    key: &str,
    admission: Option<join::Admission>,
    now: i64,
) -> Result<(Session, bool), ApiError> {
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = members::find_by_key(&transaction, key)?;
    if existing.is_none() {
        refuse_newcomer(&transaction, key, admission.is_some())?;
    }
    let joined = existing.is_none();
    let member = existing.map_or_else(|| join::join_with(&transaction, key, admission, now), Ok)?;
    let session = open_session(&transaction, key, member, now)?;
    transaction.commit()?;
    Ok((session, joined))
}

/// A new session for `key`, `member`'s, recording the day it was seen.
/// Sessions read the system clock even when the server's clock is moved
/// (`AppState::with_wall_clock`): they expire as `Authenticated` checks.
fn open_session(
    connection: &Connection,
    key: &str,
    member: Member,
    now: i64,
) -> Result<Session, ApiError> {
    devices::seen(connection, key, now)?;
    let (token, expires_at) = sessions::create(connection, key, unix_time())?;
    Ok(Session {
        token,
        expires_at: expires_at.unsigned_abs(),
        member,
    })
}

/// Refuses a key that is no member's: a banned one, and a revoked one that
/// signs in without joining. A revoked key that joins becomes a new member,
/// as any other key would (ADR 0031).
fn refuse_newcomer(connection: &Connection, key: &str, joining: bool) -> Result<(), ApiError> {
    if bans::is_banned(connection, key)? {
        return Err(ApiError::banned());
    }
    if !joining && devices::is_revoked(connection, key)? {
        return Err(ApiError::device_revoked());
    }
    Ok(())
}

/// A device label, normalized: the nickname rules (chat.md §11).
pub(super) fn device_label(raw: &str) -> Result<String, ApiError> {
    text::normalize_name(raw)
        .ok_or_else(|| ApiError::bad_request("labels are 1 to 32 characters, as nicknames are"))
}

/// Ends the session.
#[utoipa::path(
    delete, path = "/auth/session",
    operation_id = "signOut", tag = "auth",
    security(("session" = [])),
    responses((status = 204, description = "The session ended")),
)]
async fn sign_out(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<StatusCode, ApiError> {
    state
        .db
        .call(move |connection| Ok::<_, ApiError>(sessions::delete(connection, &session.token)?))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Extracts the member behind `Authorization: Bearer <token>`, or rejects the
/// request with `unauthorized`.
#[derive(Debug)]
pub struct Authenticated {
    pub member: Member,
    /// The key the session signed in with.
    pub key: SessionKey,
    token: String,
}

impl FromRequestParts<AppState> for Authenticated {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let token = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(bearer_token)
            .ok_or_else(ApiError::unauthorized)?
            .to_owned();
        let lookup = token.clone();
        let signed = state
            .db
            .call(move |connection| {
                Ok::<_, ApiError>(sessions::authenticate(connection, &lookup, unix_time())?)
            })
            .await?
            .ok_or_else(ApiError::unauthorized)?;
        Ok(Self {
            member: signed.member,
            key: signed.key,
            token,
        })
    }
}

/// The token in an `Authorization` value of `Bearer <token>`, with the scheme
/// name in any letter case (joining §2).
fn bearer_token(value: &str) -> Option<&str> {
    let (scheme, token) = value.split_once(' ')?;
    scheme
        .eq_ignore_ascii_case("bearer")
        .then_some(token.trim())
}

impl Authenticated {
    /// Checks the member's role.
    ///
    /// # Errors
    /// Returns `forbidden` unless the role allows `permission`.
    pub fn require(&self, permission: Permission) -> Result<(), ApiError> {
        permissions::allows(self.member.role, permission)
            .then_some(())
            .ok_or_else(ApiError::forbidden)
    }
}

mod enroll;
mod join;
#[cfg(test)]
mod properties;
mod recover;
