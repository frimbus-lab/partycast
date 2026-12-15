//! Where the conversation gets "now" and the reader's time zone: the system in the
//! app, a fixed moment in tests, so no test depends on when it runs.

use jiff::Timestamp;
use jiff::tz::TimeZone;
use partycast_client_core::chat::Times;

#[derive(Clone, Debug)]
pub struct Clock {
    zone: TimeZone,
    /// Unix seconds; `None` reads the system clock.
    fixed: Option<i64>,
}

impl Clock {
    /// The system's clock and time zone.
    pub fn system() -> Self {
        Self {
            zone: TimeZone::system(),
            fixed: None,
        }
    }

    /// Always `now` (Unix seconds), in `zone`.
    #[cfg(test)]
    pub fn fixed(zone: TimeZone, now: i64) -> Self {
        Self {
            zone,
            fixed: Some(now),
        }
    }

    fn unix(&self) -> i64 {
        self.fixed.unwrap_or_else(|| Timestamp::now().as_second())
    }

    /// Now, in Unix seconds.
    pub fn now(&self) -> u64 {
        u64::try_from(self.unix()).unwrap_or(0)
    }

    /// Times in the reader's zone, relative to now.
    pub fn times(&self) -> Times {
        Times::new(self.zone.clone(), self.unix())
    }
}
