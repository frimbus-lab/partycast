//! Fans events out to every connected client, numbers them, and keeps the
//! recent ones so a client that reconnects can resume without refetching.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use partycast_protocol::{ClientStatus, Cursor, MemberPresence, PresenceStatus, ServerFrame};
use tokio::sync::{broadcast, watch};

use super::presence::Presences;
use crate::token;

/// Events kept for resuming. At a busy community's pace this covers minutes
/// of disconnection; beyond that, clients refetch over HTTP.
const REPLAY: usize = 4096;
/// Events a slow client may fall behind before it is disconnected.
const BACKLOG: usize = 1024;

/// One numbered event and who may see it.
#[derive(Debug)]
pub struct Event {
    pub seq: u64,
    /// `None`: everyone. `Some(id)`: only that member's connections.
    pub audience: Option<u64>,
    pub frame: ServerFrame,
}

impl Event {
    pub fn is_for(&self, member_id: u64) -> bool {
        self.audience.is_none_or(|id| id == member_id)
    }
}

/// What a new connection starts from.
#[derive(Debug)]
pub struct Subscription {
    pub receiver: broadcast::Receiver<Arc<Event>>,
    /// Missed events to send first, oldest first.
    pub replay: Vec<Arc<Event>>,
    /// Whether every event after the client's cursor is in `replay`.
    pub resumed: bool,
    /// The newest event before this connection.
    pub cursor: Cursor,
    /// Members with at least one connection, this one included, with their
    /// statuses.
    pub presences: Vec<MemberPresence>,
    /// Identifies this connection to [`Hub::report`] and [`Hub::disconnect`].
    pub connection: u64,
}

#[derive(Debug)]
pub struct Hub {
    /// Random per run, so a cursor from before a restart never resumes.
    epoch: String,
    sender: broadcast::Sender<Arc<Event>>,
    state: Mutex<State>,
    closing: watch::Sender<bool>,
}

#[derive(Debug, Default)]
struct State {
    seq: u64,
    recent: VecDeque<Arc<Event>>,
    presences: Presences,
}

impl Default for Hub {
    fn default() -> Self {
        Self {
            epoch: token::generate::<12>().unwrap_or_else(|_| startup_time()),
            sender: broadcast::channel(BACKLOG).0,
            state: Mutex::default(),
            closing: watch::Sender::new(false),
        }
    }
}

impl Hub {
    /// Sends an event to everyone.
    pub fn broadcast(&self, frame: impl FnOnce(u64) -> ServerFrame) {
        self.publish(None, true, frame);
    }

    /// Sends an event to one member's connections only.
    pub fn notify(&self, member_id: u64, frame: impl FnOnce(u64) -> ServerFrame) {
        self.publish(Some(member_id), true, frame);
    }

    /// Sends an event that is not replayed on resume, such as typing.
    pub fn flash(&self, frame: impl FnOnce(u64) -> ServerFrame) {
        self.publish(None, false, frame);
    }

    fn publish(
        &self,
        audience: Option<u64>,
        replayable: bool,
        frame: impl FnOnce(u64) -> ServerFrame,
    ) {
        let mut state = self.lock();
        self.publish_locked(&mut state, audience, replayable, frame);
    }

    /// Numbers and sends an event. Callers hold the lock, so `seq` order is
    /// delivery order and matches the order of the changes behind it.
    fn publish_locked(
        &self,
        state: &mut State,
        audience: Option<u64>,
        replayable: bool,
        frame: impl FnOnce(u64) -> ServerFrame,
    ) {
        state.seq += 1;
        let seq = state.seq;
        let event = Arc::new(Event {
            seq,
            audience,
            frame: frame(seq),
        });
        if replayable {
            if state.recent.len() == REPLAY {
                state.recent.pop_front();
            }
            state.recent.push_back(Arc::clone(&event));
        }
        // Fails only when nobody is connected, which is fine.
        let _ = self.sender.send(event);
    }

    /// Registers a connection of `member_id`, resuming after `cursor` if the
    /// events since then are still kept, and announces the member online.
    /// Returns `None` when the member already has
    /// [`MAX_CONNECTIONS`](super::presence::MAX_CONNECTIONS).
    pub fn connect(&self, member_id: u64, cursor: Option<&Cursor>) -> Option<Subscription> {
        let mut state = self.lock();
        let (connection, changed) = state.presences.connect(member_id)?;
        self.announce(&mut state, member_id, changed);
        // Subscribing and copying the replay under the lock means no event
        // is both replayed and received, and none falls in between.
        let receiver = self.sender.subscribe();
        let (replay, resumed) = state.replay_after(&self.epoch, cursor, member_id);
        let cursor = Cursor {
            epoch: self.epoch.clone(),
            seq: state.seq,
        };
        Some(Subscription {
            receiver,
            replay,
            resumed,
            cursor,
            presences: state.presences.snapshot(),
            connection,
        })
    }

    /// Records the status a connection reports, announcing the member's new
    /// status if it changed.
    pub fn report(&self, member_id: u64, connection: u64, status: ClientStatus) {
        let mut state = self.lock();
        let changed = state.presences.report(member_id, connection, status);
        self.announce(&mut state, member_id, changed);
    }

    /// Unregisters a connection; the member's status may change with it, to
    /// `offline` after the last one.
    pub fn disconnect(&self, member_id: u64, connection: u64) {
        let mut state = self.lock();
        let changed = state.presences.disconnect(member_id, connection);
        self.announce(&mut state, member_id, changed);
    }

    /// Publishes a member's new status, if it `changed`.
    fn announce(&self, state: &mut State, member_id: u64, changed: Option<PresenceStatus>) {
        if let Some(status) = changed {
            self.publish_locked(state, None, true, |seq| presence(seq, member_id, status));
        }
    }

    /// Open connections, across all members.
    pub fn connections(&self) -> usize {
        self.lock().presences.connections()
    }

    /// Tells every connection to close, so the server can stop.
    pub fn shut_down(&self) {
        self.closing.send_replace(true);
    }

    /// Changes to `true` once [`Hub::shut_down`] has been called.
    pub fn closing(&self) -> watch::Receiver<bool> {
        self.closing.subscribe()
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// An epoch for when the system has no randomness: unique per run unless two
/// runs start in the same nanosecond.
fn startup_time() -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    format!("t{}", now.unwrap_or_default().as_nanos())
}

/// A presence event. `online` keeps clients that predate `status` correct:
/// to them an idle member is online.
fn presence(seq: u64, member_id: u64, status: PresenceStatus) -> ServerFrame {
    ServerFrame::Presence {
        seq,
        member_id,
        online: status != PresenceStatus::Offline,
        status: Some(status),
    }
}

impl State {
    fn replay_after(
        &self,
        epoch: &str,
        cursor: Option<&Cursor>,
        member_id: u64,
    ) -> (Vec<Arc<Event>>, bool) {
        let Some(after) = cursor
            .filter(|cursor| cursor.epoch == epoch)
            .map(|cursor| cursor.seq)
        else {
            return (Vec::new(), false);
        };
        let oldest = self.recent.front().map_or(self.seq + 1, |event| event.seq);
        // Resumable when nothing after `after` was dropped from the buffer.
        if after > self.seq || after + 1 < oldest {
            return (Vec::new(), false);
        }
        let replay = self
            .recent
            .iter()
            .filter(|event| event.seq > after && event.is_for(member_id))
            .cloned()
            .collect();
        (replay, true)
    }
}

#[cfg(test)]
mod tests;
