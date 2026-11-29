use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Role;

/// `PATCH /api/v1/members/{id}`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateMember {
    pub role: Role,
}

/// `POST /api/v1/invitations`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreateInvitation {
    pub role: Role,
    /// Absent: any number of uses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    #[cfg_attr(feature = "openapi", schema(minimum = 1, maximum = 2_147_483_647))]
    pub max_uses: Option<u32>,
    /// Seconds from now. Absent: never expires.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    #[cfg_attr(feature = "openapi", schema(minimum = 1, maximum = 2_147_483_647))]
    pub expires_in: Option<u32>,
}

/// An invitation as listed. Codes are stored only as hashes, so only the
/// response that creates an invitation contains its link.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Invitation {
    #[ts(type = "number")]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    pub role: Role,
    pub uses: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub max_uses: Option<u32>,
    /// Unix seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub expires_at: Option<u64>,
    /// Absent when the host created it from the command line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub created_by: Option<u64>,
    #[ts(type = "number")]
    pub created_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreatedInvitation {
    pub invitation: Invitation,
    /// `<origin>/i/<code>#<fingerprint>`; shown once.
    pub link: String,
}

/// `GET /api/v1/audit-log`: one administrative change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AuditEntry {
    #[ts(type = "number")]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// Unix seconds.
    #[ts(type = "number")]
    pub at: u64,
    /// Absent when the host acted from the command line, or the actor has
    /// since left.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub actor_id: Option<u64>,
    pub action: AuditAction,
    /// The member, invitation, channel or message acted on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub target_id: Option<u64>,
    /// The new role, a channel's name, or a deleted message's author id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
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
    /// An action added by a newer server.
    #[serde(other)]
    #[ts(skip)]
    Unknown,
}

impl AuditAction {
    const NAMED: [Self; 9] = [
        Self::MemberJoined,
        Self::RoleChanged,
        Self::InvitationCreated,
        Self::InvitationRevoked,
        Self::ChannelCreated,
        Self::ChannelUpdated,
        Self::ChannelDeleted,
        Self::MessageDeleted,
        Self::MemberRenamed,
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
            Self::Unknown => "unknown",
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
