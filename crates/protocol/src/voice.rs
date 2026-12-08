//! Voice channels: access tokens for the media server and who is in which
//! channel (`docs/spec/voice.md`).

use serde::{Deserialize, Serialize};

/// `POST /api/v1/channels/{id}/voice-token`: what a client connects to the
/// channel's LiveKit room with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct VoiceToken {
    /// A LiveKit access token for the channel's room. Opaque to clients.
    pub token: String,
    /// Unix seconds. Connect before then; a connected client keeps its
    /// session after it.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub expires_at: u64,
    /// The member's LiveKit participant identity: their id in decimal.
    pub identity: String,
    /// What the member may publish in the room.
    pub sources: Vec<MediaSource>,
}

/// A kind of track a member publishes in a voice channel.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum MediaSource {
    Microphone,
    Camera,
    ScreenShare,
    /// The audio that accompanies a screen share.
    ScreenShareAudio,
    /// A source added by a newer server. Clients ignore it.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

/// One member in a voice channel. A member is in at most one.
#[expect(
    clippy::struct_excessive_bools,
    reason = "independent switches and flags, as on the wire"
)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct VoiceState {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub member_id: u64,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub channel_id: u64,
    /// The member muted their microphone, as their client reports.
    pub self_mute: bool,
    /// The member hears nobody, as their client reports.
    pub self_deaf: bool,
    /// The member publishes a camera, as the media server reports.
    pub video: bool,
    /// The member shares their screen, as the media server reports.
    pub screen: bool,
    /// Present while the member's watch link is live (voice.md §8): how
    /// many browser guests watch their share, 0 when nobody does. Changes at
    /// most once a second.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub web_guests: Option<u32>,
}
