//! Files sent with messages (ADR 0025): uploaded first, then bound to a
//! message by `SendMessage.attachments` (`docs/spec/chat.md` §10).

use serde::{Deserialize, Serialize};

/// A file the server stores for a message, or for one being written.
/// `GET /api/v1/attachments/{id}` serves its bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Attachment {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub id: u64,
    /// The file's name, as the server sanitized it: 1 to 128 characters,
    /// without path separators or control characters. Untrusted text.
    pub name: String,
    /// What the server found the bytes to be, such as `image/png`; never what
    /// the uploader claimed. `application/octet-stream` when unknown.
    pub media_type: String,
    /// Bytes.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub size: u64,
    /// Pixels, for PNG, JPEG, GIF and WebP images whose header the server
    /// read. Only these are served inline.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub height: Option<u32>,
}

/// What a server accepts as attachments, in `ServerProfile`. Absent from
/// servers without attachments.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct AttachmentLimits {
    /// Largest file, in bytes; 0 when the host turned uploads off.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub max_file_size: u64,
    /// Most files one message may carry.
    #[cfg_attr(feature = "openapi", schema(minimum = 1))]
    pub max_files_per_message: u32,
}
