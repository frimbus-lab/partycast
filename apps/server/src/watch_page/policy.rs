//! The headers every response under `/watch` carries, errors included.

use axum::http::header::{
    CONTENT_SECURITY_POLICY, REFERRER_POLICY, X_CONTENT_TYPE_OPTIONS, X_FRAME_OPTIONS,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue};

/// `Permissions-Policy`, which `http` does not name.
pub const PERMISSIONS_POLICY: HeaderName = HeaderName::from_static("permissions-policy");

/// The page loads only its own files, connects only to this server at
/// `origin` and the LiveKit at `livekit_url`, cannot be framed, sends no
/// `Referer`, and may never use the camera, the microphone, screen capture or
/// the location.
pub fn security_headers(origin: &str, livekit_url: Option<&str>) -> HeaderMap {
    let policy = content_security_policy(origin, livekit_url);
    let policy = HeaderValue::try_from(policy).expect("origins are ASCII without controls");
    let fixed = HeaderValue::from_static;
    HeaderMap::from_iter([
        (CONTENT_SECURITY_POLICY, policy),
        (X_CONTENT_TYPE_OPTIONS, fixed("nosniff")),
        (REFERRER_POLICY, fixed("no-referrer")),
        (X_FRAME_OPTIONS, fixed("DENY")),
        (
            PERMISSIONS_POLICY,
            fixed("camera=(), microphone=(), display-capture=(), geolocation=()"),
        ),
    ])
}

/// The policy for a server at `origin`, with the LiveKit at `livekit` if
/// the discovery document names one (`media.livekitUrl`), the URL the
/// watch-token endpoint names to the page. `'self'` covers web sockets to the same host in current
/// browsers; the `ws`/`wss` spelling is there for those that predate CSP
/// level 3.
pub fn content_security_policy(origin: &str, livekit: Option<&str>) -> String {
    let mut connect = vec!["'self'".to_owned()];
    connect.extend(socket_origin(origin));
    if let Some((socket, web)) = livekit.and_then(origins_of) {
        connect.extend([socket, web]);
    }
    format!(
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; \
         img-src 'self' data:; connect-src {}; base-uri 'none'; form-action 'none'; \
         frame-ancestors 'none'",
        connect.join(" ")
    )
}

/// The `ws(s)` and `http(s)` origins of an `http`, `https`, `ws` or `wss`
/// URL, without its path: livekit-client opens the socket and also fetches
/// from the same host.
fn origins_of(url: &str) -> Option<(String, String)> {
    let (scheme, rest) = url.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let valid = !authority.is_empty()
        && authority
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && byte != b';' && byte != b',');
    let (socket, web) = match scheme {
        "https" | "wss" => ("wss", "https"),
        "http" | "ws" => ("ws", "http"),
        _ => return None,
    };
    valid.then(|| {
        (
            format!("{socket}://{authority}"),
            format!("{web}://{authority}"),
        )
    })
}

/// The WebSocket spelling of an `http` or `https` origin.
fn socket_origin(origin: &str) -> Option<String> {
    origins_of(origin).map(|(socket, _)| socket)
}
