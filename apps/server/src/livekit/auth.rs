//! LiveKit's tokens: access tokens for members, tokens for this server's own
//! API calls, and the signature on webhooks (`docs/spec/voice.md` §2, §4).

use data_encoding::BASE64;
use partycast_protocol::MediaSource;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::Credentials;
use super::jwt;

/// How long a member's access token can be used to connect. LiveKit renews
/// the token of a connected participant itself.
pub const ACCESS_TOKEN_TTL: u64 = 600;
/// How long a token for one API call lives.
const API_TOKEN_TTL: u64 = 60;
/// Clock difference tolerated between LiveKit and this server.
const LEEWAY: u64 = 60;

#[derive(Debug, Serialize)]
struct Claims<'a> {
    iss: &'a str,
    #[serde(skip_serializing_if = "str::is_empty")]
    sub: &'a str,
    exp: u64,
    #[serde(skip_serializing_if = "str::is_empty")]
    name: &'a str,
    /// The participant's metadata, which it cannot change.
    #[serde(skip_serializing_if = "str::is_empty")]
    metadata: &'a str,
    video: Grant<'a>,
    /// How LiveKit creates the room if this participant's join creates it.
    #[serde(rename = "roomConfig", skip_serializing_if = "Option::is_none")]
    room_config: Option<RoomConfig>,
}

/// LiveKit's `RoomConfiguration`, the part this server sets.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RoomConfig {
    max_participants: u32,
}

/// LiveKit's `VideoGrant`. Absent fields grant nothing.
#[expect(
    clippy::struct_excessive_bools,
    reason = "LiveKit's claims, as it names them"
)]
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Grant<'a> {
    #[serde(skip_serializing_if = "str::is_empty")]
    room: &'a str,
    #[serde(skip_serializing_if = "is_false")]
    room_join: bool,
    #[serde(skip_serializing_if = "is_false")]
    room_create: bool,
    #[serde(skip_serializing_if = "is_false")]
    room_list: bool,
    #[serde(skip_serializing_if = "is_false")]
    room_admin: bool,
    /// LiveKit tells no other participant of the room about this one.
    #[serde(skip_serializing_if = "is_false")]
    hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_publish: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_subscribe: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_publish_data: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_update_own_metadata: Option<bool>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    can_publish_sources: Vec<&'static str>,
}

#[expect(
    clippy::trivially_copy_pass_by_ref,
    reason = "serde passes fields by reference"
)]
const fn is_false(value: &bool) -> bool {
    !*value
}

/// A participant in a room.
#[derive(Debug, Clone, Copy)]
pub struct Participant<'a> {
    pub room: &'a str,
    pub identity: &'a str,
    pub name: &'a str,
    /// Metadata the participant carries and cannot change.
    pub metadata: &'a str,
    /// What the participant may publish; nothing when empty.
    pub sources: &'a [MediaSource],
    /// Whether it may send data messages: telling sharers it watches them.
    pub data: bool,
    /// Whether it may receive others' tracks. A member publishing into a
    /// watch room may not (voice.md §8).
    pub subscribe: bool,
    /// Whether LiveKit hides it from the room's other participants: they are
    /// told nothing of it, not even that it is there. A guest in a watch room
    /// is (voice.md §8).
    pub hidden: bool,
    /// How many participants the room holds when this participant's join
    /// creates it, as LiveKit does for a room that does not exist; `None`
    /// sets no limit. A room that exists keeps the limit it has.
    pub room_limit: Option<u32>,
}

/// An access token that joins `participant` to its room until `expires_at`.
pub fn access_token(api: &Credentials, participant: Participant<'_>, expires_at: u64) -> String {
    let claims = Claims {
        iss: &api.key,
        sub: participant.identity,
        exp: expires_at,
        name: participant.name,
        metadata: participant.metadata,
        video: Grant {
            room: participant.room,
            room_join: true,
            can_subscribe: Some(participant.subscribe),
            // LiveKit reads an empty source list as "any source".
            can_publish: Some(!participant.sources.is_empty()),
            // Viewers tell a sharer they watch through data messages (ADR 0020).
            can_publish_data: Some(participant.data),
            can_update_own_metadata: Some(false),
            can_publish_sources: token_sources(participant.sources),
            hidden: participant.hidden,
            ..Grant::default()
        },
        room_config: (participant.room_limit)
            .map(|max_participants| RoomConfig { max_participants }),
    };
    jwt::sign(&claims, api.secret.expose())
}

/// A token for this server's own API calls: listing rooms and, when `room`
/// is given, administering and deleting it (LiveKit asks for `roomCreate`
/// to delete a room).
pub fn api_token(api: &Credentials, room: &str, now: u64) -> String {
    let claims = Claims {
        iss: &api.key,
        sub: "",
        exp: now + API_TOKEN_TTL,
        name: "",
        metadata: "",
        video: Grant {
            room,
            room_create: !room.is_empty(),
            room_list: true,
            room_admin: !room.is_empty(),
            ..Grant::default()
        },
        room_config: None,
    };
    jwt::sign(&claims, api.secret.expose())
}

/// The names LiveKit's access tokens use for `sources`, in order.
fn token_sources(sources: &[MediaSource]) -> Vec<&'static str> {
    sources
        .iter()
        .filter_map(|&source| source_name(source))
        .collect()
}

/// LiveKit's name for a source in access tokens; its API uses the same name
/// in upper case.
pub const fn source_name(source: MediaSource) -> Option<&'static str> {
    match source {
        MediaSource::Microphone => Some("microphone"),
        MediaSource::Camera => Some("camera"),
        MediaSource::ScreenShare => Some("screen_share"),
        MediaSource::ScreenShareAudio => Some("screen_share_audio"),
        MediaSource::Unknown => None,
    }
}

#[derive(Debug, Deserialize)]
struct WebhookClaims {
    iss: String,
    exp: u64,
    #[serde(default)]
    nbf: u64,
    sha256: String,
}

/// Why a webhook was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    /// No `Authorization` header, or not an HS256 token.
    Malformed,
    /// Signed with another secret, or by another key.
    Signature,
    /// Outside the token's validity.
    Expired,
    /// The token was not issued for this body.
    Body,
}

/// Checks that `authorization`, LiveKit's `Authorization` header, signs
/// `body` with the webhook key and is valid at `now`.
///
/// # Errors
/// Says why the webhook is refused.
pub fn verify_webhook(
    authorization: Option<&str>,
    body: &[u8],
    webhook: &Credentials,
    now: u64,
) -> Result<(), Refused> {
    let header = authorization.ok_or(Refused::Malformed)?;
    let token = header.strip_prefix("Bearer ").unwrap_or(header);
    let claims: WebhookClaims =
        jwt::verify(token, webhook.secret.expose()).map_err(|error| match error {
            jwt::Invalid::Malformed => Refused::Malformed,
            jwt::Invalid::Signature => Refused::Signature,
        })?;
    if claims.iss != webhook.key {
        return Err(Refused::Signature);
    }
    if claims.exp + LEEWAY < now || claims.nbf > now + LEEWAY {
        return Err(Refused::Expired);
    }
    let digest: [u8; 32] = Sha256::digest(body).into();
    if BASE64.decode(claims.sha256.as_bytes()).ok().as_deref() != Some(&digest[..]) {
        return Err(Refused::Body);
    }
    Ok(())
}

#[cfg(test)]
mod tests;
