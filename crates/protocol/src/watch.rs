//! Watch links: a member sharing a screen invites browser guests to watch
//! it, without an account (`docs/spec/voice.md` §8).

use serde::{Deserialize, Serialize};

use crate::VoiceToken;

/// `POST /api/v1/watch-links`: the member's new watch link, which ends any
/// earlier one of theirs.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct WatchLink {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// The link's secret, shown only here: 26 characters of unpadded
    /// lowercase base32. Guests open `<origin>/watch#<code>`.
    pub code: String,
    /// Unix seconds: the link ends then at the latest.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub ends_at: u64,
    /// How many guests may watch at once.
    pub max_guests: u32,
    /// What the member publishes their share into the watch room with:
    /// `screenShare`, `screenShareAudio` and, if they may speak,
    /// `microphone`. Connect as for voice.
    pub publish: VoiceToken,
}

/// Never shows the code.
impl std::fmt::Debug for WatchLink {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WatchLink")
            .field("id", &self.id)
            .field("code", &"<redacted>")
            .field("ends_at", &self.ends_at)
            .field("max_guests", &self.max_guests)
            .finish_non_exhaustive()
    }
}

/// `POST /api/v1/watch-tokens`, without a session: a guest asks to watch.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct CreateWatchToken {
    /// The code from the link's fragment.
    #[cfg_attr(feature = "openapi", schema(pattern = "^[a-z2-7]{26}$"))]
    pub code: String,
    /// The name the member sees: trimmed, 1 to 32 characters, under the
    /// nickname rules.
    pub name: String,
}

/// Never shows the code.
impl std::fmt::Debug for CreateWatchToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CreateWatchToken")
            .field("code", &"<redacted>")
            .field("name", &self.name)
            .finish()
    }
}

/// What a guest connects to the watch room with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct WatchToken {
    /// A LiveKit access token that only subscribes, in the watch room.
    pub token: String,
    /// Unix seconds. Connect before then.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub expires_at: u64,
    /// The guest's participant identity: `guest-` and random characters,
    /// new for every token.
    pub identity: String,
    /// The LiveKit URL, when the host configured one. Absent: the server's
    /// own origin, with signaling under `/rtc`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub livekit_url: Option<String>,
    /// The sharing member's nickname on this server.
    pub nickname: String,
    /// The server's name.
    pub server_name: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neither_request_nor_link_shows_its_code() {
        let request = CreateWatchToken {
            code: "abcdefghijklmnopqrstuvwxyz".into(),
            name: "Zé".into(),
        };
        assert!(!format!("{request:?}").contains("abcdef"));
        let publish = VoiceToken {
            token: "t".into(),
            expires_at: 1,
            identity: "7".into(),
            sources: Vec::new(),
        };
        let link = WatchLink {
            id: 1,
            code: request.code.clone(),
            ends_at: 2,
            max_guests: 10,
            publish,
        };
        assert!(!format!("{link:?}").contains("abcdef"));
        let json = serde_json::to_value(&link).unwrap();
        assert_eq!(json["maxGuests"], 10);
    }
}
