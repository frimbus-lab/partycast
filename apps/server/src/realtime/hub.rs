//! Fans events out to every connected client, numbers them, and keeps the
//! recent ones so a client that reconnects can resume without refetching.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use partycast_protocol::{
    ClientStatus, Cursor, MemberPresence, PresenceStatus, ServerFrame, VoiceState,
};
use tokio::sync::{broadcast, watch};

use super::presence::Presences;
use crate::token;
use crate::voice::state::{Action, Change, Update, VoiceStates};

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
    /// `Some(id)`: only the connections signed in with that key, of the
    /// member in `audience`.
    pub key: Option<u64>,
    pub frame: ServerFrame,
    /// Connections that close once they have passed the event on.
    pub closes: Option<Closes>,
    /// For `recoveryUpdated`: the key ids whose connections receive
    /// `pending.approvable` as `true`.
    pub approvers: Vec<u64>,
}

/// Whose connections an event closes, and with which close code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Closes {
    /// Every connection of a member.
    Member(u64, u16),
    /// The connections signed in with one key, by its id.
    Key(u64, u16),
}

impl Event {
    pub fn is_for(&self, member_id: u64) -> bool {
        self.audience.is_none_or(|id| id == member_id)
    }

    /// The close code that ends a connection of `member_id`, signed in with
    /// key `key_id`, after this event.
    pub fn closing(&self, member_id: u64, key_id: u64) -> Option<u16> {
        match self.closes? {
            Closes::Member(closed, code) => (closed == member_id).then_some(code),
            Closes::Key(closed, code) => (closed == key_id).then_some(code),
        }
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
    /// Everyone in voice, when the server offers voice.
    pub voice: Option<Vec<VoiceState>>,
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
    /// Whether the server offers voice, so `ready` lists voice states.
    voice: bool,
}

#[derive(Debug, Default)]
struct State {
    seq: u64,
    recent: VecDeque<Arc<Event>>,
    presences: Presences,
    voice: VoiceStates,
    /// Resume floors (ADR 0024): the oldest cursor a member may resume from,
    /// the one just after the event that changed what they may see; from any
    /// cursor before it, the member refetches.
    floors: HashMap<u64, u64>,
    /// The same, for every new member, after the welcome channel changed.
    new_member_floor: u64,
}

impl Default for Hub {
    fn default() -> Self {
        Self::new(false)
    }
}

impl Hub {
    /// A hub for a server that offers voice or not.
    pub fn new(voice: bool) -> Self {
        Self {
            epoch: token::generate::<12>().unwrap_or_else(|_| startup_time()),
            sender: broadcast::channel(BACKLOG).0,
            state: Mutex::default(),
            closing: watch::Sender::new(false),
            voice,
        }
    }

    /// Reads voice state without changing it.
    pub fn with_voice<T>(&self, read: impl FnOnce(&VoiceStates) -> T) -> T {
        read(&self.lock().voice)
    }

    /// Changes voice state and announces each change, in the order made.
    /// Returns what LiveKit is to be asked to do.
    pub fn voice(&self, change: impl FnOnce(&mut VoiceStates) -> Update) -> Vec<Action> {
        let mut state = self.lock();
        let update = change(&mut state.voice);
        for change in update.changes {
            self.publish_locked(&mut state, None, true, |seq| voice_frame(seq, change));
        }
        update.actions
    }

    /// Sends an event to everyone.
    pub fn broadcast(&self, frame: impl FnOnce(u64) -> ServerFrame) {
        self.publish(None, true, frame);
    }

    /// Tells everyone a member was removed, then closes that member's
    /// connections with `code` (`KICKED` or `BANNED`).
    pub fn remove_member(&self, member_id: u64, code: u16) {
        let mut state = self.lock();
        let frame = |seq| ServerFrame::MemberRemoved { seq, member_id };
        let closes = Closes::Member(member_id, code);
        self.publish_event(&mut state, (None, Some(closes)), true, frame);
    }

    /// Announces a change of the welcome channel: every new member's view
    /// changes, so none of them resumes from before it.
    pub fn welcome_changed(&self, frame: impl FnOnce(u64) -> ServerFrame) {
        let mut state = self.lock();
        self.publish_locked(&mut state, None, true, frame);
        state.new_member_floor = state.seq + 1;
    }

    /// Records that what `member_id` may see changed with the latest event,
    /// such as their approval: they do not resume from before it.
    pub fn access_changed(&self, member_id: u64) {
        let mut state = self.lock();
        let after = state.seq + 1;
        state.floors.insert(member_id, after);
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
        self.publish_event(state, (audience, None), replayable, frame);
    }

    /// [`Hub::publish_locked`], with the connections it closes.
    fn publish_event(
        &self,
        state: &mut State,
        (audience, closes): (Option<u64>, Option<Closes>),
        replayable: bool,
        frame: impl FnOnce(u64) -> ServerFrame,
    ) {
        state.seq += 1;
        let seq = state.seq;
        let event = Event {
            seq,
            audience,
            key: None,
            frame: frame(seq),
            closes,
            approvers: Vec::new(),
        };
        self.send(state, event, replayable);
    }

    /// Sends a numbered event, keeping it for resuming if `replayable`.
    fn send(&self, state: &mut State, event: Event, replayable: bool) {
        let event = Arc::new(event);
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
    /// A new member's connection gets no voice states, and resumes only from
    /// after the last change of the welcome channel.
    pub fn connect(
        &self,
        member_id: u64,
        cursor: Option<&Cursor>,
        new_member: bool,
    ) -> Option<Subscription> {
        let mut state = self.lock();
        let (connection, changed) = state.presences.connect(member_id)?;
        self.announce(&mut state, member_id, changed);
        // Subscribing and copying the replay under the lock means no event
        // is both replayed and received, and none falls in between.
        let receiver = self.sender.subscribe();
        let floor = state.floor(member_id, new_member);
        let cursor = cursor.filter(|cursor| cursor.seq >= floor);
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
            voice: (self.voice && !new_member).then(|| state.voice.snapshot()),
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

fn voice_frame(seq: u64, change: Change) -> ServerFrame {
    match change {
        Change::Joined(voice_state) => ServerFrame::VoiceJoined { seq, voice_state },
        Change::Updated(voice_state) => ServerFrame::VoiceUpdated { seq, voice_state },
        Change::Left {
            member_id,
            channel_id,
        } => ServerFrame::VoiceLeft {
            seq,
            member_id,
            channel_id,
        },
    }
}

impl State {
    /// The oldest cursor `member_id` may resume from.
    fn floor(&self, member_id: u64, new_member: bool) -> u64 {
        let own = self.floors.get(&member_id).copied().unwrap_or(0);
        if new_member {
            own.max(self.new_member_floor)
        } else {
            own
        }
    }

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

mod devices;
#[cfg(test)]
mod tests;
