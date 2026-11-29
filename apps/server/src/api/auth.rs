//! Sign-in (identity spec §7) and sessions. The flow is specified in
//! `docs/spec/joining.md`.

use axum::Json;
use axum::extract::{FromRequestParts, State};
use axum::http::StatusCode;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use partycast_identity::{
    AuthContext, Fingerprint, IdentityError, Origin, PublicKey, SigningKey, decode_signature,
    encode_signature, sign_server_proof, verify_member_auth,
};
use partycast_protocol::{
    AuditAction, Challenge, ChallengeRequest, JoinRequest, Member, ServerFrame, Session,
    SessionRequest,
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
use crate::{audit, bans, invitations, members, nicknames, sessions, text, token};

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

    /// The invitation link for `code`.
    pub fn invitation_link(&self, code: &str) -> String {
        invitations::link(&self.origin, code, &self.fingerprint)
    }

    fn context(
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
/// A key that is not a member yet joins first with `join`.
#[utoipa::path(
    post, path = "/auth/session",
    operation_id = "signIn", tag = "auth",
    request_body = SessionRequest,
    responses(
        (status = 200, body = Session),
        (status = 400, body = ErrorBody, description = "The body is malformed (`bad_request`), \
            or the nickname breaks the rules (`invalid_nickname`)"),
        (status = 401, body = ErrorBody, description = "The challenge or signature was rejected \
            (`authentication_failed`); request a new challenge"),
        (status = 403, body = ErrorBody, description = "The key is not a member (`not_a_member`), \
            the invitation is unknown, expired, revoked or used up (`invitation_invalid`), \
            or the key is banned (`banned`)"),
        (status = 409, body = ErrorBody, description = "Another member's nickname matches the \
            one to join with (`nickname_taken`); choose another"),
        (status = 429, response = RateLimited),
    ),
)]
async fn sign_in(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    ApiJson(request): ApiJson<SessionRequest>,
) -> Result<Json<Session>, ApiError> {
    state.limit(Limit::SignIn, Client::address(ip))?;
    let key = verify(&state, &request).ok_or_else(ApiError::authentication_failed)?;
    let join = request.join;
    let now = unix_time();
    let session = state
        .write(move |connection, hub| {
            let (session, joined) = start_session(connection, &key.to_string(), join, now)?;
            if joined {
                let member = session.member.clone();
                hub.broadcast(|seq| ServerFrame::MemberJoined { seq, member });
            }
            Ok(session)
        })
        .await?;
    Ok(Json(session))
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

/// Signs in an existing member, or joins first with the invitation. One
/// transaction, so a failed join neither spends the invitation nor leaves a
/// member without a session. Also returns whether the key just joined.
fn start_session(
    connection: &mut Connection,
    key: &str,
    join: Option<JoinRequest>,
    now: i64,
) -> Result<(Session, bool), ApiError> {
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = members::find_by_key(&transaction, key)?;
    if existing.is_none() && bans::is_banned(&transaction, key)? {
        return Err(ApiError::banned());
    }
    let joined = existing.is_none();
    let member = existing.map_or_else(|| join_with(&transaction, key, join, now), Ok)?;
    let (token, expires_at) = sessions::create(&transaction, key, now)?;
    transaction.commit()?;
    let session = Session {
        token,
        expires_at: expires_at.unsigned_abs(),
        member,
    };
    Ok((session, joined))
}

fn join_with(
    connection: &Connection,
    key: &str,
    join: Option<JoinRequest>,
    now: i64,
) -> Result<Member, ApiError> {
    let join = join.ok_or_else(ApiError::not_a_member)?;
    let nickname = text::normalize_name(&join.nickname).ok_or_else(ApiError::invalid_nickname)?;
    let role = invitations::redeem(connection, &join.invitation, now)?
        .ok_or_else(ApiError::invitation_invalid)?;
    // Only after the invitation, so nobody without one can learn members' nicknames.
    // The transaction rolls back, so a refused join spends no use.
    if nicknames::is_taken(connection, &nickname, None)? {
        return Err(ApiError::nickname_taken());
    }
    let member = members::create(connection, &nickname, role, key, now)?;
    let change = audit::Change {
        actor: Some(member.id),
        action: AuditAction::MemberJoined,
        target: Some(member.id),
        detail: Some(role.as_str()),
    };
    audit::record(connection, change, now)?;
    Ok(member)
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
        let member = state
            .db
            .call(move |connection| {
                Ok::<_, ApiError>(sessions::authenticate(connection, &lookup, unix_time())?)
            })
            .await?
            .ok_or_else(ApiError::unauthorized)?;
        Ok(Self { member, token })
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

#[cfg(test)]
mod properties;
