//! Protocol v1 endpoints under `/api/v1`. Request and response bodies are the
//! types in `partycast-protocol`.

mod auth;
mod channels;
mod community;
mod error;
mod messages;

use axum::Router;
use axum::extract::{FromRequest, FromRequestParts};

pub use auth::{Authenticated, ServerIdentity};
pub use error::ApiError;

use partycast_protocol::Role;
use rusqlite::Connection;

use crate::http::AppState;
use crate::members;

pub fn router() -> Router<AppState> {
    auth::routes()
        .merge(community::routes())
        .merge(channels::routes())
        .merge(messages::routes())
        .route("/realtime", axum::routing::get(crate::realtime::upgrade))
        .fallback(|| async { ApiError::not_found() })
        .method_not_allowed_fallback(|| async { ApiError::method_not_allowed() })
}

/// `axum::Json` whose rejections are [`ApiError`] bodies like every other error.
#[derive(Debug, FromRequest)]
#[from_request(via(axum::Json), rejection(ApiError))]
pub struct ApiJson<T>(pub T);

/// `axum::extract::Path` with [`ApiError`] rejections.
#[derive(Debug, FromRequestParts)]
#[from_request(via(axum::extract::Path), rejection(ApiError))]
pub struct ApiPath<T>(pub T);

/// `axum::extract::Query` with [`ApiError`] rejections.
#[derive(Debug, FromRequestParts)]
#[from_request(via(axum::extract::Query), rejection(ApiError))]
pub struct ApiQuery<T>(pub T);

/// The member's role as stored now. Writes that depend on the role re-read it
/// in their own transaction, so a demotion takes effect on requests already
/// in flight.
pub(crate) fn current_role(connection: &Connection, member_id: u64) -> Result<Role, ApiError> {
    members::get(connection, member_id)?
        .map(|member| member.role)
        .ok_or_else(ApiError::unauthorized)
}

/// Rejects roles this server does not know, which parse as `Role::Unknown`.
pub(crate) fn known(role: Role) -> Result<Role, ApiError> {
    if role == Role::Unknown {
        return Err(ApiError::bad_request("unknown role"));
    }
    Ok(role)
}
