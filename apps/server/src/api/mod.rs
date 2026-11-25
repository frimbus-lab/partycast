//! Protocol v1 endpoints under `/api/v1`. Request and response bodies are the
//! types in `partycast-protocol`.

mod auth;
mod error;

use axum::Router;
use axum::extract::FromRequest;

pub use auth::{Authenticated, ServerIdentity};
pub use error::ApiError;

use crate::http::AppState;

pub fn router() -> Router<AppState> {
    auth::routes()
        .fallback(|| async { ApiError::not_found() })
        .method_not_allowed_fallback(|| async { ApiError::method_not_allowed() })
}

/// `axum::Json` whose rejections are [`ApiError`] bodies like every other error.
#[derive(Debug, FromRequest)]
#[from_request(via(axum::Json), rejection(ApiError))]
pub struct ApiJson<T>(pub T);
