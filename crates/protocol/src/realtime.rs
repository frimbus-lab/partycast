//! Frames of the realtime WebSocket at `/api/v1/realtime`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Channel, Member, Message, ReadState};

/// A frame the client sends.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export)]
pub enum ClientFrame {
    /// Must be the first frame. `resume` continues from the last event the
    /// client processed on a previous connection.
    Hello {
        token: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        resume: Option<Cursor>,
    },
    /// The member is typing in a channel. Send at most every few seconds.
    Typing {
        #[ts(type = "number")]
        channel_id: u64,
    },
    /// A frame type added by a newer client. Servers ignore it.
    #[serde(other)]
    #[ts(skip)]
    Unknown,
}

/// A position in a server's event stream.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Cursor {
    /// Identifies one run of the server; `seq` restarts when it changes.
    pub epoch: String,
    #[ts(type = "number")]
    pub seq: u64,
}

/// A frame the server sends. Every frame except `ready` carries `seq`, which
/// increases across the server; gaps are normal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export)]
pub enum ServerFrame {
    /// The first frame after `hello`. When `resumed` is false, the client
    /// missed events and refetches what it shows over HTTP.
    Ready {
        member: Member,
        #[ts(type = "number[]")]
        online: Vec<u64>,
        /// The newest event before this connection. Events that follow
        /// continue its `seq`.
        cursor: Cursor,
        resumed: bool,
    },
    MessageCreated {
        #[ts(type = "number")]
        seq: u64,
        message: Message,
    },
    /// Sent for edits and reaction changes, with the whole message.
    MessageUpdated {
        #[ts(type = "number")]
        seq: u64,
        message: Message,
    },
    MessageDeleted {
        #[ts(type = "number")]
        seq: u64,
        #[ts(type = "number")]
        channel_id: u64,
        #[ts(type = "number")]
        message_id: u64,
    },
    ChannelCreated {
        #[ts(type = "number")]
        seq: u64,
        channel: Channel,
    },
    ChannelUpdated {
        #[ts(type = "number")]
        seq: u64,
        channel: Channel,
    },
    ChannelDeleted {
        #[ts(type = "number")]
        seq: u64,
        #[ts(type = "number")]
        channel_id: u64,
    },
    MemberJoined {
        #[ts(type = "number")]
        seq: u64,
        member: Member,
    },
    MemberUpdated {
        #[ts(type = "number")]
        seq: u64,
        member: Member,
    },
    Presence {
        #[ts(type = "number")]
        seq: u64,
        #[ts(type = "number")]
        member_id: u64,
        online: bool,
    },
    /// Shown for a few seconds unless repeated. Not replayed on resume.
    Typing {
        #[ts(type = "number")]
        seq: u64,
        #[ts(type = "number")]
        channel_id: u64,
        #[ts(type = "number")]
        member_id: u64,
    },
    /// The member's own read state changed, possibly on another device.
    ReadStateUpdated {
        #[ts(type = "number")]
        seq: u64,
        read_state: ReadState,
    },
    /// A frame type added by a newer server. Clients ignore it.
    #[serde(other)]
    #[ts(skip)]
    Unknown,
}

/// WebSocket close codes the server uses.
pub mod close {
    /// The `hello` token is missing, invalid or expired, or the session ended.
    pub const UNAUTHORIZED: u16 = 4001;
    /// The client fell too far behind. Reconnect with its cursor to resume.
    pub const LAGGING: u16 = 4002;
    /// The first frame was not a valid `hello` in time, or a later frame was
    /// malformed.
    pub const PROTOCOL: u16 = 4003;
    /// The member has too many connections open. Close one and retry.
    pub const TOO_MANY_CONNECTIONS: u16 = 4004;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_are_flat_objects_tagged_by_type() {
        let frame = ServerFrame::ChannelDeleted {
            seq: 7,
            channel_id: 2,
        };
        let json = serde_json::to_value(&frame).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "type": "channelDeleted", "seq": 7, "channelId": 2 })
        );
        let hello: ClientFrame =
            serde_json::from_str(r#"{ "type": "hello", "token": "t" }"#).unwrap();
        assert_eq!(
            hello,
            ClientFrame::Hello {
                token: "t".into(),
                resume: None
            }
        );
    }

    #[test]
    fn unknown_frames_from_newer_servers_parse() {
        let frame: ServerFrame =
            serde_json::from_str(r#"{ "type": "voiceJoined", "seq": 1 }"#).unwrap();
        assert_eq!(frame, ServerFrame::Unknown);
    }
}
