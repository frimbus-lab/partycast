//! The two access tokens of a watch room (voice.md §8): the member's, which
//! only publishes their share, its sound and their microphone; and a
//! guest's, which only subscribes.

use partycast_protocol::{MediaSource, Member, VoiceToken};

use crate::livekit::auth::{self, ACCESS_TOKEN_TTL, Participant};
use crate::voice::{Voice, sources};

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
    room: &str,
    now: u64,
) -> anyhow::Result<VoiceToken> {
    let sources = publish_sources(member, voice);
    let identity = member.id.to_string();
    let tag = voice.key_tag(key_id)?;
    let expires_at = now + ACCESS_TOKEN_TTL;
    let participant = Participant {
        room,
        identity: &identity,
        name: &member.nickname,
        metadata: &tag,
        sources: &sources,
        data: false,
        subscribe: false,
    };
    Ok(VoiceToken {
        token: auth::access_token(voice.credentials(), participant, expires_at),
        expires_at,
        identity,
        sources,
    })
}

/// A guest's token for `room` as `identity`, named `name`: it subscribes,
/// and publishes nothing, no data and no metadata of its own.
pub fn guest(voice: &Voice, (identity, name): (&str, &str), room: &str, now: u64) -> (String, u64) {
    let expires_at = now + ACCESS_TOKEN_TTL;
    let participant = Participant {
        room,
        identity,
        name,
        metadata: "",
        sources: &[],
        data: false,
        subscribe: true,
    };
    let token = auth::access_token(voice.credentials(), participant, expires_at);
    (token, expires_at)
}
