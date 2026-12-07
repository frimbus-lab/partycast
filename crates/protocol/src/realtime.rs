//! Frames of the realtime WebSocket at `/api/v1/realtime`.

use serde::{Deserialize, Serialize};

use crate::{
    Channel, Device, InboxMessage, Member, Message, ReadState, Recovery, ServerProfile, VoiceState,
};

/// A frame the client sends.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", ts(export))]
pub enum ClientFrame {
    /// Must be the first frame. `resume` continues from the last event the
    /// client processed on a previous connection.
    Hello {
        token: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        resume: Option<Cursor>,
    },
    /// The member is typing in a channel. Send at most every few seconds.
    Typing {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        channel_id: u64,
    },
    /// This connection's status: `online`, or `idle` when the member is away.
    /// A connection starts `online`.
    Status { status: ClientStatus },
    /// Asks for a `pong` with the same `nonce`, to measure the round trip and
    /// to check that the connection is alive. Send at most one per second.
    Ping { nonce: u32 },
    /// The member's own microphone and speaker switches, sent on joining a
    /// voice channel, on every change, and after a `ready` that did not
    /// resume.
    Voice { self_mute: bool, self_deaf: bool },
    /// A frame type added by a newer client. Servers ignore it.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

/// A position in a server's event stream.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Cursor {
    /// Identifies one run of the server; `seq` restarts when it changes.
    pub epoch: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub seq: u64,
}

/// Whether a member is around. A member's status is the most active of
/// their connections' statuses: `online` beats `idle`, and a member with no
/// connection is `offline`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum PresenceStatus {
    Online,
    /// Connected, but away from the keyboard.
    Idle,
    Offline,
    /// A status added by a newer server. Clients show it as `online`.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

/// The status a client reports for one connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum ClientStatus {
    Online,
    /// The person is away from the keyboard.
    Idle,
    /// A status added by a newer client. Servers ignore it.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

/// One member's status, as listed in `ready`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct MemberPresence {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub member_id: u64,
    pub status: PresenceStatus,
}

/// A frame the server sends. Every event (each frame except `ready` and
/// `pong`) carries `seq`, which increases across the server; gaps are normal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", ts(export))]
pub enum ServerFrame {
    /// The first frame after `hello`. When `resumed` is false, the client
    /// missed events and refetches what it shows over HTTP.
    Ready {
        member: Member,
        /// Members whose status is not `offline`.
        #[cfg_attr(feature = "ts", ts(type = "number[]"))]
        online: Vec<u64>,
        /// The status of every member in `online`. Absent from servers that
        /// predate idle presence.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        presences: Option<Vec<MemberPresence>>,
        /// The newest event before this connection. Events that follow
        /// continue its `seq`.
        cursor: Cursor,
        resumed: bool,
        /// Everyone in a voice channel. Absent from servers without media or
        /// that predate voice.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        voice: Option<Vec<VoiceState>>,
    },
    MessageCreated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        message: Message,
    },
    /// Sent for edits and reaction changes, with the whole message.
    MessageUpdated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        message: Message,
    },
    MessageDeleted {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        channel_id: u64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        message_id: u64,
    },
    ChannelCreated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        channel: Channel,
    },
    ChannelUpdated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        channel: Channel,
    },
    ChannelDeleted {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        channel_id: u64,
    },
    MemberJoined {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        member: Member,
    },
    MemberUpdated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        member: Member,
    },
    /// A member left, or was kicked or banned. Their connections close right
    /// after this event, with `LEFT`, `KICKED` or `BANNED`.
    MemberRemoved {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        member_id: u64,
    },
    /// The server's profile changed, such as its icon.
    ServerUpdated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        server: ServerProfile,
    },
    /// A member's status changed. `online` is false only for `offline`.
    Presence {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        member_id: u64,
        online: bool,
        /// Absent from servers that predate idle presence.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        status: Option<PresenceStatus>,
    },
    /// Shown for a few seconds unless repeated. Not replayed on resume.
    Typing {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        channel_id: u64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        member_id: u64,
    },
    /// The member's own read state changed, possibly on another device.
    ReadStateUpdated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        read_state: ReadState,
    },
    /// The answer to `ping`, sent after every frame queued before it. Not an
    /// event: it carries no `seq` and is never replayed.
    Pong { nonce: u32 },
    /// A member entered a voice channel, leaving any other one.
    VoiceJoined {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        voice_state: VoiceState,
    },
    /// A member's voice state changed within the same channel.
    VoiceUpdated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        voice_state: VoiceState,
    },
    /// A member left a voice channel.
    VoiceLeft {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        member_id: u64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        channel_id: u64,
    },
    /// The member's devices changed: one was renamed or revoked. Only to
    /// the member's own connections, each with its own key as `current`. The
    /// connections of a revoked key close right after it, with
    /// `DEVICE_REVOKED`.
    DevicesUpdated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        devices: Vec<Device>,
    },
    /// The member's recovery phrase changed: a change was asked for,
    /// approved, cancelled or applied, or the member recovered. Only to the
    /// member's own connections, each with `pending.approvable` for its own
    /// key.
    RecoveryUpdated {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        recovery: Recovery,
    },
    /// A sibling message arrived for this connection's key. Only to the
    /// connections of the recipient key, and never replayed on resume: a
    /// client lists its inbox after every `ready`.
    Inbox {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        seq: u64,
        message: InboxMessage,
    },
    /// A frame type added by a newer server. Clients ignore it.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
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
    /// A moderator removed the member. Joining again needs a new invitation.
    pub const KICKED: u16 = 4005;
    /// A moderator removed the member and banned their keys.
    pub const BANNED: u16 = 4006;
    /// The member left the server, possibly from another device.
    pub const LEFT: u16 = 4007;
    /// What the member may see changed: they were approved, made a new member,
    /// or the welcome channel changed. Reconnect; the stream does not resume.
    pub const ACCESS_CHANGED: u16 = 4008;
    /// This device's key was revoked from its member, by another of their
    /// devices or by a moderator. Do not reconnect.
    pub const DEVICE_REVOKED: u16 = 4009;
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
    fn presence_statuses_are_an_open_enum() {
        let frame: ClientFrame =
            serde_json::from_str(r#"{ "type": "status", "status": "busy" }"#).unwrap();
        assert_eq!(
            frame,
            ClientFrame::Status {
                status: ClientStatus::Unknown
            }
        );
        let idle = serde_json::to_value(PresenceStatus::Idle).unwrap();
        assert_eq!(idle, serde_json::json!("idle"));
        let old: ServerFrame = serde_json::from_str(
            r#"{ "type": "presence", "seq": 1, "memberId": 2, "online": true }"#,
        )
        .unwrap();
        assert!(matches!(old, ServerFrame::Presence { status: None, .. }));
    }

    #[test]
    fn ping_and_pong_carry_a_nonce_and_no_seq() {
        let asked: ClientFrame = serde_json::from_str(r#"{ "type": "ping", "nonce": 7 }"#).unwrap();
        assert_eq!(asked, ClientFrame::Ping { nonce: 7 });
        let answer = serde_json::to_value(ServerFrame::Pong { nonce: 7 }).unwrap();
        assert_eq!(answer, serde_json::json!({ "type": "pong", "nonce": 7 }));
    }

    #[test]
    fn unknown_frames_from_newer_servers_parse() {
        let frame: ServerFrame =
            serde_json::from_str(r#"{ "type": "stageOpened", "seq": 1 }"#).unwrap();
        assert_eq!(frame, ServerFrame::Unknown);
    }
}
