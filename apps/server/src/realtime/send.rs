//! Sending on a realtime connection: frames, events and the close frame.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{CloseFrame, Message as WsMessage, WebSocket};
use partycast_protocol::{ServerFrame, close};
use tokio::sync::broadcast::error::RecvError;
use tokio::time::timeout;

use super::access::Access;
use super::hub::Event;

/// A client that cannot take a frame for this long has stopped reading.
const SEND_TIMEOUT: Duration = Duration::from_secs(10);

/// Why a connection ends: the peer left, or the server closes it with a code.
pub type End = Option<(u16, &'static str)>;

/// Sends an event on if this connection may see it, then closes the
/// connection if the event removed its member or changed what they see.
pub async fn forward(
    socket: &mut WebSocket,
    access: &Access,
    event: Result<Arc<Event>, RecvError>,
) -> Result<(), End> {
    match event {
        Ok(event) => {
            if access.sees(&event) {
                send(socket, &access.tailor(&event.frame)).await?;
            }
            match access.closing(&event) {
                Some(code) => Err(Some((code, removal_reason(code)))),
                None => Ok(()),
            }
        }
        Err(RecvError::Lagged(_)) => Err(Some((close::LAGGING, "resume from your cursor"))),
        Err(RecvError::Closed) => Err(None),
    }
}

/// The close reason sent with a removal's close code.
pub(super) const fn removal_reason(code: u16) -> &'static str {
    match code {
        close::BANNED => "banned from this server",
        close::LEFT => "left this server",
        close::ACCESS_CHANGED => "what you may see changed; reconnect",
        close::DEVICE_REVOKED => "this device was signed out of this server",
        _ => "removed from this server",
    }
}

pub async fn send(socket: &mut WebSocket, frame: &ServerFrame) -> Result<(), End> {
    let text = serde_json::to_string(frame).map_err(|_| None)?;
    transmit(socket, WsMessage::Text(text.into())).await
}

/// Sends a message; failing or stalling means the peer is gone.
pub async fn transmit(socket: &mut WebSocket, message: WsMessage) -> Result<(), End> {
    match timeout(SEND_TIMEOUT, socket.send(message)).await {
        Ok(Ok(())) => Ok(()),
        _ => Err(None),
    }
}

pub async fn finish(mut socket: WebSocket, end: End) {
    if let Some((code, reason)) = end {
        let frame = CloseFrame {
            code,
            reason: reason.into(),
        };
        let _ = transmit(&mut socket, WsMessage::Close(Some(frame))).await;
    }
}
