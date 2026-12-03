//! Joins without an invitation, counted per client address (ADR 0035): wrong
//! passwords, and attempts to join through `request`. Five in 15 minutes, then the
//! address waits; twenty in a day lock it out for 24 hours. There is no
//! global lockout, which would let anyone lock everyone out.
//!
//! Counts live in memory and reset when the server restarts, like the other
//! rate limits ([`crate::limits`]).

use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use crate::limits::Client;

/// The short window, and how many attempts it allows.
pub const WINDOW: Duration = Duration::from_mins(15);
pub const PER_WINDOW: usize = 5;
/// The long window, how many attempts it allows, and the lockout after them.
pub const DAY: Duration = Duration::from_hours(24);
pub const PER_DAY: usize = 20;
/// Addresses tracked at most. Past it, an address without a record is
/// refused until old records expire, so a flood from many addresses can
/// neither grow memory without bound nor escape counting.
const MAX_CLIENTS: usize = 100_000;

#[derive(Debug, Default)]
pub struct Attempts {
    records: Mutex<Records>,
}

#[derive(Debug, Default)]
struct Record {
    /// Attempts in the last day, oldest first.
    at: VecDeque<Instant>,
    locked_until: Option<Instant>,
}

impl Attempts {
    /// Whether `client` may attempt now.
    ///
    /// # Errors
    /// Returns how long to wait when it may not.
    pub fn check(&self, client: Client) -> Result<(), Duration> {
        self.check_at(client, Instant::now())
    }

    /// Counts an attempt by `client`.
    pub fn record(&self, client: Client) {
        self.record_at(client, Instant::now());
    }

    /// Checks and counts an attempt by `client` at once, so that concurrent
    /// attempts cannot all pass the check before any is counted.
    ///
    /// # Errors
    /// Returns how long to wait when `client` may not attempt now.
    pub fn take(&self, client: Client) -> Result<(), Duration> {
        let now = Instant::now();
        // One lock for both, held across them.
        let mut records = self.records.lock().unwrap_or_else(PoisonError::into_inner);
        check(&mut records, client, now)?;
        record(&mut records, client, now);
        Ok(())
    }

    pub(crate) fn check_at(&self, client: Client, now: Instant) -> Result<(), Duration> {
        let mut records = self.records.lock().unwrap_or_else(PoisonError::into_inner);
        check(&mut records, client, now)
    }

    pub(crate) fn record_at(&self, client: Client, now: Instant) {
        let mut records = self.records.lock().unwrap_or_else(PoisonError::into_inner);
        record(&mut records, client, now);
    }
}

type Records = HashMap<Client, Record>;

fn check(records: &mut Records, client: Client, now: Instant) -> Result<(), Duration> {
    if let Some(record) = records.get_mut(&client) {
        return record.wait(now).map_or(Ok(()), Err);
    }
    if records.len() >= MAX_CLIENTS {
        records.retain(|_, record| record.is_active(now));
    }
    if records.len() >= MAX_CLIENTS {
        return Err(WINDOW);
    }
    Ok(())
}

fn record(records: &mut Records, client: Client, now: Instant) {
    let record = records.entry(client).or_default();
    record.forget_before(now);
    record.at.push_back(now);
    if record.at.len() >= PER_DAY {
        record.locked_until = Some(now + DAY);
        record.at.clear();
    }
}

impl Record {
    /// How long until the next attempt, if one must wait.
    fn wait(&mut self, now: Instant) -> Option<Duration> {
        if let Some(until) = self.locked_until {
            if until > now {
                return Some(until - now);
            }
            self.locked_until = None;
        }
        self.forget_before(now);
        let recent = self.at.iter().filter(|&&at| now - at < WINDOW).count();
        // The attempt that leaves the window next frees one.
        let oldest = self.at.get(self.at.len().checked_sub(PER_WINDOW)?)?;
        (recent >= PER_WINDOW).then(|| *oldest + WINDOW - now)
    }

    /// Drops attempts older than a day.
    fn forget_before(&mut self, now: Instant) {
        while self.at.front().is_some_and(|&at| now - at >= DAY) {
            self.at.pop_front();
        }
    }

    /// Whether the record still counts for anything.
    fn is_active(&self, now: Instant) -> bool {
        self.locked_until.is_some_and(|until| until > now)
            || self.at.back().is_some_and(|&at| now - at < DAY)
    }
}

#[cfg(test)]
mod tests;
