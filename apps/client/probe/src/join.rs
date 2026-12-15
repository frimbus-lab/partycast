//! Joining the room a command was pointed at.

use std::time::{SystemTime, UNIX_EPOCH};

use livekit::prelude::{Room, RoomEvent};
use partycast_client_media::session::{Subscriptions, connect};
use tokio::sync::mpsc::UnboundedReceiver;

use crate::ProbeError;
use crate::cli::Connection;
use crate::system::host_name;

/// How long a self-signed token outlives the run: LiveKit renews the token of
/// a connected participant, so this only covers joining.
const TOKEN_MARGIN_SECONDS: u64 = 3600;

/// Joins as `command` for a run of `seconds`.
///
/// # Errors
/// When the token file is unusable or LiveKit cannot be joined.
pub async fn join(
    connection: &Connection,
    command: &str,
    seconds: u32,
    subscriptions: Subscriptions,
) -> Result<(Room, UnboundedReceiver<RoomEvent>), ProbeError> {
    let identity = connection.identity(command, &host_name(), std::process::id());
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    let token = connection.token(&identity, now + u64::from(seconds) + TOKEN_MARGIN_SECONDS)?;
    eprintln!(
        "joining {} in room {} as {identity}",
        connection.url, connection.room
    );
    Ok(connect(&connection.url, &token, subscriptions).await?)
}
