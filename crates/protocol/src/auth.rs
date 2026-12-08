use serde::{Deserialize, Serialize};

/// `POST /api/v1/auth/challenge`: starts a sign-in (identity spec §7, step 3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct ChallengeRequest {
    /// Fresh base64url of 32 random bytes.
    #[cfg_attr(
        feature = "openapi",
        schema(pattern = r"^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$")
    )]
    pub client_nonce: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Challenge {
    pub server_nonce: String,
    /// Unix seconds, as signed in both messages.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub issued_at: u64,
    /// The server's signature over the server message, base64url.
    pub proof: String,
}

/// `POST /api/v1/auth/session`: proves the member key and returns a session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct SessionRequest {
    /// The member's public key for this server, `ed25519:<base64url>`.
    pub key: String,
    pub server_nonce: String,
    /// The member's signature over the member message, base64url.
    pub signature: String,
    /// Becomes a member first when `key` is not one yet. Ignored for members.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub join: Option<JoinRequest>,
    /// Instead of `join`: enrolls the key for the member a device invitation
    /// or a recovery link names (joining §5). Ignored for keys that are
    /// already that member's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub enroll: Option<crate::EnrollRequest>,
    /// Names the device whose key joins or enrolls: 1 to 32 characters, under
    /// the nickname rules. Ignored for keys that are already a member's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub label: Option<String>,
}

/// How a new key joins: with an invitation, with the server password, or,
/// when the server's `access` lists `request`, with neither (joining §2).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct JoinRequest {
    /// The code from the invitation link. With it, `password` is ignored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub invitation: Option<String>,
    /// The server password, when the server's `access` lists `password`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub password: Option<String>,
    pub nickname: String,
}

/// Never shows the password.
impl std::fmt::Debug for JoinRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("JoinRequest")
            .field("invitation", &self.invitation)
            .field("password", &self.password.as_ref().map(|_| "<redacted>"))
            .field("nickname", &self.nickname)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Session {
    /// Opaque bearer token for `Authorization: Bearer <token>`.
    pub token: String,
    /// Unix seconds. Sign in again before then; there is no refresh call.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub expires_at: u64,
    pub member: Member,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Member {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    pub nickname: String,
    pub role: Role,
    /// Unix seconds.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub joined_at: u64,
    /// SHA-256 of the member's picture, served at `GET /api/v1/avatars/{digest}`.
    /// Absent: no picture; clients show initials.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    #[cfg_attr(feature = "openapi", schema(pattern = "^[0-9a-f]{64}$"))]
    pub avatar: Option<String>,
}

/// Built-in roles, from most to least privileged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum Role {
    Owner,
    Admin,
    Moderator,
    Member,
    /// Joined through an invitation that needs approval: sees only the welcome
    /// channel until a moderator makes them a member (`docs/spec/chat.md` §1).
    NewMember,
    /// A role added by a newer server. Clients treat it as `member`.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

impl Role {
    /// The name used on the wire and in storage.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Admin => "admin",
            Self::Moderator => "moderator",
            Self::Member | Self::Unknown => "member",
            Self::NewMember => "newMember",
        }
    }

    /// Parses a name produced by [`Role::as_str`].
    pub fn from_name(name: &str) -> Option<Self> {
        [
            Self::Owner,
            Self::Admin,
            Self::Moderator,
            Self::Member,
            Self::NewMember,
        ]
        .into_iter()
        .find(|role| role.as_str() == name)
    }
}

/// Body of every error response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct ApiError {
    pub error: ErrorCode,
    /// English explanation for logs and developers; clients localize `error`.
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum ErrorCode {
    /// The request is malformed; `message` says how.
    BadRequest,
    /// The sign-in proof was rejected. Request a new challenge.
    AuthenticationFailed,
    /// The session token is missing, unknown or expired. Sign in again.
    Unauthorized,
    /// The key is valid but belongs to no member; join first.
    NotAMember,
    /// The invitation is unknown, expired, revoked or used up; or the join
    /// has neither an invitation nor a correct password, and the server
    /// takes no requests.
    InvitationInvalid,
    /// The server password is wrong.
    PasswordIncorrect,
    /// Nicknames are 1–32 characters, without invisible or text-direction ones.
    InvalidNickname,
    /// The member's role does not allow this.
    Forbidden,
    /// Channel names follow the nickname rules.
    InvalidChannelName,
    /// Messages are 1–4000 characters, not blank, without control characters.
    InvalidMessage,
    /// The message already has the most distinct reactions allowed.
    ReactionLimit,
    /// Pictures are PNG, JPEG or WebP, at most 5 MiB and 2048 × 2048 pixels.
    InvalidImage,
    /// The member has uploaded too many pictures they do not show; show one,
    /// or wait, before uploading another.
    TooManyUploads,
    /// Too many requests; retry after the `Retry-After` header's seconds.
    RateLimited,
    /// The host turned off the media feature this needs.
    FeatureDisabled,
    /// The server is overloaded; retry later.
    Busy,
    /// Another member of this server already has a nickname that matches
    /// this one, ignoring letter case, accents and compatibility forms.
    NicknameTaken,
    /// The key is banned from this server; no invitation lets it join.
    Banned,
    /// The last owner of a server cannot leave it.
    LastOwner,
    /// This key was revoked from its member; link the device again.
    DeviceRevoked,
    /// The member's only key cannot be revoked by the member; leave instead.
    LastDevice,
    /// The key belongs to another member of this server; leave that
    /// membership before enrolling it for this one.
    KeyInUse,
    /// A second device may not approve this pending recovery change: it is
    /// not a first phrase, this key asked for it, or one of the two keys was
    /// added less than seven days ago.
    ApprovalNotAllowed,
    /// The recipient key already has as many sibling messages waiting as the
    /// server keeps.
    InboxFull,
    /// The file is larger than the server's limit for attachments.
    FileTooLarge,
    /// Attachments have filled the storage the host set aside for them.
    StorageFull,
    /// An attachment named in a message is unknown, not the sender's own
    /// pending upload in this channel, or already sent; or there are more
    /// than the server allows.
    InvalidAttachment,
    /// The watch link is live but as many guests watch as its member's
    /// server allows (voice.md §8).
    WatchFull,
    /// A watch link needs the member to be in a voice channel, showing a
    /// screen share (voice.md §8).
    NotSharing,
    NotFound,
    Internal,
    /// A code added by a newer server.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_round_trip_through_their_names() {
        for role in [
            Role::Owner,
            Role::Admin,
            Role::Moderator,
            Role::Member,
            Role::NewMember,
        ] {
            assert_eq!(Role::from_name(role.as_str()), Some(role));
            assert_eq!(
                serde_json::to_value(role).unwrap(),
                serde_json::Value::from(role.as_str())
            );
        }
        assert_eq!(Role::from_name("root"), None);
    }

    #[test]
    fn unknown_values_from_newer_servers_parse() {
        let role: Role = serde_json::from_str(r#""streamer""#).unwrap();
        let code: ErrorCode = serde_json::from_str(r#""slow_down""#).unwrap();
        assert_eq!((role, code), (Role::Unknown, ErrorCode::Unknown));
    }

    #[test]
    fn a_join_never_shows_its_password() {
        let join = JoinRequest {
            invitation: None,
            password: Some("correct horse".into()),
            nickname: "Ana".into(),
        };
        assert!(!format!("{join:?}").contains("horse"));
        let json = serde_json::to_value(&join).unwrap();
        assert!(json.get("invitation").is_none());
    }
}
