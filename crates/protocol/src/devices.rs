//! A member's devices: the keys they sign in with on this server, which they
//! and moderators can list and revoke (ADR 0029, 0031, `docs/spec/chat.md` §11).

use serde::{Deserialize, Serialize};

/// One of a member's keys on this server, as `GET /api/v1/me/devices` lists
/// it. The public key itself is never listed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Device {
    /// The key's stable id on this server, the subject of step-up proofs.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// The name the person gave the device. Absent: none, as for keys that
    /// predate devices.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub label: Option<String>,
    pub enrolled_via: EnrolledVia,
    /// Unix seconds.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub added_at: u64,
    /// The id of the key whose device invitation enrolled this one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub added_by: Option<u64>,
    /// The day of the key's last sign-in: Unix seconds at 00:00 UTC.
    /// Absent: it has not signed in since the server started recording it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    pub last_seen_at: Option<u64>,
    /// Whether this is the key of the session asking.
    pub current: bool,
}

/// How a key became one of the member's. An open enum: a value added by a
/// newer server reads as `unknown`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum EnrolledVia {
    /// The member joined with this key.
    Join,
    /// A device invitation of the member.
    Device,
    /// An administrator's recovery link.
    RecoveryLink,
    /// The member's recovery phrase.
    RecoveryPhrase,
    /// Not recorded: the key predates devices. Also how clients read a way
    /// added by a newer server.
    Unknown,
}

/// Reads any string, as `unknown` when it is none of the known values. Written
/// by hand because `unknown` is a value servers send, which the usual
/// `#[serde(other)]` fallback, hidden from the TypeScript type, is not.
impl<'de> Deserialize<'de> for EnrolledVia {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let name = String::deserialize(deserializer)?;
        Ok(Self::from_name(&name))
    }
}

impl EnrolledVia {
    /// The name used on the wire and in storage.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Join => "join",
            Self::Device => "device",
            Self::RecoveryLink => "recoveryLink",
            Self::RecoveryPhrase => "recoveryPhrase",
            Self::Unknown => "unknown",
        }
    }

    /// Parses a stored name; anything else is `Unknown`.
    pub fn from_name(name: &str) -> Self {
        [
            Self::Join,
            Self::Device,
            Self::RecoveryLink,
            Self::RecoveryPhrase,
        ]
        .into_iter()
        .find(|way| way.as_str() == name)
        .unwrap_or(Self::Unknown)
    }
}

/// `PATCH /api/v1/me/devices/{id}`: renames one of the member's devices.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct UpdateDevice {
    /// 1 to 32 characters, under the nickname rules. The step-up proof signs
    /// it exactly as sent.
    pub label: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ways_of_enrolling_round_trip_and_unknown_ones_parse() {
        for way in [
            EnrolledVia::Join,
            EnrolledVia::Device,
            EnrolledVia::RecoveryLink,
            EnrolledVia::RecoveryPhrase,
            EnrolledVia::Unknown,
        ] {
            assert_eq!(EnrolledVia::from_name(way.as_str()), way);
            assert_eq!(
                serde_json::to_value(way).unwrap(),
                serde_json::Value::from(way.as_str())
            );
        }
        let newer: EnrolledVia = serde_json::from_str(r#""passkey""#).unwrap();
        assert_eq!(newer, EnrolledVia::Unknown);
    }

    #[test]
    fn a_device_omits_what_it_lacks() {
        let device = Device {
            id: 3,
            label: None,
            enrolled_via: EnrolledVia::Unknown,
            added_at: 10,
            added_by: None,
            last_seen_at: None,
            current: true,
        };
        let json = serde_json::to_value(&device).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "id": 3, "enrolledVia": "unknown", "addedAt": 10, "current": true
            })
        );
    }
}
