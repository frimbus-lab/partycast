use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Channel {
    #[ts(type = "number")]
    pub id: u64,
    pub name: String,
    pub kind: ChannelKind,
    /// Sort order, ascending.
    pub position: u32,
    /// Newest message, for unread indicators. Absent in an empty channel.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub last_message_id: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ChannelKind {
    Text,
    /// A kind added by a newer server. Clients hide such channels.
    #[serde(other)]
    #[ts(skip)]
    Unknown,
}

/// `POST /api/v1/channels`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreateChannel {
    pub name: String,
    pub kind: ChannelKind,
}

/// `PATCH /api/v1/channels/{id}`: absent fields are unchanged.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateChannel {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    #[cfg_attr(feature = "openapi", schema(maximum = 65535))]
    pub position: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Message {
    /// Increases with every message on the server; never reused.
    #[ts(type = "number")]
    pub id: u64,
    #[ts(type = "number")]
    pub channel_id: u64,
    /// Absent when the author is no longer a member.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub author_id: Option<u64>,
    /// Plain text. `<@id>` mentions a member.
    pub content: String,
    /// The message this one replies to. It may since have been deleted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub reply_to: Option<u64>,
    /// Members mentioned in `content`.
    #[ts(type = "number[]")]
    pub mentions: Vec<u64>,
    pub reactions: Vec<Reaction>,
    /// Unix seconds.
    #[ts(type = "number")]
    pub created_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub edited_at: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Reaction {
    pub emoji: String,
    /// Who reacted, in the order they did.
    #[ts(type = "number[]")]
    pub member_ids: Vec<u64>,
}

/// `POST /api/v1/channels/{id}/messages`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SendMessage {
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub reply_to: Option<u64>,
}

/// `PATCH /api/v1/messages/{id}`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct EditMessage {
    pub content: String,
}

/// The signed-in member's progress through one channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReadState {
    #[ts(type = "number")]
    pub channel_id: u64,
    /// The newest message read. Absent when nothing has been read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub last_read_id: Option<u64>,
    /// Unread messages that mention the member.
    pub mentions: u32,
}

/// `PUT /api/v1/channels/{id}/read`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MarkRead {
    #[ts(type = "number")]
    pub message_id: u64,
}
