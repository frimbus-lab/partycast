//! The community's own profile: what its members see of the server itself,
//! beyond the name the host configures (`docs/spec/chat.md` §8).

use serde::{Deserialize, Deserializer, Serialize};

/// `GET /api/v1/server`, and the `serverUpdated` realtime event.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct ServerProfile {
    /// SHA-256 of the server's icon, served at `GET /api/v1/avatars/{digest}`.
    /// Absent: no icon; clients show the name's initials.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    #[cfg_attr(feature = "openapi", schema(pattern = "^[0-9a-f]{64}$"))]
    pub icon: Option<String>,
    /// The text channel new members land in, and the only one they see.
    /// Absent: none; new members wait for approval without a channel.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub welcome_channel_id: Option<u64>,
    /// What the server accepts as attachments. Absent: it takes none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub attachments: Option<crate::AttachmentLimits>,
}

/// `PATCH /api/v1/server`: changes only what is present. Needs admin.
/// `DELETE /api/v1/server/icon` removes the icon; `"icon": null` is refused.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct UpdateServerProfile {
    /// The digest `POST /api/v1/avatars` returned.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    #[cfg_attr(feature = "openapi", schema(pattern = "^[0-9a-f]{64}$"))]
    pub icon: Option<String>,
    /// A text channel to make the welcome channel, or `null` for none.
    #[serde(default, skip_serializing_if = "Option::is_none", with = "nullable")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number | null"))]
    #[cfg_attr(feature = "openapi", schema(value_type = Option<u64>, minimum = 1))]
    pub welcome_channel_id: Option<Option<u64>>,
}

/// An absent field (`None`), `null` (`Some(None)`) or a value.
#[expect(
    clippy::option_option,
    reason = "absent, null and a value are three different requests"
)]
mod nullable {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    #[expect(clippy::ref_option, reason = "serde passes fields by reference")]
    pub fn serialize<S: Serializer>(
        value: &Option<Option<u64>>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        value.flatten().serialize(serializer)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<Option<u64>>, D::Error> {
        Option::<u64>::deserialize(deserializer).map(Some)
    }
}

/// [`UpdateServerProfile`] as it is read, so `null` is refused rather than
/// taken for an absent field.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateServerProfileWire {
    #[serde(default, deserialize_with = "present")]
    icon: Option<String>,
    #[serde(default, with = "nullable")]
    #[expect(
        clippy::option_option,
        reason = "absent and null mean different things"
    )]
    welcome_channel_id: Option<Option<u64>>,
}

impl<'de> Deserialize<'de> for UpdateServerProfile {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let wire = UpdateServerProfileWire::deserialize(deserializer)?;
        Ok(Self {
            icon: wire.icon,
            welcome_channel_id: wire.welcome_channel_id,
        })
    }
}

/// A field that may be absent but, when present, is not `null`.
fn present<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<String>, D::Error> {
    String::deserialize(deserializer).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_icon_may_be_absent_but_not_null() {
        let absent: UpdateServerProfile = serde_json::from_str("{}").unwrap();
        assert_eq!(absent.icon, None);
        assert!(serde_json::from_str::<UpdateServerProfile>(r#"{"icon":null}"#).is_err());
        let profile = serde_json::to_value(ServerProfile::default()).unwrap();
        assert_eq!(profile, serde_json::json!({}));
    }

    #[test]
    fn a_welcome_channel_may_be_absent_null_or_set() {
        let read = |json: &str| {
            serde_json::from_str::<UpdateServerProfile>(json)
                .unwrap()
                .welcome_channel_id
        };
        assert_eq!(read("{}"), None);
        assert_eq!(read(r#"{"welcomeChannelId":null}"#), Some(None));
        assert_eq!(read(r#"{"welcomeChannelId":3}"#), Some(Some(3)));
        let none = UpdateServerProfile {
            welcome_channel_id: Some(None),
            ..UpdateServerProfile::default()
        };
        let json = serde_json::to_value(none).unwrap();
        assert_eq!(json, serde_json::json!({ "welcomeChannelId": null }));
    }
}
