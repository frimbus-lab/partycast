use std::borrow::Cow;
use std::time::Duration;

use axum::Json;
use axum::extract::rejection::{JsonRejection, PathRejection, QueryRejection};
use axum::http::header::RETRY_AFTER;
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use partycast_protocol::{self as protocol, ErrorCode};

/// An error response: a status and a [`protocol::ApiError`] body.
#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    code: ErrorCode,
    message: Cow<'static, str>,
    /// Seconds to send in `Retry-After`.
    retry_after: Option<u64>,
}

impl ApiError {
    fn new(status: StatusCode, code: ErrorCode, message: impl Into<Cow<'static, str>>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            retry_after: None,
        }
    }

    pub fn bad_request(message: impl Into<Cow<'static, str>>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, ErrorCode::BadRequest, message)
    }

    /// Deliberately vague: the identity spec requires every sign-in
    /// verification failure to look the same.
    pub fn authentication_failed() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            ErrorCode::AuthenticationFailed,
            "sign-in failed; request a new challenge",
        )
    }

    pub fn unauthorized() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            ErrorCode::Unauthorized,
            "a valid session token is required",
        )
    }

    pub fn not_a_member() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::NotAMember,
            "this key is not a member; join first",
        )
    }

    pub fn invitation_invalid() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::InvitationInvalid,
            "the invitation is unknown, expired, revoked or used up",
        )
    }

    /// The server password is wrong (ADR 0035).
    pub fn password_incorrect() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::PasswordIncorrect,
            "the server password is wrong",
        )
    }

    pub fn invalid_nickname() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::InvalidNickname,
            "nicknames are 1 to 32 visible characters",
        )
    }

    /// Another member's nickname matches (ADR 0021).
    pub fn nickname_taken() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::NicknameTaken,
            "another member of this server has a nickname that matches this one",
        )
    }

    /// The last owner may not leave (ADR 0022).
    pub fn last_owner() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::LastOwner,
            "the last owner cannot leave; make another owner from the host's command line first",
        )
    }

    /// The key was revoked from its member (ADR 0031).
    pub fn device_revoked() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::DeviceRevoked,
            "this device was signed out of this server; link it again",
        )
    }

    /// A member may not revoke their only key (ADR 0031).
    pub fn last_device() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::LastDevice,
            "this is your only device on this server; leave the server instead",
        )
    }

    /// The key to enroll belongs to another member (ADR 0029).
    pub fn key_in_use() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::KeyInUse,
            "this key belongs to another member of this server; leave that membership first",
        )
    }

    /// The recipient key has as many sibling messages waiting as allowed.
    /// This key may not approve the member's pending recovery change
    /// (ADR 0033).
    pub fn approval_not_allowed() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::ApprovalNotAllowed,
            "only another device, linked at least seven days ago, approves a pending \
             first phrase asked for by a device linked at least seven days ago",
        )
    }

    pub fn inbox_full() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::InboxFull,
            "that device has 200 messages waiting; it must take some first",
        )
    }

    /// The key is banned (ADR 0022).
    pub fn banned() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::Banned,
            "this key is banned from this server",
        )
    }

    pub fn forbidden() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::Forbidden,
            "your role does not allow this",
        )
    }

    pub fn invalid_channel_name() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::InvalidChannelName,
            "channel names are 1 to 32 visible characters",
        )
    }

    pub fn invalid_message() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::InvalidMessage,
            "messages are 1 to 4000 characters, not blank, without control characters",
        )
    }

    pub fn reaction_limit() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::ReactionLimit,
            "this message already has 20 different reactions",
        )
    }

    /// An upload that is not a usable picture (`invalid_image`).
    pub fn invalid_image(refusal: crate::avatars::Refusal) -> Self {
        use crate::avatars::Refusal;
        let (status, message) = match refusal {
            Refusal::TooLarge => (
                StatusCode::PAYLOAD_TOO_LARGE,
                "pictures are at most 5 MiB and 2048 × 2048 pixels",
            ),
            Refusal::Unsupported => (
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "pictures are PNG, JPEG or WebP",
            ),
            Refusal::Invalid => (StatusCode::BAD_REQUEST, "the picture could not be read"),
        };
        Self::new(status, ErrorCode::InvalidImage, message)
    }

    pub fn too_many_uploads() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::TooManyUploads,
            "too many uploaded pictures are not shown; show one before uploading more",
        )
    }

    /// A member with as many pending attachments as allowed uploads another.
    pub fn too_many_attachment_uploads() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::TooManyUploads,
            "too many uploaded files are not sent; send or remove some first",
        )
    }

    /// A file over the host's limit of `max` bytes (`file_too_large`).
    pub fn file_too_large(max: u64) -> Self {
        Self::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            ErrorCode::FileTooLarge,
            format!("files on this server are at most {max} bytes"),
        )
    }

    /// Attachments filled the host's quota (`storage_full`).
    pub fn storage_full() -> Self {
        Self::new(
            StatusCode::INSUFFICIENT_STORAGE,
            ErrorCode::StorageFull,
            "the server has no room for more files; ask its host",
        )
    }

    /// A `Range` outside the file.
    pub fn range_not_satisfiable() -> Self {
        Self::new(
            StatusCode::RANGE_NOT_SATISFIABLE,
            ErrorCode::BadRequest,
            "the range is outside the file",
        )
    }

    /// A message names attachments it cannot take (`invalid_attachment`).
    pub fn invalid_attachment(message: &'static str) -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::InvalidAttachment,
            message,
        )
    }

    /// The watch link is live but at its cap (voice.md §8).
    pub fn watch_full() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::WatchFull,
            "as many guests as this server allows already watch this share",
        )
    }

    /// A watch link needs a screen share shown in voice (voice.md §8).
    pub fn not_sharing() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::NotSharing,
            "share your screen in a voice channel first",
        )
    }

    /// `what` names the missing resource, such as "channel".
    pub fn missing(what: &'static str) -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            ErrorCode::NotFound,
            format!("no such {what}"),
        )
    }

    /// The host turned off the media feature this needs.
    pub fn feature_disabled(feature: &'static str) -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::FeatureDisabled,
            format!("this server does not offer {feature}"),
        )
    }

    /// The client is over a rate limit and may retry after `wait`.
    pub fn rate_limited(wait: Duration) -> Self {
        let mut error = Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            ErrorCode::RateLimited,
            "too many requests; retry later",
        );
        // Whole seconds, rounded up, so retrying on time succeeds.
        error.retry_after = Some(wait.as_secs() + u64::from(wait.subsec_nanos() > 0));
        error
    }

    pub fn busy() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            ErrorCode::Busy,
            "the server is busy; retry shortly",
        )
    }

    /// Asks the client to wait `seconds` before retrying, in `Retry-After`.
    #[must_use]
    pub const fn retry_after(mut self, seconds: u64) -> Self {
        self.retry_after = Some(seconds);
        self
    }

    pub fn method_not_allowed() -> Self {
        Self::new(
            StatusCode::METHOD_NOT_ALLOWED,
            ErrorCode::BadRequest,
            "this endpoint does not support that method",
        )
    }

    pub fn not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            ErrorCode::NotFound,
            "no such endpoint",
        )
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = protocol::ApiError {
            error: self.code,
            message: self.message.into_owned(),
        };
        let mut response = (self.status, Json(body)).into_response();
        if let Some(seconds) = self.retry_after {
            response
                .headers_mut()
                .insert(RETRY_AFTER, HeaderValue::from(seconds));
        }
        response
    }
}

/// Unexpected failures are logged in full and reported without detail.
impl From<anyhow::Error> for ApiError {
    fn from(error: anyhow::Error) -> Self {
        tracing::error!(error = format!("{error:#}"), "request failed");
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            ErrorCode::Internal,
            "internal server error",
        )
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(error: rusqlite::Error) -> Self {
        // Binding fails only for numbers SQLite cannot store, and every such
        // number comes from the request: ids are at most 2^53 - 1.
        if matches!(error, rusqlite::Error::ToSqlConversionFailure(_)) {
            return Self::bad_request("a number in the request is out of range");
        }
        anyhow::Error::from(error).into()
    }
}

macro_rules! bad_request_from {
    ($($rejection:ty),*) => {$(
        impl From<$rejection> for ApiError {
            fn from(rejection: $rejection) -> Self {
                Self::bad_request(rejection.body_text())
            }
        }
    )*};
}

bad_request_from!(JsonRejection, PathRejection, QueryRejection);
