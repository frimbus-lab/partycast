//! The server's version and the newest release it knows of
//! (`docs/spec/chat.md` §7).

use serde::{Deserialize, Serialize};

/// `GET /api/v1/server/version`: which version the server runs and whether
/// a newer stable release exists on GitHub Releases. Needs admin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct ServerVersion {
    /// The version this server runs, as in the discovery document's
    /// `server.softwareVersion`.
    pub current: String,
    /// Whether the server checks GitHub Releases for new versions. False when
    /// the host turns checks off with `update_check = false`, or when the
    /// server cannot make them (it cannot load the system's CA certificates).
    pub update_check: bool,
    /// The newest stable release the last successful check found, such as
    /// `1.4.0`. Absent while checks are off or none has succeeded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub latest: Option<String>,
    /// Whether `latest` is newer than `current`.
    pub update_available: bool,
    /// When the last successful check ran, in Unix seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    pub checked_at: Option<u64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_releases_are_omitted_and_names_are_camel_case() {
        let version = ServerVersion {
            current: "0.2.0".into(),
            update_check: false,
            latest: None,
            update_available: false,
            checked_at: None,
        };
        let json = serde_json::to_value(&version).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"current": "0.2.0", "updateCheck": false, "updateAvailable": false})
        );
    }
}
