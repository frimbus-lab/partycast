//! LiveKit access tokens: JSON Web Tokens signed with HS256 (RFC 7519 with RFC
//! 7518 §3.2), in the claim shape `apps/server/src/livekit/auth.rs` writes.
//!
//! A token joins a room as whoever holds it, so it is never printed: its `Debug`
//! output is redacted, and it is read from a file, never from a command line.

use std::fmt;

use data_encoding::BASE64URL_NOPAD;
use hmac::{Hmac, KeyInit, Mac};
use serde::Serialize;
use sha2::Sha256;

/// The API key `livekit-server --dev` accepts. LiveKit publishes it with the
/// secret below for development; neither protects anything real.
pub const DEV_API_KEY: &str = "devkey";
/// The API secret `livekit-server --dev` accepts.
pub const DEV_API_SECRET: &str = "secret";

/// `{"alg":"HS256","typ":"JWT"}`, the header of every token signed here.
const HEADER: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";

/// A LiveKit access token.
#[derive(Clone, PartialEq, Eq)]
pub struct AccessToken(String);

/// Who a token admits, and to which room.
#[derive(Debug, Clone, Copy)]
pub struct Grant<'a> {
    pub room: &'a str,
    pub identity: &'a str,
    /// Unix time in seconds after which LiveKit refuses the token.
    pub expires_at: u64,
}

/// Why a token file was refused. It never quotes the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum TokenError {
    #[error("the token file does not hold a JSON Web Token (three base64url parts)")]
    Malformed,
}

#[derive(Serialize)]
struct Claims<'a> {
    iss: &'a str,
    sub: &'a str,
    name: &'a str,
    exp: u64,
    video: VideoGrant<'a>,
}

/// LiveKit's `VideoGrant`: join one room, publish, subscribe.
#[expect(
    clippy::struct_excessive_bools,
    reason = "LiveKit's claims, as it names them"
)]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoGrant<'a> {
    room: &'a str,
    room_join: bool,
    can_publish: bool,
    can_subscribe: bool,
    can_publish_data: bool,
}

impl AccessToken {
    /// Signs a token for `grant` with an API key and secret.
    ///
    /// # Panics
    /// Never: the claims always serialize, and HMAC takes keys of any length.
    pub fn sign(grant: Grant<'_>, api_key: &str, api_secret: &str) -> Self {
        let claims = Claims {
            iss: api_key,
            sub: grant.identity,
            name: grant.identity,
            exp: grant.expires_at,
            video: VideoGrant {
                room: grant.room,
                room_join: true,
                can_publish: true,
                can_subscribe: true,
                can_publish_data: false,
            },
        };
        let payload = serde_json::to_vec(&claims).expect("claims serialize to JSON");
        let signed = format!("{HEADER}.{}", BASE64URL_NOPAD.encode(&payload));
        let mut mac = Hmac::<Sha256>::new_from_slice(api_secret.as_bytes())
            .expect("HMAC takes keys of any length");
        mac.update(signed.as_bytes());
        let signature = mac.finalize().into_bytes();
        Self(format!("{signed}.{}", BASE64URL_NOPAD.encode(&signature)))
    }

    /// A token as a token file holds it: three base64url parts, with any
    /// whitespace around them, such as a final newline.
    ///
    /// # Errors
    /// [`TokenError::Malformed`] for anything else.
    pub fn from_file_contents(contents: &str) -> Result<Self, TokenError> {
        let token = contents.trim();
        let parts: Vec<&str> = token.split('.').collect();
        let well_formed = parts.len() == 3
            && parts
                .iter()
                .all(|part| !part.is_empty() && BASE64URL_NOPAD.decode(part.as_bytes()).is_ok());
        well_formed
            .then(|| Self(token.to_owned()))
            .ok_or(TokenError::Malformed)
    }

    /// The token itself, to hand to LiveKit. Never print it.
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for AccessToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("AccessToken(redacted)")
    }
}

#[cfg(test)]
mod tests;
