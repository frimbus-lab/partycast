//! The community's own profile: what its members see of the server itself,
//! beyond the name the host configures (`docs/spec/chat.md` §8).

use serde::{Deserialize, Deserializer, Serialize};
use ts_rs::TS;

/// `GET /api/v1/server`, and the `serverUpdated` realtime event.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ServerProfile {
    /// SHA-256 of the server's icon, served at `GET /api/v1/avatars/{digest}`.
    /// Absent: no icon; clients show the name's initials.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    #[cfg_attr(feature = "openapi", schema(pattern = "^[0-9a-f]{64}$"))]
    pub icon: Option<String>,
}

/// `PATCH /api/v1/server`: changes only what is present. Needs admin.
/// `DELETE /api/v1/server/icon` removes the icon; `"icon": null` is refused.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateServerProfile {
    /// The digest `POST /api/v1/avatars` returned.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    #[cfg_attr(feature = "openapi", schema(pattern = "^[0-9a-f]{64}$"))]
    pub icon: Option<String>,
}

/// [`UpdateServerProfile`] as it is read, so `null` is refused rather than
/// taken for an absent field.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateServerProfileWire {
    #[serde(default, deserialize_with = "present")]
    icon: Option<String>,
}

impl<'de> Deserialize<'de> for UpdateServerProfile {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let wire = UpdateServerProfileWire::deserialize(deserializer)?;
        Ok(Self { icon: wire.icon })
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
}
