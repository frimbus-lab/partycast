//! The HTTP API of one joined server (chat.md §2 and §3): every request is
//! built here, sent with a current session, and sent once more after
//! signing in again if the server says the session ended.

use std::sync::Arc;

use hyper::Method;
use hyper::body::Bytes;
use partycast_protocol::{API_V1, Channel, EditMessage, ErrorCode, Member, Message, SendMessage};
use serde::de::DeserializeOwned;

use super::error::SignInError;
use super::http::{self, Request, RequestError};
use super::session::{SessionKeeper, SessionToken};

/// The most messages one page holds (chat.md §3).
pub const MAX_PAGE: u8 = 100;

/// Why an API call failed.
#[derive(Debug, Clone, thiserror::Error)]
pub enum CallError {
    /// The server refused the call or could not be reached. A refusal carries
    /// the specification's error code: see [`RequestError::code`].
    #[error(transparent)]
    Request(#[from] RequestError),
    /// The session lapsed and signing in again failed.
    #[error(transparent)]
    SignIn(#[from] SignInError),
}

impl CallError {
    /// The specification's error code, when the server sent one.
    pub const fn code(&self) -> Option<ErrorCode> {
        match self {
            Self::Request(error) => error.code(),
            Self::SignIn(_) => None,
        }
    }
}

/// Which page of a channel's history to read (chat.md §3). Pages are oldest
/// first; message ids work as cursors.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Page {
    /// The newest messages.
    Latest,
    /// The newest messages older than this id.
    Before(u64),
    /// The oldest messages newer than this id.
    After(u64),
    /// This message and the ones nearest to it.
    Around(u64),
}

impl Page {
    /// The query for this page with at most `limit` messages, clamped to the
    /// 1 to 100 the specification allows.
    pub fn query(self, limit: u8) -> String {
        let limit = limit.clamp(1, MAX_PAGE);
        match self {
            Self::Latest => format!("?limit={limit}"),
            Self::Before(id) => format!("?before={id}&limit={limit}"),
            Self::After(id) => format!("?after={id}&limit={limit}"),
            Self::Around(id) => format!("?around={id}&limit={limit}"),
        }
    }
}

/// Calls one joined server's API. Every call fails with a [`CallError`]:
/// the server's refusal with its error code, a network failure, or a failed
/// sign-in when the session had lapsed.
#[derive(Debug, Clone)]
pub struct Api {
    keeper: Arc<SessionKeeper>,
}

#[expect(
    clippy::missing_errors_doc,
    reason = "every call fails the same ways, which `CallError` describes"
)]
impl Api {
    pub(crate) const fn new(keeper: Arc<SessionKeeper>) -> Self {
        Self { keeper }
    }

    /// `GET /me`: the signed-in member.
    pub async fn me(&self) -> Result<Member, CallError> {
        self.json(|token| Request::get(format!("{API_V1}/me")).with_token(token))
            .await
    }

    /// `GET /channels`, in display order.
    pub async fn channels(&self) -> Result<Vec<Channel>, CallError> {
        self.json(|token| Request::get(format!("{API_V1}/channels")).with_token(token))
            .await
    }

    /// `GET /members`.
    pub async fn members(&self) -> Result<Vec<Member>, CallError> {
        self.json(|token| Request::get(format!("{API_V1}/members")).with_token(token))
            .await
    }

    /// `GET /channels/{id}/messages`: one page, oldest first.
    pub async fn messages(
        &self,
        channel: u64,
        page: Page,
        limit: u8,
    ) -> Result<Vec<Message>, CallError> {
        let path = format!("{API_V1}/channels/{channel}/messages{}", page.query(limit));
        self.json(|token| Request::get(path.clone()).with_token(token))
            .await
    }

    /// `POST /channels/{id}/messages`.
    pub async fn send_message(
        &self,
        channel: u64,
        message: &SendMessage,
    ) -> Result<Message, CallError> {
        let path = format!("{API_V1}/channels/{channel}/messages");
        self.json(|token| {
            Request::new(Method::POST, path.clone())
                .with_token(token)
                .with_json(message)
        })
        .await
    }

    /// `PATCH /messages/{id}`: replaces the content of one's own message.
    pub async fn edit_message(&self, id: u64, content: &str) -> Result<Message, CallError> {
        let edit = EditMessage {
            content: content.to_owned(),
        };
        let path = format!("{API_V1}/messages/{id}");
        self.json(|token| {
            Request::new(Method::PATCH, path.clone())
                .with_token(token)
                .with_json(&edit)
        })
        .await
    }

    /// `DELETE /messages/{id}`.
    pub async fn delete_message(&self, id: u64) -> Result<(), CallError> {
        let path = format!("{API_V1}/messages/{id}");
        self.call(|token| Request::new(Method::DELETE, path.clone()).with_token(token))
            .await
            .map(drop)
    }

    async fn json<T: DeserializeOwned>(
        &self,
        request: impl for<'t> Fn(&'t SessionToken) -> Request<'t>,
    ) -> Result<T, CallError> {
        let (status, body) = self.call(request).await?;
        serde_json::from_slice(&body)
            .map_err(|_| CallError::Request(RequestError::Unexpected { status }))
    }

    /// Sends the request built by `request`, signing in again and sending it
    /// once more if the server says the session ended.
    async fn call(
        &self,
        request: impl for<'t> Fn(&'t SessionToken) -> Request<'t>,
    ) -> Result<(u16, Bytes), CallError> {
        let context = self.keeper.context();
        let origin = self.keeper.origin();
        let token = self.keeper.token().await?;
        match http::send(&context.network, origin, request(&token)).await {
            Err(error) if error.code() == Some(ErrorCode::Unauthorized) => {
                let token = self.keeper.renew(&token).await?;
                Ok(http::send(&context.network, origin, request(&token)).await?)
            }
            sent => Ok(sent?),
        }
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    proptest! {
        #[test]
        fn a_page_asks_for_one_to_a_hundred_messages(limit in any::<u8>(), id in any::<u64>()) {
            for page in [Page::Latest, Page::Before(id), Page::After(id), Page::Around(id)] {
                let query = page.query(limit);
                let asked: u8 = query.rsplit_once("limit=").unwrap().1.parse().unwrap();
                prop_assert!((1..=MAX_PAGE).contains(&asked));
                prop_assert_eq!(asked, limit.clamp(1, MAX_PAGE));
            }
        }
    }
}
