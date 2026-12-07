//! The headers every response under `/watch` carries, errors included.

use axum::http::header::{
    CONTENT_SECURITY_POLICY, REFERRER_POLICY, X_CONTENT_TYPE_OPTIONS, X_FRAME_OPTIONS,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue};

use crate::Config;
use crate::config::LiveKitConfig;

/// `Permissions-Policy`, which `http` does not name.
pub const PERMISSIONS_POLICY: HeaderName = HeaderName::from_static("permissions-policy");

/// The page loads only its own files, connects only to this server and the
/// LiveKit it names, cannot be framed, sends no `Referer`, and may never use
/// the camera, the microphone, screen capture or the location.
pub fn security_headers(config: &Config) -> HeaderMap {
    let livekit = external_livekit(config);
    let policy = content_security_policy(config.origin.as_str(), livekit.as_deref());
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

/// The external LiveKit's URL, when the host configured one. The watch-token
/// endpoint names it to the page when it is not this server's own `/rtc`.
fn external_livekit(config: &Config) -> Option<String> {
    match config.livekit() {
        Ok(Some(LiveKitConfig::External(external))) => Some(external.url),
        _ => None,
    }
}

/// The policy for a server at `origin`, with the external LiveKit at
/// `livekit` if any. `'self'` covers web sockets to the same host in current
/// browsers; the `ws`/`wss` spelling is there for those that predate CSP
/// level 3.
pub fn content_security_policy(origin: &str, livekit: Option<&str>) -> String {
    let mut connect = vec!["'self'".to_owned()];
    connect.extend(socket_origin(origin));
    if let Some(url) = livekit.and_then(origin_of) {
        connect.extend(socket_origin(&url));
        connect.push(url);
    }
    format!(
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; \
         img-src 'self' data:; connect-src {}; base-uri 'none'; form-action 'none'; \
         frame-ancestors 'none'",
        connect.join(" ")
    )
}

/// `scheme://authority` of an `http` or `https` URL, without its path.
fn origin_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let valid = matches!(scheme, "http" | "https")
        && !authority.is_empty()
        && authority
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && byte != b';' && byte != b',');
    valid.then(|| format!("{scheme}://{authority}"))
}

/// The WebSocket spelling of an `http` or `https` origin.
fn socket_origin(origin: &str) -> Option<String> {
    let (scheme, authority) = origin.split_once("://")?;
    let socket = match scheme {
        "https" => "wss",
        "http" => "ws",
        _ => return None,
    };
    Some(format!("{socket}://{authority}"))
}
