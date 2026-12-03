//! One pairing slot: its two seats, the frames queued for each side, the
//! limits on what crosses, and how it ends.

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Instant;

use partycast_protocol::PairingEnd;
use tokio::sync::{mpsc, watch};

/// Frames forwarded in each direction, at most.
pub const MAX_FRAMES: u32 = 64;
/// The largest frame, in decoded bytes.
pub const MAX_FRAME: usize = 256 * 1024;
/// Bytes forwarded in both directions together, at most, decoded.
pub const MAX_TOTAL: usize = 2 * 1024 * 1024;

/// Which device a connection is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Host,
    Guest,
}

impl Side {
    const fn index(self) -> usize {
        match self {
            Self::Host => 0,
            Self::Guest => 1,
        }
    }

    const fn other(self) -> Self {
        match self {
            Self::Host => Self::Guest,
            Self::Guest => Self::Host,
        }
    }
}

/// What the relay passes to one side.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Relayed {
    /// To the host: the guest arrived.
    Peer,
    /// The other side's `data`, as it sent it.
    Data(String),
}

/// The end of a seat a connection took: what reaches it.
#[derive(Debug)]
pub struct Seat {
    pub side: Side,
    pub inbound: mpsc::UnboundedReceiver<Relayed>,
}

#[derive(Debug)]
pub struct Slot {
    member_id: u64,
    deadline: Instant,
    ended: watch::Sender<Option<PairingEnd>>,
    state: Mutex<State>,
}

#[derive(Debug)]
struct State {
    /// Per side: where frames for it are queued, and its receiving end until
    /// a connection takes the seat.
    queues: [mpsc::UnboundedSender<Relayed>; 2],
    unclaimed: [Option<mpsc::UnboundedReceiver<Relayed>>; 2],
    /// Frames each side sent.
    sent: [u32; 2],
    /// Bytes both sides sent.
    total: usize,
}

impl Slot {
    pub(super) fn new(member_id: u64, deadline: Instant) -> Self {
        let (to_host, host) = mpsc::unbounded_channel();
        let (to_guest, guest) = mpsc::unbounded_channel();
        let state = State {
            queues: [to_host, to_guest],
            unclaimed: [Some(host), Some(guest)],
            sent: [0; 2],
            total: 0,
        };
        Self {
            member_id,
            deadline,
            ended: watch::Sender::new(None),
            state: Mutex::new(state),
        }
    }

    /// The member who opened the slot.
    pub const fn member_id(&self) -> u64 {
        self.member_id
    }

    pub const fn deadline(&self) -> Instant {
        self.deadline
    }

    /// Takes the seat of `side`, or `None` when a connection has it already.
    /// A guest's arrival is queued for the host, who receives it when it
    /// connects if it has not yet.
    pub fn take(&self, side: Side) -> Option<Seat> {
        let mut state = self.lock();
        let inbound = state.unclaimed[side.index()].take()?;
        if side == Side::Guest {
            let _ = state.queues[Side::Host.index()].send(Relayed::Peer);
        }
        Some(Seat { side, inbound })
    }

    /// Queues `data`, of `bytes` decoded bytes, from `side` for the other
    /// side, or returns why the pairing must end.
    ///
    /// # Errors
    /// `TooLarge` when the frame or the pairing goes over the limits.
    pub fn forward(&self, side: Side, data: String, bytes: usize) -> Result<(), PairingEnd> {
        let mut state = self.lock();
        let sent = state.sent[side.index()];
        if bytes > MAX_FRAME || sent >= MAX_FRAMES || state.total + bytes > MAX_TOTAL {
            return Err(PairingEnd::TooLarge);
        }
        state.sent[side.index()] = sent + 1;
        state.total += bytes;
        let _ = state.queues[side.other().index()].send(Relayed::Data(data));
        Ok(())
    }

    /// Tells both sides the pairing ended. The first reason stays.
    pub(super) fn end(&self, reason: PairingEnd) {
        self.ended.send_if_modified(|ended| {
            let first = ended.is_none();
            if first {
                *ended = Some(reason);
            }
            first
        });
    }

    /// Changes to `Some` when the pairing ends.
    pub fn ended(&self) -> watch::Receiver<Option<PairingEnd>> {
        self.ended.subscribe()
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
