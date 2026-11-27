//! Pictures being decoded. A decode is bounded (`avatars.rs`) but still costs
//! up to [`DECODE_BUDGET_MIB`] MiB, so only [`IMAGE_DECODES`] run at once and a
//! request beyond that is told the server is busy. A slot is held until its
//! decode ends, even when the request that started it is dropped: the decode
//! keeps running on the blocking pool, and so does its memory.

use std::sync::Arc;

use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::api::ApiError;

/// Pictures decoded at once, at most.
pub const IMAGE_DECODES: usize = 2;

/// What one decode may take, roughly: the decoder's own allocations (bounded
/// by `avatars::MAX_DECODE_BYTES`), a 32-bit float buffer for scaling, and
/// the 512-pixel result. [`IMAGE_DECODES`] of them is the server's peak for
/// pictures.
pub const DECODE_BUDGET_MIB: usize = 96;

/// Seconds a busy client is asked to wait before trying again.
const RETRY_AFTER_SECS: u64 = 1;

/// The decode slots of one server.
#[derive(Debug, Clone)]
pub struct Decodes {
    permits: Arc<Semaphore>,
}

/// A reserved slot, given back when it is dropped: when its decode ends.
#[derive(Debug)]
pub struct DecodeSlot {
    _permit: OwnedSemaphorePermit,
}

impl Decodes {
    pub fn new(slots: usize) -> Self {
        Self {
            permits: Arc::new(Semaphore::new(slots)),
        }
    }

    /// A free slot, or `busy` with a `Retry-After` when none is.
    ///
    /// # Errors
    /// Fails when every slot is taken.
    pub fn reserve(&self) -> Result<DecodeSlot, ApiError> {
        Arc::clone(&self.permits)
            .try_acquire_owned()
            .map(|permit| DecodeSlot { _permit: permit })
            .map_err(|_| ApiError::busy().retry_after(RETRY_AFTER_SECS))
    }
}

impl Default for Decodes {
    fn default() -> Self {
        Self::new(IMAGE_DECODES)
    }
}

impl DecodeSlot {
    /// Runs `decode` on the blocking pool, holding the slot until it returns.
    ///
    /// # Errors
    /// Fails if the decode panics.
    pub async fn run<T, F>(self, decode: F) -> Result<T, ApiError>
    where
        F: FnOnce() -> T + Send + 'static,
        T: Send + 'static,
    {
        tokio::task::spawn_blocking(move || {
            let _slot = self;
            decode()
        })
        .await
        .map_err(|error| anyhow::Error::from(error).into())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;
    use std::time::Duration;

    use axum::http::StatusCode;
    use axum::http::header::RETRY_AFTER;
    use axum::response::IntoResponse;

    use super::*;

    #[test]
    fn a_server_with_every_slot_taken_is_busy() {
        let decodes = Decodes::new(2);
        let slots = [decodes.reserve().unwrap(), decodes.reserve().unwrap()];
        let busy = decodes.reserve().unwrap_err().into_response();
        assert_eq!(busy.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(busy.headers()[RETRY_AFTER], "1");
        drop(slots);
        assert!(decodes.reserve().is_ok());
    }

    #[tokio::test]
    async fn a_slot_stays_taken_until_its_decode_ends_even_if_the_request_is_dropped() {
        let decodes = Decodes::new(1);
        let (release, released) = mpsc::channel::<()>();
        let (started, has_started) = tokio::sync::oneshot::channel();
        let slot = decodes.reserve().unwrap();
        let request = tokio::spawn(slot.run(move || {
            started.send(()).unwrap();
            released.recv().unwrap();
        }));
        has_started.await.unwrap();
        request.abort();
        assert!(request.await.unwrap_err().is_cancelled());
        assert!(decodes.reserve().is_err(), "the decode still runs");
        release.send(()).unwrap();
        for _ in 0..200 {
            if decodes.reserve().is_ok() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("the slot was not given back after the decode ended");
    }
}
