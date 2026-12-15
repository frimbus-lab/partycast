//! One realtime WebSocket (realtime.md §1): opened through the network gate,
//! greeted with `hello`, and read as text frames until it closes.

use futures_util::{SinkExt, StreamExt};
use partycast_identity::Origin;
use partycast_protocol::{API_V1, Cursor};
use serde::Serialize;
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{Error, Message};

use crate::servers::http::{RequestError, failure};
use crate::servers::link::authority;
use crate::servers::net::{Io, Network};
use crate::servers::session::SessionToken;

/// The largest frame accepted. A `ready` lists every member online, and an
/// event carries at most one message.
const MAX_FRAME_BYTES: usize = 4 * 1024 * 1024;

/// What the socket gave next.
#[derive(Debug)]
pub enum Incoming {
    Text(String),
    /// The connection ended, with the server's close code if it sent one.
    Closed(Option<u16>),
}

pub struct Socket {
    stream: WebSocketStream<Box<dyn Io>>,
}

impl std::fmt::Debug for Socket {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Socket")
    }
}

/// `hello`, written here rather than as the protocol's `ClientFrame`, whose
/// `Debug` would print the token.
#[derive(Serialize)]
#[serde(tag = "type", rename = "hello")]
struct Hello<'a> {
    token: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    resume: Option<&'a Cursor>,
}

impl Socket {
    /// Opens the realtime WebSocket of `origin` and sends `hello`.
    pub async fn open(
        network: &Network,
        origin: &Origin,
        token: &SessionToken,
        resume: Option<&Cursor>,
    ) -> Result<Self, RequestError> {
        let io = network.open(origin).await?;
        let scheme = if origin.as_str().starts_with("https://") {
            "wss"
        } else {
            "ws"
        };
        let url = format!("{scheme}://{}{API_V1}/realtime", authority(origin));
        let config = WebSocketConfig::default()
            .max_message_size(Some(MAX_FRAME_BYTES))
            .max_frame_size(Some(MAX_FRAME_BYTES));
        let (stream, _) = tokio_tungstenite::client_async_with_config(url, io, Some(config))
            .await
            .map_err(refusal)?;
        let mut socket = Self { stream };
        let hello = Hello {
            token: token.expose(),
            resume,
        };
        let text = serde_json::to_string(&hello).unwrap_or_default();
        socket
            .stream
            .send(Message::text(text))
            .await
            .map_err(RequestError::unreachable)?;
        Ok(socket)
    }

    /// The next text frame, or how the connection ended. Pings are answered
    /// as they are read.
    pub async fn next(&mut self) -> Incoming {
        loop {
            match self.stream.next().await {
                Some(Ok(Message::Text(text))) => return Incoming::Text(text.as_str().to_owned()),
                Some(Ok(Message::Close(frame))) => {
                    return Incoming::Closed(frame.map(|frame| u16::from(frame.code)));
                }
                Some(Ok(_)) => {}
                Some(Err(_)) | None => return Incoming::Closed(None),
            }
        }
    }

    /// Closes the connection politely; a failure here changes nothing.
    pub async fn close(mut self) {
        let _ = self.stream.close(None).await;
    }
}

/// Why the upgrade failed: an HTTP answer such as `429 rate_limited` with its
/// `Retry-After` (realtime.md §3), or the network.
fn refusal(error: Error) -> RequestError {
    match error {
        Error::Http(response) => {
            let body = response.body().as_deref().unwrap_or_default();
            failure(response.status(), response.headers(), body)
        }
        other => RequestError::unreachable(other),
    }
}
