//! The server password from Server settings → Access (ADR 0035, joining §4).
//! Changing or removing it affects nobody who already joined.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{PasswordAccess, ServerAccess, SetServerPassword};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, ApiJson, Authenticated, ErrorBody};
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{BadRequest, Forbidden, RateLimited};
use crate::password::{self, MAX_CHARS, MIN_CHARS, Password, store};
use crate::permissions::Permission;

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(get_access))
        .routes(routes!(set_password, remove_password))
}

/// Whether the server has a password, and the role it grants. Needs admin.
#[utoipa::path(
    get, path = "/server/access",
    operation_id = "getServerAccess", tag = "community",
    security(("session" = [])),
    responses(
        (status = 200, body = ServerAccess),
        (status = 403, response = Forbidden),
    ),
)]
async fn get_access(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<ServerAccess>, ApiError> {
    session.require(Permission::ManageServer)?;
    let stored = state
        .db
        .call(|connection| Ok::<_, ApiError>(store::get(connection)?))
        .await?;
    Ok(Json(ServerAccess {
        password: PasswordAccess {
            set: stored.hash.is_some(),
            role: stored.role,
            changed_at: stored.changed_at.map(i64::unsigned_abs),
        },
    }))
}

/// Sets or changes the server password, and the role people who join with it
/// get: `newMember` or `member`. Needs admin.
#[utoipa::path(
    put, path = "/server/password",
    operation_id = "setServerPassword", tag = "community",
    security(("session" = [])),
    request_body = SetServerPassword,
    responses(
        (status = 204, description = "The password is set"),
        (status = 400, response = BadRequest),
        (status = 403, response = Forbidden),
        (status = 429, response = RateLimited),
        (status = 503, body = ErrorBody, description = "Two server passwords are being \
            hashed already (`busy`); retry after `Retry-After` seconds"),
    ),
)]
async fn set_password(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(request): ApiJson<SetServerPassword>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    session.require(Permission::ManageServer)?;
    if request
        .role
        .is_some_and(|role| !store::is_password_role(role))
    {
        return Err(ApiError::bad_request("role must be newMember or member"));
    }
    let password = Password::new(&request.password).ok_or_else(|| {
        ApiError::bad_request(format!(
            "passwords are {MIN_CHARS} to {MAX_CHARS} characters"
        ))
    })?;
    let hash = state.joins.hash(move || password::hash(&password)).await?;
    let (actor, role, now) = (session.member.id, request.role, unix_time());
    state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            store::set(&transaction, (&hash, role), Some(actor), now)?;
            transaction.commit()?;
            Ok::<_, ApiError>(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Removes the server password, so discovery no longer lists `password`.
/// Needs admin.
#[utoipa::path(
    delete, path = "/server/password",
    operation_id = "removeServerPassword", tag = "community",
    security(("session" = [])),
    responses(
        (status = 204, description = "No password is set"),
        (status = 403, response = Forbidden),
        (status = 429, response = RateLimited),
    ),
)]
async fn remove_password(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    session.require(Permission::ManageServer)?;
    let (actor, now) = (session.member.id, unix_time());
    state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            store::remove(&transaction, Some(actor), now)?;
            transaction.commit()?;
            Ok::<_, ApiError>(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
