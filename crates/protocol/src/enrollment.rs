//! Codes that enroll another key for an existing member: a member's device
//! invitations and an admin's recovery links (ADR 0029, 0034,
//! `docs/spec/joining.md` §5, `docs/spec/chat.md` §12).

use serde::{Deserialize, Serialize};

/// Redeems a device invitation or a recovery link in `POST
/// /api/v1/auth/session`, instead of `join`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct EnrollRequest {
    /// The code: 26 characters of base32, in any letter case.
    pub code: String,
}

/// Never shows the code.
impl std::fmt::Debug for EnrollRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("EnrollRequest { code: <redacted> }")
    }
}

/// `POST /api/v1/me/device-invitations`: a code to enroll another of the
/// member's devices.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct CreateDeviceInvitation {
    /// Seconds until it expires, 60 to 30 days. Absent: 30 days.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 60, maximum = 2_592_000))]
    pub expires_in: Option<u64>,
}

/// A new device invitation. Its code is shown this once.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct CreatedDeviceInvitation {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// The code, 26 lowercase base32 characters. Never shown as a link.
    pub code: String,
    /// Unix seconds.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub expires_at: u64,
}

/// Never shows the code.
impl std::fmt::Debug for CreatedDeviceInvitation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CreatedDeviceInvitation")
            .field("id", &self.id)
            .field("code", &"<redacted>")
            .field("expires_at", &self.expires_at)
            .finish()
    }
}

/// `POST /api/v1/members/{id}/recovery-links`: a link that gives the member
/// their membership back on a new device.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct CreateRecoveryLink {
    /// Seconds until it expires, 60 to 7 days. Absent: 24 hours.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 60, maximum = 604_800))]
    pub expires_in: Option<u64>,
    /// Whether redeeming it revokes the member's other keys. Absent: true.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub sign_out_devices: Option<bool>,
}

/// A new recovery link. Its link is shown this once.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct CreatedRecoveryLink {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// `<origin>/r/<code>#<fingerprint>`.
    pub link: String,
    /// `partycast://<host>[:<port>]/r/<code>#<fingerprint>`. Absent for an
    /// `https` origin on a loopback host, which an app link cannot name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub app_link: Option<String>,
    /// Unix seconds.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub expires_at: u64,
}

/// Never shows the links, which carry the code.
impl std::fmt::Debug for CreatedRecoveryLink {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CreatedRecoveryLink")
            .field("id", &self.id)
            .field("link", &"<redacted>")
            .field("expires_at", &self.expires_at)
            .finish_non_exhaustive()
    }
}

/// A recovery link that can still be used, as `GET /api/v1/recovery-links`
/// lists it. The code is never listed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct RecoveryLinkInfo {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// The member it recovers.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub member_id: u64,
    /// The admin who created it. Absent: the host, from the command line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub created_by: Option<u64>,
    /// Unix seconds.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: u64,
    /// Unix seconds.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub expires_at: u64,
    /// Whether redeeming it revokes the member's other keys.
    pub sign_out_devices: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_and_links_never_show_in_debug_output() {
        let code = "ucq2fi5euwtkpkfjvkv2zlnov4";
        let request = EnrollRequest { code: code.into() };
        let invitation = CreatedDeviceInvitation {
            id: 1,
            code: code.into(),
            expires_at: 2,
        };
        let link = CreatedRecoveryLink {
            id: 1,
            link: format!("https://amigos.example.com/r/{code}#pc1-x"),
            app_link: Some(format!("partycast://amigos.example.com/r/{code}#pc1-x")),
            expires_at: 2,
        };
        for debug in [
            format!("{request:?}"),
            format!("{invitation:?}"),
            format!("{link:?}"),
        ] {
            assert!(!debug.contains(code), "{debug}");
        }
    }

    #[test]
    fn options_may_be_left_out() {
        let link: CreateRecoveryLink = serde_json::from_str("{}").unwrap();
        assert_eq!(link, CreateRecoveryLink::default());
        let invitation: CreateDeviceInvitation = serde_json::from_str("{}").unwrap();
        assert_eq!(invitation.expires_in, None);
    }
}
