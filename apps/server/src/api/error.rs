use std::borrow::Cow;

use axum::Json;
use axum::extract::rejection::JsonRejection;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use partycast_protocol::{self as protocol, ErrorCode};

/// An error response: a status and a [`protocol::ApiError`] body.
#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    code: ErrorCode,
    message: Cow<'static, str>,
}

impl ApiError {
    fn new(status: StatusCode, code: ErrorCode, message: impl Into<Cow<'static, str>>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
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
            "this key is not a member; join with an invitation",
        )
    }

    pub fn invitation_invalid() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            ErrorCode::InvitationInvalid,
            "the invitation is unknown, expired, revoked or used up",
        )
    }

    pub fn invalid_nickname() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::InvalidNickname,
            "nicknames are 1 to 32 visible characters",
        )
    }

    pub fn busy() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            ErrorCode::Busy,
            "the server is busy; retry shortly",
        )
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
        (self.status, Json(body)).into_response()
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
        anyhow::Error::from(error).into()
    }
}

impl From<JsonRejection> for ApiError {
    fn from(rejection: JsonRejection) -> Self {
        Self::bad_request(rejection.body_text())
    }
}
