//! Protocol v1 endpoints under `/api/v1`. Request and response bodies are the
//! types in `partycast-protocol`.

mod access;
pub(crate) mod attachments;
mod auth;
mod avatars;
mod channels;
mod community;
mod devices;
mod error;
mod inbox;
mod json;
mod messages;
mod moderation;
mod profile;
mod reactions;
mod recovery;
mod recovery_links;
mod server;
mod step_up;
mod version;
mod visibility;
mod voice;
mod watch;

use axum::Router;
use std::convert::Infallible;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;

pub use auth::{Authenticated, ServerIdentity};
pub use error::ApiError;
pub use json::ApiJson;

use partycast_protocol::Role;
use rusqlite::Connection;
use utoipa_axum::router::OpenApiRouter;

use crate::http::AppState;
use crate::members;

/// The protocol body of an error response, as opposed to [`ApiError`], which
/// builds one.
pub(crate) use partycast_protocol::ApiError as ErrorBody;

/// `{id}` in a path.
#[derive(Debug, serde::Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Path)]
pub(crate) struct Id {
    /// The id of the member, channel, message or invitation.
    #[param(minimum = 1)]
    pub id: u64,
}

/// The endpoints with their OpenAPI annotations.
pub fn routes() -> OpenApiRouter<AppState> {
    auth::routes()
        .merge(community::routes())
        .merge(channels::routes())
        .merge(messages::routes())
        .merge(reactions::routes())
        .merge(moderation::routes())
        .merge(server::routes())
        .merge(access::routes())
        .merge(profile::routes())
        .merge(devices::routes())
        .merge(inbox::routes())
        .merge(recovery::routes())
        .merge(recovery_links::routes())
        .merge(crate::pairing::routes())
        .merge(avatars::routes())
        .merge(attachments::routes())
        .merge(voice::routes())
        .merge(watch::routes())
        .merge(version::routes())
        .merge(crate::realtime::routes())
}

pub fn router() -> Router<AppState> {
    let (router, _) = routes().split_for_parts();
    router
        .fallback(|| async { ApiError::not_found() })
        .method_not_allowed_fallback(|| async { ApiError::method_not_allowed() })
}

/// The client's address, which rate limits key on: the connection's, or,
/// from a trusted proxy, the one its headers give ([`crate::client_ip`]).
#[derive(Debug, Clone, Copy)]
pub struct ClientIp(pub IpAddr);

impl FromRequestParts<AppState> for ClientIp {
    type Rejection = Infallible;

    fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> impl Future<Output = Result<Self, Infallible>> + Send {
        // Requests served by `run_http` always carry the peer; one without
        // it (in-process tests) is no proxy, so its headers are ignored.
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED), |ConnectInfo(address)| {
                address.ip()
            });
        let address = state.client_ip.resolve(peer, &parts.headers);
        std::future::ready(Ok(Self(address)))
    }
}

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
