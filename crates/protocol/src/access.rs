//! How people join without an invitation: the server password and its role
//! (ADR 0035, `docs/spec/joining.md` §4).

use serde::{Deserialize, Serialize};

use crate::Role;

/// `GET /api/v1/server/access`. Needs admin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct ServerAccess {
    pub password: PasswordAccess,
}

/// Whether the server has a password, never the password itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct PasswordAccess {
    /// Whether a password is set, so discovery lists `password`.
    pub set: bool,
    /// The role people who join with the password get: `newMember`, who
    /// wait for approval, or `member`.
    pub role: Role,
    /// Unix seconds of the last time the password was set or removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    pub changed_at: Option<u64>,
}

/// `PUT /api/v1/server/password`: sets or changes the password. Needs admin.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct SetServerPassword {
    /// 8 to 128 characters after Unicode NFC normalization.
    pub password: String,
    /// `newMember` or `member`. Absent: the role stays as it was, which is
    /// `newMember` until an admin changes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub role: Option<Role>,
}

/// Never shows the password.
impl std::fmt::Debug for SetServerPassword {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SetServerPassword")
            .field("password", &"<redacted>")
            .field("role", &self.role)
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setting_a_password_never_shows_it() {
        let request = SetServerPassword {
            password: "correct horse".into(),
            role: None,
        };
        assert!(!format!("{request:?}").contains("horse"));
        let json = serde_json::to_value(&request).unwrap();
        assert_eq!(json, serde_json::json!({ "password": "correct horse" }));
    }
}
