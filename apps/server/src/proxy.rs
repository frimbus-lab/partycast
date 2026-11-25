//! Reverse proxy for LiveKit signaling, so clients reach media through this
//! server's hostname at `/rtc` (plain HTTP and WebSocket upgrades).

use axum::body::Body;
use axum::extract::Request;
use axum::http::header::{CONNECTION, HOST, UPGRADE};
use axum::http::{HeaderMap, HeaderName, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use hyper::upgrade::OnUpgrade;
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::{TokioExecutor, TokioIo};

/// Path prefix LiveKit clients use for signaling. `livekit-client` appends
/// `/rtc/v1` and `/rtc/v1/validate` to the server URL.
pub const SIGNALING_PATH: &str = "/rtc";

/// Headers that describe one connection and must not be forwarded (RFC 9110 §7.6.1).
const HOP_BY_HOP: [&str; 7] = [
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
];

#[derive(Debug, Clone)]
pub struct SignalingProxy {
    client: Client<HttpConnector, Body>,
    upstream: String,
}

impl SignalingProxy {
    /// `upstream` is LiveKit's base URL, e.g. `http://127.0.0.1:7880`.
    pub fn new(upstream: String) -> Self {
        let client = Client::builder(TokioExecutor::new()).build_http();
        Self { client, upstream }
    }

    pub async fn forward(&self, mut request: Request) -> Response {
        let upgrade = request
            .headers()
            .contains_key(UPGRADE)
            .then(|| hyper::upgrade::on(&mut request));
        let path = request.uri().path_and_query().map_or("/", |p| p.as_str());
        let Ok(uri) = format!("{}{path}", self.upstream).parse::<Uri>() else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        *request.uri_mut() = uri;
        strip_connection_headers(request.headers_mut(), upgrade.is_some());

        let mut response = match self.client.request(request).await {
            Ok(response) => response,
            Err(error) => {
                tracing::warn!(%error, "LiveKit signaling is unreachable");
                return StatusCode::BAD_GATEWAY.into_response();
            }
        };
        if let Some(client_side) = upgrade
            && response.status() == StatusCode::SWITCHING_PROTOCOLS
        {
            tokio::spawn(splice(client_side, hyper::upgrade::on(&mut response)));
        } else {
            strip_connection_headers(response.headers_mut(), false);
        }
        response.map(Body::new)
    }
}

/// Removes hop-by-hop headers. An upgrade keeps `Connection` and `Upgrade`,
/// which it needs; `Host` is reset so the client sets it for the upstream.
fn strip_connection_headers(headers: &mut HeaderMap, upgrading: bool) {
    for name in HOP_BY_HOP {
        headers.remove(HeaderName::from_static(name));
    }
    headers.remove(HOST);
    if !upgrading {
        headers.remove(CONNECTION);
        headers.remove(UPGRADE);
    }
}

/// Copies bytes both ways between the upgraded client and upstream connections.
async fn splice(client: OnUpgrade, upstream: OnUpgrade) {
    match tokio::try_join!(client, upstream) {
        Ok((client, upstream)) => {
            let (mut client, mut upstream) = (TokioIo::new(client), TokioIo::new(upstream));
            if let Err(error) = tokio::io::copy_bidirectional(&mut client, &mut upstream).await {
                tracing::debug!(%error, "signaling connection closed");
            }
        }
        Err(error) => tracing::warn!(%error, "signaling upgrade failed"),
    }
}
