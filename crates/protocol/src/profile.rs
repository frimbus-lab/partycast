//! A member's own profile on a server: nickname and picture (ADR 0011). The
//! client keeps the default profile; each server keeps what its members show.

use serde::{Deserialize, Deserializer, Serialize};

/// `PATCH /api/v1/me`: changes only what is present. `DELETE /api/v1/me/avatar`
/// removes the picture; `"avatar": null` is refused, not read as a removal.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct UpdateProfile {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub nickname: Option<String>,
    /// The digest `POST /api/v1/avatars` returned.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    #[cfg_attr(feature = "openapi", schema(pattern = "^[0-9a-f]{64}$"))]
    pub avatar: Option<String>,
}

/// `201` from `POST /api/v1/avatars`: the stored picture, ready for
/// `PATCH /api/v1/me`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct UploadedAvatar {
    /// SHA-256 of the stored image, in lower-case hex; also its name in
    /// `GET /api/v1/avatars/{digest}`.
    #[cfg_attr(feature = "openapi", schema(pattern = "^[0-9a-f]{64}$"))]
    pub avatar: String,
    /// Width and height in pixels; avatars are square.
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub size: u32,
}

/// [`UpdateProfile`] as it is read: kept apart so the rule on `avatar` stays
/// out of the generated types, which only describe the fields.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProfileWire {
    #[serde(default)]
    nickname: Option<String>,
    #[serde(default, deserialize_with = "present")]
    avatar: Option<String>,
}

impl<'de> Deserialize<'de> for UpdateProfile {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let wire = UpdateProfileWire::deserialize(deserializer)?;
        Ok(Self {
            nickname: wire.nickname,
            avatar: wire.avatar,
        })
    }
}

/// A field that may be absent but, when present, is not `null`.
fn present<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<String>, D::Error> {
    String::deserialize(deserializer).map(Some)
}

#[cfg(test)]
mod tests {
    use super::UpdateProfile;

    #[test]
    fn an_avatar_may_be_absent_but_not_null() {
        let absent: UpdateProfile = serde_json::from_str("{}").unwrap();
        assert_eq!(absent.avatar, None);
        let digest = "a".repeat(64);
        let set: UpdateProfile =
            serde_json::from_value(serde_json::json!({ "avatar": digest })).unwrap();
        assert_eq!(set.avatar, Some(digest));
        assert!(serde_json::from_str::<UpdateProfile>(r#"{"avatar":null}"#).is_err());
    }
}
