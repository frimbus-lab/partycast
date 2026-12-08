//! The pairing relay (ADR 0030, `docs/spec/joining.md` §6): slots a member
//! opens, and the frames two devices exchange through one, which the relay
//! forwards without reading them.

use serde::{Deserialize, Serialize};

/// `POST /api/v1/pairing`: a slot the member opened.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct PairingSlotInfo {
    /// Crockford base32 of 5 random bytes: 8 uppercase characters.
    #[cfg_attr(feature = "openapi", schema(pattern = "^[0-9A-HJKMNP-TV-Z]{8}$"))]
    pub slot: String,
    /// Unix seconds: 10 minutes after it was opened.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub expires_at: u64,
}

/// A frame on `/api/v1/pairing/{slot}`: JSON text tagged by `type`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(tag = "type", rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum PairingFrame {
    /// The host's first frame: the session token of the member who opened
    /// the slot.
    Host { token: String },
    /// The guest's first frame.
    Guest,
    /// From the relay to the host: a guest arrived.
    Peer,
    /// Bytes for the other side, as base64url without padding, forwarded
    /// unchanged.
    Data { data: String },
    /// From the relay: the pairing is over, and the relay closes the
    /// connection.
    End { reason: PairingEnd },
    /// A frame type added by a newer server or client. Ignored.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

/// Never shows the host's token.
impl std::fmt::Debug for PairingFrame {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Host { .. } => f.write_str("Host { token: <redacted> }"),
            Self::Guest => f.write_str("Guest"),
            Self::Peer => f.write_str("Peer"),
            Self::Data { data } => write!(f, "Data {{ {} characters }}", data.len()),
            Self::End { reason } => write!(f, "End {{ reason: {reason:?} }}"),
            Self::Unknown => f.write_str("Unknown"),
        }
    }
}

/// Why the relay ended a pairing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum PairingEnd {
    /// The slot's 10 minutes are over, or its member opened another slot.
    Expired,
    /// The other device disconnected.
    PeerLeft,
    /// A frame, or the pairing, went over the relay's limits.
    TooLarge,
    /// A reason added by a newer server.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

/// WebSocket close codes of `/api/v1/pairing/{slot}`, besides the normal
/// closure (1000) that follows an `end` frame.
pub mod pairing_close {
    /// The host's token is invalid, expired, or not the session of the
    /// member who opened the slot.
    pub const UNAUTHORIZED: u16 = 4001;
    /// The first frame was not `host` or `guest` within 10 seconds, or a
    /// later frame was malformed.
    pub const PROTOCOL: u16 = 4003;
    /// The slot already has a host, or a guest, as this one claims to be.
    pub const TAKEN: u16 = 4004;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_are_tagged_by_type_and_unknown_ones_parse() {
        let end = PairingFrame::End {
            reason: PairingEnd::PeerLeft,
        };
        assert_eq!(
            serde_json::to_value(&end).unwrap(),
            serde_json::json!({ "type": "end", "reason": "peerLeft" })
        );
        let guest: PairingFrame = serde_json::from_str(r#"{ "type": "guest" }"#).unwrap();
        let newer: PairingFrame = serde_json::from_str(r#"{ "type": "wave" }"#).unwrap();
        assert_eq!((guest, newer), (PairingFrame::Guest, PairingFrame::Unknown));
    }

    #[test]
    fn the_host_token_never_shows_in_debug_output() {
        let host = PairingFrame::Host {
            token: "secret-token".into(),
        };
        assert!(!format!("{host:?}").contains("secret"));
    }
}
