//! The time, where time decides what the client does: how long to wait
//! before reconnecting, and whether a session has expired.
//!
//! Timeouts that only end a request that hangs are not behaviour and use the
//! runtime's timer; everything a test needs to drive goes through a [`Clock`].

use std::fmt;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use tokio::sync::{Notify, oneshot};

use super::BoxFuture;

/// Tells the time and waits.
pub trait Clock: Send + Sync + fmt::Debug {
    /// The current time.
    fn now(&self) -> SystemTime;

    /// Completes once `duration` has passed on this clock.
    ///
    /// The wait starts when this is called, not when the future is first
    /// polled, so a caller may report a deadline before it awaits.
    fn sleep(&self, duration: Duration) -> BoxFuture<'static, ()>;
}

/// The system's clock and the runtime's timer.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> SystemTime {
        SystemTime::now()
    }

    fn sleep(&self, duration: Duration) -> BoxFuture<'static, ()> {
        let deadline = tokio::time::Instant::now() + duration;
        Box::pin(tokio::time::sleep_until(deadline))
    }
}

/// A clock that moves only when told to, for tests: nothing waits on real
/// time, so a test that passes once passes every time.
#[derive(Debug, Clone)]
pub struct ManualClock {
    inner: Arc<Manual>,
}

#[derive(Debug)]
struct Manual {
    state: Mutex<ManualState>,
    /// Woken whenever a sleep starts.
    slept: Notify,
}

struct ManualState {
    now: SystemTime,
    sleepers: Vec<(SystemTime, oneshot::Sender<()>)>,
}

impl fmt::Debug for ManualState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ManualState")
            .field("now", &self.now)
            .field("sleepers", &self.sleepers.len())
            .finish()
    }
}

impl ManualClock {
    /// A clock that reads `now` until it is moved.
    pub fn starting_at(now: SystemTime) -> Self {
        let state = ManualState {
            now,
            sleepers: Vec::new(),
        };
        let inner = Manual {
            state: Mutex::new(state),
            slept: Notify::new(),
        };
        Self {
            inner: Arc::new(inner),
        }
    }

    /// Moves the clock forward by `duration`, ending every sleep that is due.
    pub fn advance(&self, duration: Duration) {
        let mut state = self.lock();
        state.now += duration;
        let now = state.now;
        let (due, waiting) = std::mem::take(&mut state.sleepers)
            .into_iter()
            .partition(|(deadline, _)| *deadline <= now);
        state.sleepers = waiting;
        drop(state);
        for (_, wake) in due {
            // A sleeper that gave up waiting has dropped its receiver.
            let _ = wake.send(());
        }
    }

    /// How many sleeps are waiting, not counting abandoned ones.
    pub fn sleepers(&self) -> usize {
        let mut state = self.lock();
        state.sleepers.retain(|(_, wake)| !wake.is_closed());
        state.sleepers.len()
    }

    /// Completes once at least one sleep is waiting.
    pub async fn sleeping(&self) {
        loop {
            let notified = self.inner.slept.notified();
            if self.sleepers() > 0 {
                return;
            }
            notified.await;
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, ManualState> {
        self.inner
            .state
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

impl Clock for ManualClock {
    fn now(&self) -> SystemTime {
        self.lock().now
    }

    fn sleep(&self, duration: Duration) -> BoxFuture<'static, ()> {
        let (wake, woken) = oneshot::channel();
        let mut state = self.lock();
        let deadline = state.now + duration;
        if duration.is_zero() {
            let _ = wake.send(());
        } else {
            state.sleepers.push((deadline, wake));
        }
        drop(state);
        self.inner.slept.notify_waiters();
        Box::pin(async move {
            // An error means the clock is gone, so nothing will wake this.
            let _ = woken.await;
        })
    }
}

#[cfg(test)]
mod tests {
    use std::time::UNIX_EPOCH;

    use futures_util::FutureExt;

    use super::*;

    #[tokio::test]
    async fn a_manual_sleep_ends_only_when_the_clock_reaches_its_deadline() {
        let clock = ManualClock::starting_at(UNIX_EPOCH);
        let mut sleep = clock.sleep(Duration::from_secs(10));
        clock.advance(Duration::from_secs(9));
        assert!((&mut sleep).now_or_never().is_none());
        clock.advance(Duration::from_secs(1));
        sleep.await;
        assert_eq!(clock.now(), UNIX_EPOCH + Duration::from_secs(10));
    }

    #[tokio::test]
    async fn sleeping_waits_for_a_sleep_to_start() {
        let clock = ManualClock::starting_at(UNIX_EPOCH);
        assert_eq!(clock.sleepers(), 0);
        let sleep = clock.sleep(Duration::from_secs(1));
        clock.sleeping().await;
        drop(sleep);
        assert_eq!(clock.sleepers(), 0);
    }
}
