//! The pairing relay (ADR 0030, joining §6): a member opens a slot, and two
//! devices meet in it, a host and a guest, to exchange frames the relay
//! forwards without reading. Slots live in memory for 10 minutes; a restart
//! ends them, which only means pairing again.
//!
//! Time comes from a [`Clock`], so tests move it instead of sleeping.
//! [`Relay::sweep`] ends the slots whose time is over; `serve` runs it every
//! second.

mod slot;
mod socket;

use std::collections::HashMap;
use std::fmt::Debug;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use partycast_identity::PairingSlot;
use partycast_protocol::PairingEnd;

pub use slot::{Side, Slot};
pub use socket::routes;

use crate::token;

/// How long a slot lives from its creation.
pub const LIFETIME: Duration = Duration::from_mins(10);

/// Where the relay reads the time.
pub trait Clock: Debug + Send + Sync {
    fn now(&self) -> Instant;
}

/// The system's monotonic clock.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Instant {
        Instant::now()
    }
}

/// A clock that moves only when told, for tests.
#[derive(Debug)]
pub struct ManualClock(Mutex<Instant>);

impl Default for ManualClock {
    fn default() -> Self {
        Self(Mutex::new(Instant::now()))
    }
}

impl ManualClock {
    /// Moves the clock `by` forward.
    pub fn advance(&self, by: Duration) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) += by;
    }
}

impl Clock for ManualClock {
    fn now(&self) -> Instant {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// The open slots, at most one per member.
#[derive(Debug)]
pub struct Relay {
    clock: Arc<dyn Clock>,
    slots: Mutex<Slots>,
}

#[derive(Debug, Default)]
struct Slots {
    open: HashMap<PairingSlot, Arc<Slot>>,
    by_member: HashMap<u64, PairingSlot>,
}

impl Default for Relay {
    fn default() -> Self {
        Self::new(Arc::new(SystemClock))
    }
}

impl Relay {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self {
            clock,
            slots: Mutex::default(),
        }
    }

    /// Opens a slot for member `member_id`, ending the one they had open.
    ///
    /// # Errors
    /// Fails only when no randomness is available.
    pub fn open(&self, member_id: u64) -> anyhow::Result<PairingSlot> {
        let deadline = self.clock.now() + LIFETIME;
        let mut slots = self.lock();
        if let Some(earlier) = slots.by_member.get(&member_id).copied() {
            slots.end(earlier, PairingEnd::Expired);
        }
        let id = loop {
            let id = PairingSlot::from_bytes(token::random()?);
            if !slots.open.contains_key(&id) {
                break id;
            }
        };
        let slot = Arc::new(Slot::new(member_id, deadline));
        slots.open.insert(id, slot);
        slots.by_member.insert(member_id, id);
        Ok(id)
    }

    /// The open slot `id`; `None` once its time is over or it ended.
    pub fn find(&self, id: PairingSlot) -> Option<Arc<Slot>> {
        let now = self.clock.now();
        let slots = self.lock();
        let slot = slots.open.get(&id)?;
        (slot.deadline() > now).then(|| Arc::clone(slot))
    }

    /// Ends slot `id`, telling both sides `reason`. Ending a slot twice keeps
    /// the first reason.
    pub fn end(&self, id: PairingSlot, reason: PairingEnd) {
        self.lock().end(id, reason);
    }

    /// Ends every slot whose time is over.
    pub fn sweep(&self) {
        let now = self.clock.now();
        let mut slots = self.lock();
        let due: Vec<PairingSlot> = (slots.open.iter())
            .filter(|(_, slot)| slot.deadline() <= now)
            .map(|(id, _)| *id)
            .collect();
        for id in due {
            slots.end(id, PairingEnd::Expired);
        }
    }

    /// Open slots, for tests and diagnostics.
    pub fn open_slots(&self) -> usize {
        self.lock().open.len()
    }

    fn lock(&self) -> MutexGuard<'_, Slots> {
        self.slots.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Slots {
    fn end(&mut self, id: PairingSlot, reason: PairingEnd) {
        if let Some(slot) = self.open.remove(&id) {
            if self.by_member.get(&slot.member_id()) == Some(&id) {
                self.by_member.remove(&slot.member_id());
            }
            slot.end(reason);
        }
    }
}

/// Ends the slots whose time is over, every second, for as long as the
/// server runs.
pub async fn sweep_every_second(relay: Arc<Relay>) {
    let mut ticks = tokio::time::interval(Duration::from_secs(1));
    loop {
        ticks.tick().await;
        relay.sweep();
    }
}

#[cfg(test)]
mod tests;
