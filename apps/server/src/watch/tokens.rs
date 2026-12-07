//! The two access tokens of a watch room (voice.md §8): the member's, which
//! only publishes their share, its sound and their microphone; and a
//! guest's, which only subscribes, has no name and is hidden from everyone
//! else in the room. Both carry the room's participant limit,
//! so a room LiveKit creates when one of them joins has it too.

use partycast_protocol::{MediaSource, Member, VoiceToken};

use crate::livekit::auth::{self, ACCESS_TOKEN_TTL, Participant};
use crate::voice::{Voice, sources};

/// How long a guest's token can be used to connect: long enough for the
/// page to connect with it. LiveKit renews the token of a connected
/// participant itself, and the page asks for a new one to start over.
pub const GUEST_TOKEN_TTL: u64 = 60;

/// A watch room and how many participants LiveKit lets into it.
#[derive(Debug, Clone, Copy)]
pub struct Room<'a> {
    pub name: &'a str,
    pub limit: u32,
}

/// What a member publishes into their watch room: of the sources they may
/// publish in voice, their screen share, its sound and their microphone.
pub fn publish_sources(member: &Member, voice: &Voice) -> Vec<MediaSource> {
    (sources(member.role, voice.features()).into_iter())
        .filter(|source| {
            matches!(
                source,
                MediaSource::ScreenShare | MediaSource::ScreenShareAudio | MediaSource::Microphone
            )
        })
        .collect()
}

/// The member's token for `room`, carrying the tag of key `key_id` as voice
/// tokens do: it publishes, subscribes to nothing and sends no data.
///
/// # Errors
/// Fails when no randomness is available.
pub fn publish(
    voice: &Voice,
    (member, key_id): (&Member, u64),
    room: Room<'_>,
    now: u64,
) -> anyhow::Result<VoiceToken> {
    let sources = publish_sources(member, voice);
    let identity = member.id.to_string();
    let tag = voice.key_tag(key_id)?;
    let expires_at = now + ACCESS_TOKEN_TTL;
    let participant = Participant {
        room: room.name,
        identity: &identity,
        name: &member.nickname,
        metadata: &tag,
        sources: &sources,
        data: false,
        subscribe: false,
        hidden: false,
        room_limit: Some(room.limit),
    };
    Ok(VoiceToken {
        token: auth::access_token(voice.credentials(), participant, expires_at),
        expires_at,
        identity,
        sources,
    })
}

/// A guest's token for `room` as `identity`: it subscribes, and publishes
/// nothing, no data and no metadata of its own. It has no name, and LiveKit
/// tells no other participant of the room about it, so guests learn nothing
/// of each other and the member nothing of them; the server tells everyone
/// how many watch (voice.md §8).
pub fn guest(voice: &Voice, identity: &str, room: Room<'_>, now: u64) -> (String, u64) {
    let expires_at = now + GUEST_TOKEN_TTL;
    let participant = Participant {
        room: room.name,
        identity,
        name: "",
        metadata: "",
        sources: &[],
        data: false,
        subscribe: true,
        hidden: true,
        room_limit: Some(room.limit),
    };
    let token = auth::access_token(voice.credentials(), participant, expires_at);
    (token, expires_at)
}
