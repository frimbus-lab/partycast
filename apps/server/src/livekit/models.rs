//! The parts of LiveKit's protocol messages this server reads, in their JSON
//! encoding (protobuf JSON: 64-bit numbers as strings, enums by name).
//! Webhooks use camelCase names and leave default values out; API responses
//! use the protobuf field names.

use serde::{Deserialize, Deserializer};

/// A webhook: `livekit.WebhookEvent`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookEvent {
    /// Such as `participant_joined` or `track_published`.
    pub event: String,
    /// Unique per event; repeats are replays.
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub room: Option<Room>,
    #[serde(default)]
    pub participant: Option<Participant>,
    #[serde(default)]
    pub track: Option<Track>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Room {
    pub name: String,
    /// How many participants LiveKit lets in at once; 0, or left out, for
    /// no limit.
    #[serde(default, alias = "maxParticipants")]
    pub max_participants: u32,
    /// What the server set with `UpdateRoomMetadata`; empty until then.
    #[serde(default)]
    pub metadata: String,
}

/// `livekit.ParticipantInfo`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Participant {
    #[serde(default)]
    pub sid: String,
    #[serde(default)]
    pub identity: String,
    /// What the access token set; this server's tokens set the key tag.
    #[serde(default)]
    pub metadata: String,
    /// `JOINING` (left out, the default), `JOINED`, `ACTIVE` or `DISCONNECTED`.
    #[serde(default)]
    pub state: String,
    #[serde(default, alias = "joined_at_ms", deserialize_with = "number")]
    pub joined_at_ms: u64,
    #[serde(default)]
    pub tracks: Vec<Track>,
    /// What the participant may do now. Listings include it.
    #[serde(default)]
    pub permission: Option<Permission>,
}

/// `livekit.ParticipantPermission`, the part about publishing media and data,
/// subscribing, and being hidden.
#[expect(
    clippy::struct_excessive_bools,
    reason = "LiveKit's permission, as it names it"
)]
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Permission {
    /// Left out when false.
    #[serde(default, alias = "canSubscribe")]
    pub can_subscribe: bool,
    #[serde(default, alias = "canPublish")]
    pub can_publish: bool,
    /// Source names such as `SCREEN_SHARE`. Empty means every source.
    #[serde(default, alias = "canPublishSources")]
    pub can_publish_sources: Vec<String>,
    /// Left out when false.
    #[serde(default, alias = "canPublishData")]
    pub can_publish_data: bool,
    /// LiveKit tells the room's other participants nothing of it. Left out
    /// when false.
    #[serde(default)]
    pub hidden: bool,
}

impl Participant {
    /// Whether media flows: LiveKit announces a join only at this point.
    pub fn is_active(&self) -> bool {
        self.state == "ACTIVE"
    }
}

/// `livekit.TrackInfo`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Track {
    #[serde(default)]
    pub sid: String,
    /// `AUDIO` (left out, the default), `VIDEO` or `DATA`.
    #[serde(default, rename = "type")]
    pub kind: String,
    /// `CAMERA`, `MICROPHONE`, `SCREEN_SHARE`, `SCREEN_SHARE_AUDIO`, or left
    /// out when unknown.
    #[serde(default)]
    pub source: String,
}

/// `ListRoomsResponse`.
#[derive(Debug, Deserialize)]
pub struct Rooms {
    #[serde(default)]
    pub rooms: Vec<Room>,
}

/// `ListParticipantsResponse`.
#[derive(Debug, Deserialize)]
pub struct Participants {
    #[serde(default)]
    pub participants: Vec<Participant>,
}

/// A 64-bit integer, which protobuf JSON writes as a string.
fn number<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u64, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Number {
        Text(String),
        Number(u64),
    }
    match Number::deserialize(deserializer)? {
        Number::Number(number) => Ok(number),
        Number::Text(text) => text.parse().map_err(serde::de::Error::custom),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_webhook_as_livekit_writes_it() {
        // Abridged from LiveKit 1.13, spacing included.
        let body = r#"{"event":"track_published", "room":{"sid":"RM_x", "name":"r",
            "creationTime":"1795706695"}, "participant":{"sid":"PA_x", "identity":"7",
            "state":"ACTIVE", "joinedAt":"1795706695", "joinedAtMs":"1795706695554",
            "tracks":[]}, "track":{"sid":"TR_x", "type":"VIDEO", "source":"CAMERA",
            "simulcast":true}, "id":"EV_x", "createdAt":"1795706696"}"#;
        let event: WebhookEvent = serde_json::from_str(body).unwrap();
        let participant = event.participant.unwrap();
        assert_eq!(
            (participant.identity.as_str(), participant.joined_at_ms),
            ("7", 1_795_706_695_554)
        );
        assert!(participant.is_active());
        let track = event.track.unwrap();
        assert_eq!(
            (track.kind.as_str(), track.source.as_str()),
            ("VIDEO", "CAMERA")
        );
        let bad = r#"{"event":"x","participant":{"joinedAtMs":"soon"}}"#;
        assert!(serde_json::from_str::<WebhookEvent>(bad).is_err());
    }

    #[test]
    fn reads_participants_as_the_api_lists_them() {
        let body = r#"{"participants":[{"sid":"PA_x","identity":"7","state":"JOINED",
            "joined_at":"1","joined_at_ms":"1500","tracks":[{"sid":"TR_x","type":"VIDEO",
            "source":"SCREEN_SHARE"}],"permission":{"can_publish":true,
            "can_publish_sources":["MICROPHONE"],"hidden":true}}]}"#;
        let listed: Participants = serde_json::from_str(body).unwrap();
        let participant = &listed.participants[0];
        assert_eq!(participant.joined_at_ms, 1500);
        assert!(!participant.is_active());
        assert_eq!(participant.tracks[0].source, "SCREEN_SHARE");
        let permission = participant.permission.as_ref().unwrap();
        assert!(permission.can_publish && permission.hidden);
        assert_eq!(permission.can_publish_sources, ["MICROPHONE"]);
    }
}
