use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Role;

/// `PATCH /api/v1/members/{id}`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateMember {
    pub role: Role,
}

/// `POST /api/v1/invitations`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreateInvitation {
    pub role: Role,
    /// Absent: any number of uses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub max_uses: Option<u32>,
    /// Seconds from now. Absent: never expires.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub expires_in: Option<u32>,
}

/// An invitation as listed. Codes are stored only as hashes, so only the
/// response that creates an invitation contains its link.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Invitation {
    #[ts(type = "number")]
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
    pub created_by: Option<u64>,
    #[ts(type = "number")]
    pub created_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreatedInvitation {
    pub invitation: Invitation,
    /// `<origin>/i/<code>#<fingerprint>`; shown once.
    pub link: String,
}
