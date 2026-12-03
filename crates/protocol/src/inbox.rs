//! Sibling messages: sealed messages between two keys of one member, which
//! the server keeps until the recipient takes them (ADR 0032,
//! `docs/spec/chat.md` §13).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// `POST /api/v1/me/inbox`: a sealed message for another of the member's keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PostInboxMessage {
    /// The recipient: the `Device.id` of another of the member's keys.
    #[ts(type = "number")]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub to_key: u64,
    /// The sealed message (identity §16), base64url without padding, at most
    /// 64 KiB decoded.
    #[cfg_attr(
        feature = "openapi",
        schema(
            pattern = "^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{4}|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048]|[A-Za-z0-9_-][AQgw])$",
            max_length = 87_382
        )
    )]
    pub sealed: String,
}

/// A posted sibling message's id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PostedInboxMessage {
    #[ts(type = "number")]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
}

/// A sibling message waiting for the session's key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct InboxMessage {
    #[ts(type = "number")]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// The `Device.id` of the key that posted it.
    #[ts(type = "number")]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub from_key: u64,
    /// The sealed message as posted, base64url without padding.
    pub sealed: String,
    /// Unix seconds.
    #[ts(type = "number")]
    pub created_at: u64,
}
