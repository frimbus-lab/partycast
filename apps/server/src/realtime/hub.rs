//! Fans events out to every connected client, numbers them, and keeps the
//! recent ones so a client that reconnects can resume without refetching.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use partycast_protocol::{Cursor, ServerFrame};
use tokio::sync::{broadcast, watch};

use crate::token;

/// Events kept for resuming. At a busy community's pace this covers minutes
/// of disconnection; beyond that, clients refetch over HTTP.
const REPLAY: usize = 4096;
/// Events a slow client may fall behind before it is disconnected.
const BACKLOG: usize = 1024;
/// Connections one member may hold: a few devices, each with a few windows.
pub const MAX_CONNECTIONS: usize = 8;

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
    /// Members with at least one connection, this one included.
    pub online: Vec<u64>,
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
    connections: HashMap<u64, usize>,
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
    /// Returns `None` when the member already has [`MAX_CONNECTIONS`].
    pub fn connect(&self, member_id: u64, cursor: Option<&Cursor>) -> Option<Subscription> {
        let mut state = self.lock();
        let count = state.connections.entry(member_id).or_default();
        if *count >= MAX_CONNECTIONS {
            return None;
        }
        *count += 1;
        if *count == 1 {
            self.publish_locked(&mut state, None, true, |seq| presence(seq, member_id, true));
        }
        // Subscribing and copying the replay under the lock means no event
        // is both replayed and received, and none falls in between.
        let receiver = self.sender.subscribe();
        let (replay, resumed) = state.replay_after(&self.epoch, cursor, member_id);
        let mut online: Vec<u64> = state.connections.keys().copied().collect();
        online.sort_unstable();
        let cursor = Cursor {
            epoch: self.epoch.clone(),
            seq: state.seq,
        };
        Some(Subscription {
            receiver,
            replay,
            resumed,
            cursor,
            online,
        })
    }

    /// Unregisters a connection; the member's last one announces it offline.
    pub fn disconnect(&self, member_id: u64) {
        let mut state = self.lock();
        let Some(count) = state.connections.get_mut(&member_id) else {
            return;
        };
        *count -= 1;
        if *count == 0 {
            state.connections.remove(&member_id);
            self.publish_locked(&mut state, None, true, |seq| {
                presence(seq, member_id, false)
            });
        }
    }

    /// Open connections, across all members.
    pub fn connections(&self) -> usize {
        self.lock().connections.values().sum()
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

const fn presence(seq: u64, member_id: u64, online: bool) -> ServerFrame {
    ServerFrame::Presence {
        seq,
        member_id,
        online,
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
mod tests {
    use super::*;

    fn deleted(seq: u64) -> ServerFrame {
        ServerFrame::ChannelDeleted { seq, channel_id: 1 }
    }

    fn at(hub: &Hub, seq: u64) -> Cursor {
        Cursor {
            epoch: hub.epoch.clone(),
            seq,
        }
    }

    #[test]
    fn a_resuming_client_gets_exactly_what_it_missed() {
        let hub = Hub::default();
        hub.broadcast(deleted);
        hub.notify(9, deleted);
        hub.flash(deleted);
        hub.broadcast(deleted);
        let subscription = hub.connect(1, Some(&at(&hub, 1))).unwrap();
        assert!(subscription.resumed);
        let seqs: Vec<u64> = subscription.replay.iter().map(|e| e.seq).collect();
        assert_eq!(seqs, [4, 5], "skips others' and unreplayable events");
        assert_eq!(subscription.cursor.seq, 5);
    }

    #[test]
    fn resuming_from_too_long_ago_another_run_or_the_future_fails() {
        let hub = Hub::default();
        for _ in 0..REPLAY {
            hub.broadcast(deleted);
        }
        // Each first connection publishes a presence event, moving the buffer on.
        let kept = hub.connect(1, Some(&at(&hub, 1))).unwrap();
        assert!(kept.resumed, "events 2 onwards are kept");
        let dropped = hub.connect(2, Some(&at(&hub, 1))).unwrap();
        assert!(!dropped.resumed, "event 2 was dropped");
        let previous_run = Cursor {
            epoch: "previous run".into(),
            seq: 4000,
        };
        assert!(!hub.connect(3, Some(&previous_run)).unwrap().resumed);
        assert!(!hub.connect(4, Some(&at(&hub, 1_000_000))).unwrap().resumed);
        assert!(!hub.connect(5, None).unwrap().resumed);
    }

    #[test]
    fn presence_follows_the_first_and_last_connection() {
        let hub = Hub::default();
        let mut watcher = hub.connect(1, None).unwrap().receiver;
        let mut next = || watcher.try_recv().ok().map(|event| event.frame.clone());
        assert_eq!(next(), None, "subscribed after its own presence");
        hub.connect(2, None);
        assert_eq!(next(), Some(presence(2, 2, true)));
        hub.connect(2, None);
        hub.disconnect(2);
        assert_eq!(next(), None, "member 2 is still connected once");
        hub.disconnect(2);
        assert_eq!(next(), Some(presence(3, 2, false)));
        assert_eq!(hub.connections(), 1);
    }

    #[test]
    fn connections_per_member_are_capped() {
        let hub = Hub::default();
        for _ in 0..MAX_CONNECTIONS {
            assert!(hub.connect(1, None).is_some());
        }
        assert!(hub.connect(1, None).is_none());
        hub.disconnect(1);
        assert!(hub.connect(1, None).is_some());
    }
}
