//! What the client core needs from outside itself (ADR 0009's ports): the
//! device's keys, a place to keep the servers it joined, and the time.
//!
//! Each port has an in-memory implementation, which tests and this first
//! slice use. The app replaces them: a key process for the signer (ADR 0039),
//! files for the registry, and the system clock.

mod clock;
mod signer;
mod store;

use std::future::Future;
use std::pin::Pin;

pub use clock::{Clock, ManualClock, SystemClock};
pub use signer::{MemorySigner, Signer, SignerError};
pub use store::{MemoryRegistryStore, RegistryStore, ServerRecord, StoreError};

/// A boxed future, so the ports can be used as trait objects.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;
