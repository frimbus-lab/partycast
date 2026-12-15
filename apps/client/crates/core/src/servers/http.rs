//! JSON over HTTP/1.1 to one server, on connections from [`Network::open`].
//! Redirects are returned as errors, never followed (identity §7), and every
//! error response is read as the specification's `{ error, message }`.

use std::time::Duration;

use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Bytes;
use hyper::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE, HOST, HeaderMap, RETRY_AFTER};
use hyper::{Method, StatusCode};
use hyper_util::rt::TokioIo;
use partycast_identity::Origin;
use partycast_protocol::{ApiError, ErrorCode};
use serde::Serialize;
use serde::de::DeserializeOwned;

use super::link::authority;
use super::net::{Io, Network};
use super::session::SessionToken;

/// Time allowed for a response, body included, once connected. It only ends
/// a request that hangs.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
/// Larger response bodies are refused. A page of 100 messages of 4000
/// characters stays well under it.
pub const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;

/// Why a request to a server failed.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RequestError {
    /// The origin is not a joined server or one being inspected (ADR 0008).
    #[error("{0} is not a server this device joined")]
    NotAllowed(Origin),
    #[error("the server could not be reached: {0}")]
    Unreachable(String),
    #[error("the server did not answer in time")]
    TimedOut,
    #[error("the server's TLS connection failed: {0}")]
    Tls(String),
    /// The server refused the request with one of the specification's codes.
    /// Codes this client does not know arrive as [`ErrorCode::Unknown`] and are
    /// treated like `internal`.
    #[error("the server answered {status} {code:?}")]
    Server {
        status: u16,
        code: ErrorCode,
        /// `Retry-After`, sent with `rate_limited` and `busy`.
        retry_after: Option<Duration>,
    },
    /// The request could not be written, such as a token the server sent with
    /// characters a header cannot carry.
    #[error("the request could not be written: {0}")]
    Invalid(String),
    /// The answer is not one the protocol defines.
    #[error("the server's answer ({status}) is not PartyCast's")]
    Unexpected { status: u16 },
}

impl RequestError {
    pub(crate) fn unreachable(error: impl std::fmt::Display) -> Self {
        Self::Unreachable(error.to_string())
    }

    /// The specification's error code, when the server sent one.
    pub const fn code(&self) -> Option<ErrorCode> {
        match self {
            Self::Server { code, .. } => Some(*code),
            _ => None,
        }
    }

    /// Whether the same request may succeed later without anything changing
    /// on this device: the network, an overloaded server, or a rate limit.
    pub const fn is_transient(&self) -> bool {
        match self {
            Self::Unreachable(_) | Self::TimedOut | Self::Tls(_) | Self::Unexpected { .. } => true,
            Self::Server { code, .. } => matches!(
                code,
                ErrorCode::RateLimited | ErrorCode::Busy | ErrorCode::Internal | ErrorCode::Unknown
            ),
            Self::NotAllowed(_) | Self::Invalid(_) => false,
        }
    }
}

/// One request: a method, a path under the origin, a session if any, and a
/// JSON body if any.
#[derive(Debug)]
pub(crate) struct Request<'a> {
    pub method: Method,
    pub path: String,
    pub token: Option<&'a SessionToken>,
    pub body: Option<Vec<u8>>,
}

impl<'a> Request<'a> {
    pub fn get(path: impl Into<String>) -> Self {
        Self {
            method: Method::GET,
            path: path.into(),
            token: None,
            body: None,
        }
    }

    pub fn new(method: Method, path: impl Into<String>) -> Self {
        Self {
            method,
            ..Self::get(path)
        }
    }

    pub fn with_token(self, token: &'a SessionToken) -> Self {
        Self {
            token: Some(token),
            ..self
        }
    }

    pub fn with_json(self, body: &impl Serialize) -> Self {
        // The protocol's types always serialize.
        let body = serde_json::to_vec(body).unwrap_or_default();
        Self {
            body: Some(body),
            ..self
        }
    }
}

/// Sends `request` and parses a successful answer as `T`.
pub(crate) async fn json<T: DeserializeOwned>(
    network: &Network,
    origin: &Origin,
    request: Request<'_>,
) -> Result<T, RequestError> {
    let (status, body) = send(network, origin, request).await?;
    serde_json::from_slice(&body).map_err(|_| RequestError::Unexpected { status })
}

/// Sends `request` and returns a successful answer's status and body.
pub(crate) async fn send(
    network: &Network,
    origin: &Origin,
    request: Request<'_>,
) -> Result<(u16, Bytes), RequestError> {
    let request = build(origin, request)?;
    let io = network.open(origin).await?;
    let (status, headers, body) = tokio::time::timeout(REQUEST_TIMEOUT, exchange(io, request))
        .await
        .map_err(|_| RequestError::TimedOut)??;
    if status.is_success() {
        Ok((status.as_u16(), body))
    } else {
        Err(failure(status, &headers, &body))
    }
}

/// One request and its answer on a new connection.
async fn exchange(
    io: Box<dyn Io>,
    request: hyper::Request<Full<Bytes>>,
) -> Result<(StatusCode, HeaderMap, Bytes), RequestError> {
    let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(io))
        .await
        .map_err(RequestError::unreachable)?;
    // The connection ends once the answer is read and `sender` is dropped.
    tokio::spawn(connection);
    let response = sender
        .send_request(request)
        .await
        .map_err(RequestError::unreachable)?;
    let (parts, body) = response.into_parts();
    let body = Limited::new(body, MAX_BODY_BYTES).collect().await;
    let body = body.map_err(|_| RequestError::Unexpected {
        status: parts.status.as_u16(),
    })?;
    Ok((parts.status, parts.headers, body.to_bytes()))
}

fn build(
    origin: &Origin,
    request: Request<'_>,
) -> Result<hyper::Request<Full<Bytes>>, RequestError> {
    let mut builder = hyper::Request::builder()
        .method(request.method)
        .uri(request.path)
        .header(HOST, authority(origin))
        .header(ACCEPT, "application/json");
    if let Some(token) = request.token {
        builder = builder.header(AUTHORIZATION, format!("Bearer {}", token.expose()));
    }
    if request.body.is_some() {
        builder = builder.header(CONTENT_TYPE, "application/json");
    }
    let body = Full::new(Bytes::from(request.body.unwrap_or_default()));
    builder
        .body(body)
        .map_err(|error| RequestError::Invalid(error.to_string()))
}

/// The error an unsuccessful answer carries.
fn failure(status: StatusCode, headers: &HeaderMap, body: &[u8]) -> RequestError {
    match serde_json::from_slice::<ApiError>(body) {
        Ok(error) => RequestError::Server {
            status: status.as_u16(),
            code: error.error,
            retry_after: retry_after(headers),
        },
        Err(_) => RequestError::Unexpected {
            status: status.as_u16(),
        },
    }
}

/// `Retry-After` in whole seconds; PartyCast servers never send a date.
fn retry_after(headers: &HeaderMap) -> Option<Duration> {
    let value = headers.get(RETRY_AFTER)?.to_str().ok()?.trim();
    let digits = (1..=6).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit());
    digits
        .then(|| value.parse().ok().map(Duration::from_secs))
        .flatten()
}
