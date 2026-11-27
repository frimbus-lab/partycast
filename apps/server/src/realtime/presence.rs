//! Who is connected, and whether they are around: each member's connections
//! with the status each one reports (`docs/spec/realtime.md` §4).

use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

use partycast_protocol::{ClientStatus, MemberPresence, PresenceStatus};
use tokio::time::Instant;

/// Connections one member may hold: a few devices, each with a few windows.
pub const MAX_CONNECTIONS: usize = 8;

/// A connection's status changes closer together than this wait.
pub const STATUS_INTERVAL: Duration = Duration::from_secs(2);

/// Every member's open connections and their statuses. A member's status is
/// the most active of their connections': `online` beats `idle`, and a
/// member without connections is `offline`.
#[derive(Debug, Default)]
pub struct Presences {
    /// Member id to connection id to that connection's status.
    members: HashMap<u64, BTreeMap<u64, PresenceStatus>>,
    last_connection: u64,
}

impl Presences {
    /// Adds a connection of `member_id`, which starts `online`. Returns its
    /// id and the member's new status if that changed, or `None` when the
    /// member already has [`MAX_CONNECTIONS`].
    pub fn connect(&mut self, member_id: u64) -> Option<(u64, Option<PresenceStatus>)> {
        let before = self.status(member_id);
        let connections = self.members.entry(member_id).or_default();
        if connections.len() >= MAX_CONNECTIONS {
            return None;
        }
        self.last_connection += 1;
        connections.insert(self.last_connection, PresenceStatus::Online);
        Some((self.last_connection, self.changed(member_id, before)))
    }

    /// Removes a connection. Returns the member's new status if it changed.
    pub fn disconnect(&mut self, member_id: u64, connection: u64) -> Option<PresenceStatus> {
        let before = self.status(member_id);
        let connections = self.members.get_mut(&member_id)?;
        connections.remove(&connection);
        if connections.is_empty() {
            self.members.remove(&member_id);
        }
        self.changed(member_id, before)
    }

    /// Records the status a connection reports; unknown ones are ignored.
    /// Returns the member's new status if it changed.
    pub fn report(
        &mut self,
        member_id: u64,
        connection: u64,
        status: ClientStatus,
    ) -> Option<PresenceStatus> {
        let status = match status {
            ClientStatus::Online => PresenceStatus::Online,
            ClientStatus::Idle => PresenceStatus::Idle,
            ClientStatus::Unknown => return None,
        };
        let before = self.status(member_id);
        *self.members.get_mut(&member_id)?.get_mut(&connection)? = status;
        self.changed(member_id, before)
    }

    /// The member's status.
    pub fn status(&self, member_id: u64) -> PresenceStatus {
        let connections = self.members.get(&member_id);
        let statuses = connections.into_iter().flat_map(BTreeMap::values).copied();
        statuses
            .max_by_key(|&status| rank(status))
            .unwrap_or(PresenceStatus::Offline)
    }

    /// Every member with a connection and their status, by id.
    pub fn snapshot(&self) -> Vec<MemberPresence> {
        let mut presences: Vec<MemberPresence> = self
            .members
            .keys()
            .map(|&member_id| MemberPresence {
                member_id,
                status: self.status(member_id),
            })
            .collect();
        presences.sort_unstable_by_key(|presence| presence.member_id);
        presences
    }

    /// Open connections, across all members.
    pub fn connections(&self) -> usize {
        self.members.values().map(BTreeMap::len).sum()
    }

    fn changed(&self, member_id: u64, before: PresenceStatus) -> Option<PresenceStatus> {
        let after = self.status(member_id);
        (after != before).then_some(after)
    }
}

/// How active a status is; a member shows their most active connection's.
const fn rank(status: PresenceStatus) -> u8 {
    match status {
        PresenceStatus::Online => 2,
        PresenceStatus::Idle => 1,
        PresenceStatus::Offline | PresenceStatus::Unknown => 0,
    }
}

/// Paces one connection's reports of one kind: at most one applies per
/// interval. A report that comes sooner waits for the interval to end,
/// replacing any report already waiting, so the latest always applies.
#[derive(Debug)]
pub struct Throttle<T> {
    interval: Duration,
    applied_at: Option<Instant>,
    waiting: Option<T>,
}

/// Status reports, paced by [`STATUS_INTERVAL`].
pub type StatusThrottle = Throttle<ClientStatus>;

impl Default for StatusThrottle {
    fn default() -> Self {
        Self::new(STATUS_INTERVAL)
    }
}

impl<T> Throttle<T> {
    pub const fn new(interval: Duration) -> Self {
        Self {
            interval,
            applied_at: None,
            waiting: None,
        }
    }

    /// Takes a report made at `now`. Returns it if it applies now; otherwise
    /// it waits until [`Throttle::due`].
    pub fn report(&mut self, report: T, now: Instant) -> Option<T> {
        if self.applied_at.is_some_and(|at| now < at + self.interval) {
            self.waiting = Some(report);
            return None;
        }
        self.applied_at = Some(now);
        self.waiting = None;
        Some(report)
    }

    /// When the waiting report applies, if one is waiting.
    pub fn due(&self) -> Option<Instant> {
        self.waiting.as_ref()?;
        Some(self.applied_at? + self.interval)
    }

    /// The waiting report, once it is due at `now`.
    pub fn take_due(&mut self, now: Instant) -> Option<T> {
        if self.due().is_none_or(|due| now < due) {
            return None;
        }
        self.applied_at = Some(now);
        self.waiting.take()
    }
}

#[cfg(test)]
mod properties;
#[cfg(test)]
mod tests;
