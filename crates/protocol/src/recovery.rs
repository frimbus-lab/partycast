//! The recovery phrase as a server sees it: the member's commitment, a change
//! waiting seven days, the sealed snapshot of their servers, and recovering
//! with the phrase (ADR 0033, `docs/spec/chat.md` §14, `docs/spec/joining.md`
//! §7). The commitment itself never appears on the wire from the server.

use serde::{Deserialize, Serialize};

use crate::{Member, Session};

/// A member's recovery phrase on this server, as `GET /api/v1/me/recovery`
/// reports it. The commitment itself is never shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Recovery {
    /// Whether a phrase is in effect: `POST /auth/recover` accepts it.
    pub set: bool,
    /// When the phrase in effect took effect, in Unix seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    pub created_at: Option<u64>,
    /// The `Device.id` of the key that set it, which may be revoked since:
    /// for an approved first phrase, the key that asked for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub created_by: Option<u64>,
    /// A change asked for that has not taken effect.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub pending: Option<PendingRecovery>,
}

/// A change to the phrase that waits seven days.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct PendingRecovery {
    pub action: RecoveryAction,
    /// When it takes effect unless cancelled first, in Unix seconds.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub effective_at: u64,
    /// The `Device.id` of the key that asked for it.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub requested_by: u64,
    /// Whether the key of the session (or realtime connection) receiving
    /// this may approve it now with `POST /me/recovery/pending/approval`.
    pub approvable: bool,
}

/// What a pending change does. An open enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum RecoveryAction {
    /// A first phrase, where none is set.
    Set,
    /// A new phrase in place of the one set.
    Replace,
    /// No phrase.
    Remove,
    /// An action added by a newer server.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

/// `PUT /api/v1/me/recovery`: sets or replaces the phrase.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct SetRecovery {
    /// The new phrase's commitment on this server (identity §14.3): base64url
    /// of 32 bytes. The step-up proof's subject.
    #[cfg_attr(
        feature = "openapi",
        schema(pattern = r"^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$")
    )]
    pub commitment: String,
}

/// `PUT /api/v1/me/recovery/snapshot`: the member's servers, sealed to the
/// phrase.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct PutRecoverySnapshot {
    /// The sealed snapshot (identity §14.6), base64url without padding, 1
    /// byte to 64 KiB decoded. The server never reads it.
    #[cfg_attr(
        feature = "openapi",
        schema(
            pattern = "^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{4}|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048]|[A-Za-z0-9_-][AQgw])$",
            max_length = 87_382
        )
    )]
    pub sealed: String,
}

/// `POST /api/v1/auth/recover`: enrolls a new device's key with the phrase.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct RecoverRequest {
    /// From `POST /auth/challenge`, used for both signatures.
    pub server_nonce: String,
    /// The phrase's recovery key, `ed25519:<base64url>`. Revealing it to the
    /// server is what using the phrase means.
    pub recovery_key: String,
    /// The recovery key's signature over the recover message, base64url.
    pub recovery_signature: String,
    /// The new device's member key for this server.
    pub key: String,
    /// That key's signature over the member message, base64url.
    pub signature: String,
    /// Names the device: 1 to 32 characters, under the nickname rules.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub label: Option<String>,
    /// Revokes every other key of the member. Absent: `true`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub sign_out_devices: Option<bool>,
    /// A new phrase's commitment, which replaces the used one at once.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    #[cfg_attr(
        feature = "openapi",
        schema(pattern = r"^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$")
    )]
    pub new_commitment: Option<String>,
}

/// Never shows the recovery key, which would link the person's commitments
/// on every server, nor its signature.
impl std::fmt::Debug for RecoverRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RecoverRequest")
            .field("server_nonce", &self.server_nonce)
            .field("recovery_key", &"<redacted>")
            .field("recovery_signature", &"<redacted>")
            .field("key", &self.key)
            .field("label", &self.label)
            .field("sign_out_devices", &self.sign_out_devices)
            .field(
                "new_commitment",
                &self.new_commitment.as_ref().map(|_| "<redacted>"),
            )
            .finish_non_exhaustive()
    }
}

/// The session a recovery opens, with the member's sealed snapshot: a
/// `Session` and `snapshot`, spelled out because the OpenAPI document has no
/// `allOf`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct RecoveredSession {
    /// Opaque bearer token for `Authorization: Bearer <token>`.
    pub token: String,
    /// Unix seconds. Sign in again before then.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub expires_at: u64,
    /// The recovered member: same id, nickname, role and history.
    pub member: Member,
    /// The snapshot as a device last wrote it, base64url. Absent: none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub snapshot: Option<String>,
}

impl RecoveredSession {
    /// The session, without the snapshot.
    pub fn session(&self) -> Session {
        Session {
            token: self.token.clone(),
            expires_at: self.expires_at,
            member: self.member.clone(),
        }
    }

    /// A recovered `session`, with `snapshot`.
    pub fn new(session: Session, snapshot: Option<String>) -> Self {
        Self {
            token: session.token,
            expires_at: session.expires_at,
            member: session.member,
            snapshot,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_actions_are_an_open_enum() {
        let action: RecoveryAction = serde_json::from_str(r#""rotate""#).unwrap();
        assert_eq!(action, RecoveryAction::Unknown);
        let set: RecoveryAction = serde_json::from_str(r#""replace""#).unwrap();
        assert_eq!(set, RecoveryAction::Replace);
    }

    #[test]
    fn a_recovered_session_is_a_session_with_a_snapshot() {
        let json = serde_json::json!({
            "token": "t", "expiresAt": 5,
            "member": { "id": 1, "nickname": "Ana", "role": "member", "joinedAt": 2 },
            "snapshot": "AAAA",
        });
        let recovered: RecoveredSession = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(recovered.session().token, "t");
        assert_eq!(serde_json::to_value(&recovered).unwrap(), json);
    }

    #[test]
    fn a_recover_request_never_shows_the_recovery_key() {
        let request = RecoverRequest {
            server_nonce: "n".into(),
            recovery_key: "ed25519:secret-ish".into(),
            recovery_signature: "sig".into(),
            key: "ed25519:device".into(),
            signature: "s".into(),
            label: None,
            sign_out_devices: None,
            new_commitment: Some("commitment".into()),
        };
        let shown = format!("{request:?}");
        assert!(!shown.contains("secret-ish") && !shown.contains("commitment\""));
        assert!(!shown.contains("sig\""));
    }

    #[test]
    fn an_empty_recovery_lists_only_set() {
        let recovery = Recovery {
            set: false,
            created_at: None,
            created_by: None,
            pending: None,
        };
        let json = serde_json::to_value(&recovery).unwrap();
        assert_eq!(json, serde_json::json!({ "set": false }));
    }
}
