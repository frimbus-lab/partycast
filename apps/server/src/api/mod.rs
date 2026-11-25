//! Protocol v1 endpoints under `/api/v1`. Request and response bodies are the
//! types in `partycast-protocol`.

mod auth;
mod channels;
mod community;
mod error;
mod messages;

use axum::Router;
use std::convert::Infallible;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

use axum::extract::{ConnectInfo, FromRequest, FromRequestParts};
use axum::http::HeaderName;
use axum::http::request::Parts;

pub use auth::{Authenticated, ServerIdentity};
pub use error::ApiError;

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
    pub id: u64,
}

/// The endpoints with their OpenAPI annotations.
pub fn routes() -> OpenApiRouter<AppState> {
    auth::routes()
        .merge(community::routes())
        .merge(channels::routes())
        .merge(messages::routes())
        .merge(crate::realtime::routes())
}

pub fn router() -> Router<AppState> {
    let (router, _) = routes().split_for_parts();
    router
        .fallback(|| async { ApiError::not_found() })
        .method_not_allowed_fallback(|| async { ApiError::method_not_allowed() })
}

/// The client's address: from the configured proxy header when present,
/// otherwise the connection's. Rate limits key on it.
#[derive(Debug, Clone, Copy)]
pub struct ClientIp(pub IpAddr);

impl FromRequestParts<AppState> for ClientIp {
    type Rejection = Infallible;

    fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> impl Future<Output = Result<Self, Infallible>> + Send {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|ConnectInfo(address)| address.ip());
        // Only a proxy on this host or the private network can vouch for a
        // client; anyone else could write the header themselves.
        let forwarded = state
            .client_ip_header
            .as_ref()
            .filter(|_| peer.is_none_or(|address| is_internal(&address)))
            .and_then(|name| forwarded_ip(parts, name));
        let address = forwarded
            .or(peer)
            .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
        std::future::ready(Ok(Self(address)))
    }
}

/// The address in `header`. A proxy appends the address it saw to a list, so
/// the last one is the one it vouches for.
fn forwarded_ip(parts: &Parts, header: &HeaderName) -> Option<IpAddr> {
    // The last line too: a proxy may add its own line after the client's.
    let value = parts
        .headers
        .get_all(header)
        .iter()
        .next_back()?
        .to_str()
        .ok()?;
    value.rsplit(',').next()?.trim().parse().ok()
}

/// Loopback, private or link-local: where a reverse proxy for this server runs.
fn is_internal(address: &IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unique_local()
                || v6.is_unicast_link_local()
                || v6
                    .to_ipv4_mapped()
                    .is_some_and(|v4| is_internal(&IpAddr::V4(v4)))
        }
    }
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
