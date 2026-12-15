//! The once-a-second beat of a run, which Ctrl+C ends early so the report is
//! still written.

use std::future::Future;
use std::io;
use std::pin::Pin;
use std::time::Duration;

use tokio::time::{Instant, Interval, MissedTickBehavior, interval_at};

/// Yields seconds 1, 2, … up to a run's length, one a second, each with the
/// time since the beat began, for rates.
pub struct Ticker {
    interval: Interval,
    started: Instant,
    second: u32,
    seconds: u32,
    interrupted: Pin<Box<dyn Future<Output = io::Result<()>> + Send>>,
}

impl std::fmt::Debug for Ticker {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Ticker")
            .field("second", &self.second)
            .field("seconds", &self.seconds)
            .finish_non_exhaustive()
    }
}

impl Ticker {
    /// A beat of `seconds` seconds, the first one second from now.
    pub fn new(seconds: u32) -> Self {
        let started = Instant::now();
        let mut interval = interval_at(started + Duration::from_secs(1), Duration::from_secs(1));
        // A late second is taken late, not twice: rates use the time read.
        interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
        Self {
            interval,
            started,
            second: 0,
            seconds,
            interrupted: Box::pin(tokio::signal::ctrl_c()),
        }
    }

    /// The next second and the seconds since the beat began, or `None` when
    /// the run is over or Ctrl+C was pressed.
    pub async fn next(&mut self) -> Option<(u32, f64)> {
        if self.second >= self.seconds {
            return None;
        }
        tokio::select! {
            _ = self.interval.tick() => {
                self.second += 1;
                Some((self.second, self.started.elapsed().as_secs_f64()))
            }
            _ = &mut self.interrupted => {
                // The signal has been taken; never wait on it again.
                self.seconds = self.second;
                None
            }
        }
    }
}
