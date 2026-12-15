//! The task behind a [`super::Realtime`]: connect, read, and decide after
//! each connection whether to resume, sign in again, or stop.

use std::sync::Arc;
use std::time::{Duration, SystemTime};

use partycast_protocol::{Cursor, ServerFrame, close};
use serde::Deserialize;
use tokio::sync::{mpsc, watch};

use super::backoff::{jitter, wait_before};
use super::socket::{Incoming, Socket};
use super::{ConnectionState, OfflineReason};
use crate::servers::error::SignInError;
use crate::servers::http::RequestError;
use crate::servers::session::{SessionKeeper, SessionToken};

/// An attempt that has not reached `ready` by then has failed. It only ends
/// an attempt that hangs, so it uses the runtime's timer.
pub const READY_TIMEOUT: Duration = Duration::from_secs(15);
/// A connection that stays up this long is stable: only then do the backoff
/// and the count of protocol closes start over, so a server that accepts and
/// then drops connections at once still meets growing delays.
pub const STABLE_AFTER: Duration = Duration::from_secs(30);
/// Closes for invalid frames, without a stable connection between them,
/// before the client stops.
pub const MAX_PROTOCOL_CLOSES: u32 = 3;

pub(super) struct Task {
    keeper: Arc<SessionKeeper>,
    state: watch::Sender<ConnectionState>,
    events: mpsc::Sender<ServerFrame>,
    /// The newest event processed, sent as `resume`.
    cursor: Option<Cursor>,
    attempt: u32,
    rejected_tokens: u32,
    protocol_closes: u32,
}

/// How one connection, or the attempt at one, ended.
enum Outcome {
    SignIn(SignInError),
    /// The WebSocket could not be opened.
    Refused(RequestError),
    /// No connection reached `ready`, and the server said nothing.
    Unreachable,
    Closed {
        code: Option<u16>,
        token: SessionToken,
        live_since: Option<SystemTime>,
    },
    /// Nobody reads the events any more.
    Abandoned,
}

enum Next {
    /// Try again after the backoff, and at least as long as the server asked.
    Retry(Option<Duration>),
    Renew(SessionToken),
    Stop(OfflineReason),
    Abandon,
}

/// How a handshake that did not reach `ready` ended.
enum Failed {
    Refused(RequestError),
    Closed(Option<u16>),
}

/// The `seq` every event carries.
#[derive(Deserialize)]
struct Numbered {
    seq: Option<u64>,
}

impl Task {
    pub(super) fn new(
        keeper: Arc<SessionKeeper>,
        state: watch::Sender<ConnectionState>,
        events: mpsc::Sender<ServerFrame>,
    ) -> Self {
        Self {
            keeper,
            state,
            events,
            cursor: None,
            attempt: 0,
            rejected_tokens: 0,
            protocol_closes: 0,
        }
    }

    pub(super) async fn run(mut self) {
        let mut renew = None;
        loop {
            let outcome = self.connect(renew.take()).await;
            match self.next(outcome) {
                Next::Retry(at_least) => self.back_off(at_least).await,
                Next::Renew(token) => {
                    self.resuming(None);
                    renew = Some(token);
                }
                Next::Stop(reason) => {
                    self.state.send_replace(ConnectionState::Offline(reason));
                    return;
                }
                Next::Abandon => return,
            }
        }
    }

    /// One connection, from the token to its end.
    async fn connect(&mut self, renew: Option<SessionToken>) -> Outcome {
        let token = match renew {
            Some(rejected) => self.keeper.renew(&rejected).await,
            None => self.keeper.token().await,
        };
        let token = match token {
            Ok(token) => token,
            Err(error) => return Outcome::SignIn(error),
        };
        let ready = tokio::time::timeout(READY_TIMEOUT, self.handshake(&token)).await;
        match ready {
            Ok(Ok(socket)) => self.read(socket, token).await,
            Ok(Err(Failed::Refused(error))) => Outcome::Refused(error),
            Ok(Err(Failed::Closed(code))) => Outcome::Closed {
                code,
                token,
                live_since: None,
            },
            Err(_) => Outcome::Unreachable,
        }
    }

    /// Opens a socket and reads until `ready`, which it applies and hands on.
    /// Fails with the close code if the connection ends first.
    async fn handshake(&mut self, token: &SessionToken) -> Result<Socket, Failed> {
        let keeper = Arc::clone(&self.keeper);
        let network = &keeper.context().network;
        let mut socket = Socket::open(network, keeper.origin(), token, self.cursor.as_ref())
            .await
            .map_err(Failed::Refused)?;
        loop {
            match socket.next().await {
                Incoming::Text(text) => {
                    if let Ok(frame @ ServerFrame::Ready { .. }) = serde_json::from_str(&text) {
                        self.ready(&frame);
                        let sent = self.events.send(frame).await;
                        sent.map_err(|_| Failed::Closed(None))?;
                        return Ok(socket);
                    }
                }
                Incoming::Closed(code) => return Err(Failed::Closed(code)),
            }
        }
    }

    /// Takes `ready`'s cursor unless the stream resumed where this one was.
    fn ready(&mut self, frame: &ServerFrame) {
        let ServerFrame::Ready {
            member,
            cursor,
            resumed,
            ..
        } = frame
        else {
            return;
        };
        let same_epoch = self
            .cursor
            .as_ref()
            .is_some_and(|c| c.epoch == cursor.epoch);
        if !(*resumed && same_epoch) {
            self.cursor = Some(cursor.clone());
        }
        self.rejected_tokens = 0;
        self.keeper.set_member(member.clone());
        self.state.send_replace(ConnectionState::Live);
    }

    /// Hands on each new event until the connection ends.
    async fn read(&mut self, mut socket: Socket, token: SessionToken) -> Outcome {
        let live_since = Some(self.keeper.context().clock.now());
        loop {
            match socket.next().await {
                Incoming::Text(text) => {
                    let Some(frame) = self.receive(&text) else {
                        continue;
                    };
                    if self.events.send(frame).await.is_err() {
                        socket.close().await;
                        return Outcome::Abandoned;
                    }
                }
                Incoming::Closed(code) => {
                    return Outcome::Closed {
                        code,
                        token,
                        live_since,
                    };
                }
            }
        }
    }

    /// The event in `text` if it is new, advancing the cursor past it. Events
    /// at or before the cursor were already handed on, and are dropped.
    fn receive(&mut self, text: &str) -> Option<ServerFrame> {
        let seq = serde_json::from_str::<Numbered>(text).ok()?.seq?;
        let cursor = self.cursor.as_mut()?;
        if seq <= cursor.seq {
            return None;
        }
        let frame: ServerFrame = serde_json::from_str(text).ok()?;
        cursor.seq = seq;
        // A frame type this client does not know is processed by ignoring it.
        (frame != ServerFrame::Unknown).then_some(frame)
    }

    fn next(&mut self, outcome: Outcome) -> Next {
        match outcome {
            Outcome::Abandoned => Next::Abandon,
            Outcome::SignIn(error) if error.is_transient() => Next::Retry(error.retry_after()),
            Outcome::SignIn(error) => Next::Stop(OfflineReason::SignInRefused(error)),
            Outcome::Refused(error) => Next::Retry(error.retry_after()),
            Outcome::Unreachable => Next::Retry(None),
            Outcome::Closed {
                code,
                token,
                live_since,
            } => {
                self.settle(live_since);
                self.after_close(code, token)
            }
        }
    }

    /// Starts the backoff over after a stable connection.
    fn settle(&mut self, live_since: Option<SystemTime>) {
        let now = self.keeper.context().clock.now();
        let stable = live_since
            .and_then(|since| now.duration_since(since).ok())
            .is_some_and(|lived| lived >= STABLE_AFTER);
        if stable {
            self.attempt = 0;
            self.protocol_closes = 0;
        }
    }

    /// What a close code asks for (realtime.md §3).
    fn after_close(&mut self, code: Option<u16>, token: SessionToken) -> Next {
        if code == Some(close::UNAUTHORIZED) {
            self.rejected_tokens += 1;
        } else {
            self.rejected_tokens = 0;
        }
        if let Some(reason) = code.and_then(stop_reason) {
            return Next::Stop(reason);
        }
        match code {
            Some(close::UNAUTHORIZED) if self.rejected_tokens > 1 => {
                Next::Stop(OfflineReason::SessionRejected)
            }
            Some(close::UNAUTHORIZED) => Next::Renew(token),
            Some(close::PROTOCOL) => {
                self.protocol_closes += 1;
                if self.protocol_closes >= MAX_PROTOCOL_CLOSES {
                    Next::Stop(OfflineReason::ProtocolError)
                } else {
                    Next::Retry(None)
                }
            }
            // 4002 (fell behind), 4008 (access changed), 1001 and network
            // failures: resume from the cursor, after a backoff.
            _ => Next::Retry(None),
        }
    }

    /// Waits before the next attempt, saying when it will start.
    async fn back_off(&mut self, at_least: Option<Duration>) {
        let clock = Arc::clone(&self.keeper.context().clock);
        let delay = wait_before(self.attempt, jitter(), at_least);
        self.attempt = self.attempt.saturating_add(1);
        // The wait starts now, so the deadline said below is already set.
        let wait = clock.sleep(delay);
        self.resuming(Some(clock.now() + delay));
        wait.await;
        self.resuming(None);
    }

    fn resuming(&self, retry_at: Option<SystemTime>) {
        self.state.send_replace(ConnectionState::Resuming {
            attempt: self.attempt,
            retry_at,
        });
    }
}

/// The close codes after which reconnecting is pointless.
fn stop_reason(code: u16) -> Option<OfflineReason> {
    match code {
        close::TOO_MANY_CONNECTIONS => Some(OfflineReason::TooManyConnections),
        close::KICKED => Some(OfflineReason::Kicked),
        close::BANNED => Some(OfflineReason::Banned),
        close::LEFT => Some(OfflineReason::Left),
        close::DEVICE_REVOKED => Some(OfflineReason::DeviceRevoked),
        _ => None,
    }
}
