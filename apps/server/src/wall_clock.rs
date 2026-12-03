//! Wall-clock time, behind a trait so tests move it instead of waiting: the
//! recovery phrase's rules count days (ADR 0033).

use std::fmt::Debug;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

use crate::db::unix_time;

/// Unix seconds now.
pub trait WallClock: Debug + Send + Sync {
    fn unix_time(&self) -> i64;
}

/// The system's clock.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemWallClock;

impl WallClock for SystemWallClock {
    fn unix_time(&self) -> i64 {
        unix_time()
    }
}

/// The system's clock, moved forward by as much as tests say.
#[derive(Debug, Default)]
pub struct ManualWallClock {
    ahead: AtomicI64,
}

impl ManualWallClock {
    /// Moves the clock `by` forward.
    pub fn advance(&self, by: Duration) {
        let seconds = i64::try_from(by.as_secs()).unwrap_or(i64::MAX);
        self.ahead.fetch_add(seconds, Ordering::Relaxed);
    }
}

impl WallClock for ManualWallClock {
    fn unix_time(&self) -> i64 {
        unix_time().saturating_add(self.ahead.load(Ordering::Relaxed))
    }
}
