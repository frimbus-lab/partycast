use serde::{Deserialize, Serialize};

use crate::Role;

/// `PATCH /api/v1/members/{id}`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct UpdateMember {
    pub role: Role,
}

/// `POST /api/v1/invitations`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct CreateInvitation {
    pub role: Role,
    /// Absent: any number of uses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1, maximum = 2_147_483_647))]
    pub max_uses: Option<u32>,
    /// Seconds from now. Absent: never expires.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1, maximum = 2_147_483_647))]
    pub expires_in: Option<u32>,
}

/// An invitation as listed. Codes are stored only as hashes, so only the
/// response that creates an invitation contains its link.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Invitation {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    pub role: Role,
    pub uses: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub max_uses: Option<u32>,
    /// Unix seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    pub expires_at: Option<u64>,
    /// Absent when the host created it from the command line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub created_by: Option<u64>,
    /// The nickname `createdBy` had, when they are no longer a member.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub creator_nickname: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct CreatedInvitation {
    pub invitation: Invitation,
    /// `<origin>/i/<code>#<fingerprint>`; shown once.
    pub link: String,
}

/// `GET /api/v1/audit-log`: one administrative change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct AuditEntry {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// Unix seconds.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub at: u64,
    /// Absent when the host acted from the command line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub actor_id: Option<u64>,
    /// The nickname `actorId` had, when they are no longer a member.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub actor_nickname: Option<String>,
    pub action: AuditAction,
    /// The member, invitation, channel, message or ban acted on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub target_id: Option<u64>,
    /// The new role, a channel's name, a deleted message's author id, or the
    /// nickname of a member removed or a ban lifted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub detail: Option<String>,
}

/// `POST /api/v1/bans`: removes a member and bans every key they sign in with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct CreateBan {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub member_id: u64,
}

/// A banned former member: their keys cannot join again until the ban is
/// lifted with `DELETE /api/v1/bans/{id}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Ban {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// The id the member had. Ids are never reused, so it still names them in
    /// the audit log and in messages they wrote.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub member_id: u64,
    /// The nickname they had.
    pub nickname: String,
    /// The role they had, which decides who may lift the ban.
    pub role: Role,
    /// Who banned them, a current or former member.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub banned_by: Option<u64>,
    /// The nickname `bannedBy` had, when they are no longer a member.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub banned_by_nickname: Option<String>,
    /// Unix seconds.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub banned_at: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum AuditAction {
    MemberJoined,
    RoleChanged,
    InvitationCreated,
    InvitationRevoked,
    ChannelCreated,
    ChannelUpdated,
    ChannelDeleted,
    /// A moderator deleted someone else's message.
    MessageDeleted,
    /// A member changed their nickname; `detail` is the one they had before.
    MemberRenamed,
    /// A moderator removed a member; `detail` is the nickname they had.
    MemberKicked,
    /// A moderator removed a member and banned their keys; `detail` is the
    /// nickname they had.
    MemberBanned,
    /// A member left the server; `detail` is the nickname they had.
    MemberLeft,
    /// A ban was lifted; `targetId` is the ban, `detail` the nickname it names.
    MemberUnbanned,
    /// The server's profile changed; `detail` names the field, such as `icon`.
    ServerUpdated,
    /// A moderator removed a file from someone else's message; `targetId` is
    /// the attachment, `detail` the author's id.
    AttachmentDeleted,
    /// The server password was set or changed; `detail` is the role people
    /// who join with it get. Never the password.
    PasswordSet,
    /// The server password was removed.
    PasswordRemoved,
    /// One of a member's keys was revoked, by the member or a moderator;
    /// `targetId` is the member, `detail` the key's device id.
    DeviceRevoked,
    /// A key was added to a member through a device invitation or a recovery
    /// link; `targetId` is the member, `detail` how (`device` or
    /// `recoveryLink`).
    DeviceAdded,
    /// An admin or the host created a recovery link; `targetId` is the
    /// member, `detail` the link's id.
    RecoveryLinkCreated,
    /// A recovery link was revoked, by an admin or by a newer link for the
    /// same member; `targetId` is the member, `detail` the link's id.
    RecoveryLinkRevoked,
    /// A member came back without any of their devices; `targetId` is the
    /// member, `detail` how (`link` or `phrase`).
    MemberRecovered,
    /// A recovery phrase took effect where none was; `targetId` is the
    /// member. Never the commitment.
    RecoverySet,
    /// A member asked for a change to their phrase that waits seven days;
    /// `targetId` is the member, `detail` the change (`set`, `replace` or
    /// `remove`).
    RecoveryChangeRequested,
    /// Another device of the member approved their pending first phrase,
    /// which took effect; `targetId` is the member.
    RecoveryApproved,
    /// A member's phrase was replaced; `targetId` is the member.
    RecoveryReplaced,
    /// A member's phrase was removed, by a change that waited or by an
    /// admin; `targetId` is the member.
    RecoveryRemoved,
    /// A member created a watch link (voice.md §8); `targetId` is the link.
    /// Never the code.
    WatchLinkCreated,
    /// A watch link ended; `targetId` is the link, `detail` why: `ended` (its
    /// member ended it), `replaced` (by their next one), `expired`,
    /// `notSharing`, `permission` or `featureOff`. A link that ends because its
    /// member was removed or its device revoked has no entry of its own.
    WatchLinkEnded,
    /// An action added by a newer server.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

impl AuditAction {
    const NAMED: [Self; 29] = [
        Self::MemberJoined,
        Self::RoleChanged,
        Self::InvitationCreated,
        Self::InvitationRevoked,
        Self::ChannelCreated,
        Self::ChannelUpdated,
        Self::ChannelDeleted,
        Self::MessageDeleted,
        Self::MemberRenamed,
        Self::MemberKicked,
        Self::MemberBanned,
        Self::MemberLeft,
        Self::MemberUnbanned,
        Self::ServerUpdated,
        Self::AttachmentDeleted,
        Self::PasswordSet,
        Self::PasswordRemoved,
        Self::DeviceRevoked,
        Self::DeviceAdded,
        Self::RecoveryLinkCreated,
        Self::RecoveryLinkRevoked,
        Self::MemberRecovered,
        Self::RecoverySet,
        Self::RecoveryChangeRequested,
        Self::RecoveryApproved,
        Self::RecoveryReplaced,
        Self::RecoveryRemoved,
        Self::WatchLinkCreated,
        Self::WatchLinkEnded,
    ];

    /// The name used on the wire and in storage.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::MemberJoined => "memberJoined",
            Self::RoleChanged => "roleChanged",
            Self::InvitationCreated => "invitationCreated",
            Self::InvitationRevoked => "invitationRevoked",
            Self::ChannelCreated => "channelCreated",
            Self::ChannelUpdated => "channelUpdated",
            Self::ChannelDeleted => "channelDeleted",
            Self::MessageDeleted => "messageDeleted",
            Self::MemberRenamed => "memberRenamed",
            Self::MemberKicked => "memberKicked",
            Self::MemberBanned => "memberBanned",
            Self::MemberLeft => "memberLeft",
            Self::MemberUnbanned => "memberUnbanned",
            Self::ServerUpdated => "serverUpdated",
            Self::AttachmentDeleted => "attachmentDeleted",
            Self::PasswordSet => "passwordSet",
            Self::PasswordRemoved => "passwordRemoved",
            Self::DeviceRevoked => "deviceRevoked",
            Self::DeviceAdded => "deviceAdded",
            other => other.recovery_or_watch_name(),
        }
    }

    /// [`AuditAction::as_str`] for the actions of devices' recovery, watch
    /// links and newer servers.
    const fn recovery_or_watch_name(self) -> &'static str {
        match self {
            Self::RecoveryLinkCreated => "recoveryLinkCreated",
            Self::RecoveryLinkRevoked => "recoveryLinkRevoked",
            Self::MemberRecovered => "memberRecovered",
            Self::RecoverySet => "recoverySet",
            Self::RecoveryChangeRequested => "recoveryChangeRequested",
            Self::RecoveryApproved => "recoveryApproved",
            Self::RecoveryReplaced => "recoveryReplaced",
            Self::RecoveryRemoved => "recoveryRemoved",
            Self::WatchLinkCreated => "watchLinkCreated",
            Self::WatchLinkEnded => "watchLinkEnded",
            _ => "unknown",
        }
    }

    /// Parses a name produced by [`AuditAction::as_str`].
    pub fn from_name(name: &str) -> Self {
        Self::NAMED
            .into_iter()
            .find(|action| action.as_str() == name)
            .unwrap_or(Self::Unknown)
    }
}

#[cfg(test)]
mod tests {
    use super::AuditAction;

    #[test]
    fn audit_actions_round_trip_through_their_names() {
        for action in AuditAction::NAMED {
            assert_eq!(AuditAction::from_name(action.as_str()), action);
            let json = serde_json::to_value(action).unwrap();
            assert_eq!(json, serde_json::Value::from(action.as_str()));
        }
    }
}
