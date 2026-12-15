//! The realtime connection of one joined server (realtime.md): events in
//! order and once each, resumed from the last one processed after a drop,
//! with backoff between attempts, and a small state a UI can show.

mod backoff;
mod socket;
mod task;

use std::sync::Arc;
use std::time::SystemTime;

use partycast_protocol::ServerFrame;
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;

pub use backoff::{BACKOFF_BASE, BACKOFF_CAP, BACKOFF_FLOOR, backoff_delay};

use super::error::SignInError;
use super::session::SessionKeeper;

/// Events waiting to be read. When it is full the connection stops reading
/// until they are, and the server eventually drops it, to be resumed.
const EVENT_BUFFER: usize = 1024;

/// What the connection is doing.
#[derive(Debug, Clone)]
pub enum ConnectionState {
    /// The first attempt is under way.
    Connecting,
    /// Connected: events arrive as they happen.
    Live,
    /// The connection was lost or could not be made, and the client tries
    /// again. `retry_at` is when the next attempt starts; absent while one
    /// is under way.
    Resuming {
        attempt: u32,
        retry_at: Option<SystemTime>,
    },
    /// The client stopped trying, for a reason the person must act on.
    Offline(OfflineReason),
}

/// Why the client stopped trying to connect.
#[derive(Debug, Clone, thiserror::Error)]
pub enum OfflineReason {
    /// Signing in again was refused for a reason waiting will not change.
    #[error("signing in again failed: {0}")]
    SignInRefused(SignInError),
    /// A fresh session was rejected too (4001 twice).
    #[error("the server ended this device's session")]
    SessionRejected,
    /// The member has 8 connections open (4004).
    #[error("too many connections are open for this member")]
    TooManyConnections,
    /// 4005: joining again needs an invitation.
    #[error("the member was kicked")]
    Kicked,
    /// 4006.
    #[error("the member was banned")]
    Banned,
    /// 4007, possibly from another device.
    #[error("the member left the server")]
    Left,
    /// 4009: the device was signed out of its member.
    #[error("this device was signed out")]
    DeviceRevoked,
    /// The server closed several connections in a row for invalid frames.
    #[error("the server refused this client's frames")]
    ProtocolError,
}

/// A running realtime connection. Dropping it closes the connection.
#[derive(Debug)]
pub struct Realtime {
    state: watch::Receiver<ConnectionState>,
    events: mpsc::Receiver<ServerFrame>,
    task: JoinHandle<()>,
}

impl Realtime {
    /// Starts connecting. Must be called inside a tokio runtime.
    pub(crate) fn start(keeper: Arc<SessionKeeper>) -> Self {
        let (state_sender, state) = watch::channel(ConnectionState::Connecting);
        let (event_sender, events) = mpsc::channel(EVENT_BUFFER);
        let task = tokio::spawn(task::Task::new(keeper, state_sender, event_sender).run());
        Self {
            state,
            events,
            task,
        }
    }

    /// The state now.
    pub fn state(&self) -> ConnectionState {
        self.state.borrow().clone()
    }

    /// The state, to watch for changes.
    pub fn states(&self) -> watch::Receiver<ConnectionState> {
        self.state.clone()
    }

    /// The next frame: `ready` after each connection, then the events after
    /// it, in order, each once. A `ready` whose `resumed` is false means
    /// events were missed: refetch what is shown over HTTP. `None` once the
    /// connection is offline and every frame has been read.
    pub async fn next(&mut self) -> Option<ServerFrame> {
        self.events.recv().await
    }

    /// Closes the connection.
    pub fn close(self) {
        drop(self);
    }
}

impl Drop for Realtime {
    fn drop(&mut self) {
        self.task.abort();
    }
}
