//! The headers every response under `/watch` carries, errors included.

use axum::http::header::{
    CONTENT_SECURITY_POLICY, REFERRER_POLICY, X_CONTENT_TYPE_OPTIONS, X_FRAME_OPTIONS,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue};

/// `Permissions-Policy`, which `http` does not name.
pub const PERMISSIONS_POLICY: HeaderName = HeaderName::from_static("permissions-policy");

/// The page loads only its own files, connects only to this server at
/// `origin`, which also carries its LiveKit signaling (`/rtc`), cannot be
/// framed, sends no `Referer`, and may never use the camera, the microphone,
/// screen capture or the location.
pub fn security_headers(origin: &str) -> HeaderMap {
    let policy = content_security_policy(origin);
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

/// The policy for a server at `origin`. `'self'` covers web sockets to the
/// same host in current browsers; the `ws`/`wss` spelling is there for those
/// that predate CSP level 3. A server that named another LiveKit to the page
/// (`livekitUrl` in the watch token) would have to allow it here too.
pub fn content_security_policy(origin: &str) -> String {
    let mut connect = vec!["'self'".to_owned()];
    connect.extend(socket_origin(origin));
    format!(
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; \
         img-src 'self' data:; connect-src {}; base-uri 'none'; form-action 'none'; \
         frame-ancestors 'none'",
        connect.join(" ")
    )
}

/// The WebSocket spelling of an `http` or `https` origin, without a path;
/// none for anything that could not be named in a policy as it is.
fn socket_origin(origin: &str) -> Option<String> {
    let (scheme, rest) = origin.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let valid = !authority.is_empty()
        && authority
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && byte != b';' && byte != b',');
    let socket = match scheme {
        "https" => "wss",
        "http" => "ws",
        _ => return None,
    };
    valid.then(|| format!("{socket}://{authority}"))
}
