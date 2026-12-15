//! Joining a LiveKit room.

use livekit::prelude::{Room, RoomEvent, RoomOptions};
use tokio::sync::mpsc::UnboundedReceiver;

use crate::MediaError;
use crate::token::AccessToken;

/// Whether the room subscribes to every track by itself, or only to those
/// asked for. The app asks: viewers choose the streams they watch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Subscriptions {
    Automatic,
    OnRequest,
}

/// Joins the room `token` admits to, at `url` (`ws://` or `wss://`).
///
/// Dynacast and adaptive streaming stay off: a share has one layer, and a
/// share with no viewer keeps encoding, so it can be measured alone.
///
/// # Errors
/// [`MediaError::Room`] when LiveKit refuses or cannot be reached.
pub async fn connect(
    url: &str,
    token: &AccessToken,
    subscriptions: Subscriptions,
) -> Result<(Room, UnboundedReceiver<RoomEvent>), MediaError> {
    let mut options = RoomOptions::default();
    options.auto_subscribe = subscriptions == Subscriptions::Automatic;
    options.dynacast = false;
    options.adaptive_stream = false;
    Ok(Room::connect(url, token.expose(), options).await?)
}
