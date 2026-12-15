//! Where the client keeps the servers it joined, with the fingerprint it
//! pinned for each.

use std::fmt;
use std::sync::{Mutex, PoisonError};

use partycast_identity::{Fingerprint, Origin};

/// A server this device joined.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerRecord {
    /// The origin every request to the server goes to.
    pub origin: Origin,
    /// The fingerprint pinned when the server was first joined.
    pub fingerprint: Fingerprint,
    /// The community's name, as discovery gave it when the server was joined.
    pub name: String,
}

/// Why the registry could not be read or written.
#[derive(Debug, Clone, thiserror::Error)]
#[error("the list of servers could not be stored: {0}")]
pub struct StoreError(pub String);

/// Keeps the list of joined servers between runs.
pub trait RegistryStore: Send + Sync + fmt::Debug {
    /// The servers as last saved.
    ///
    /// # Errors
    /// Fails if the stored list cannot be read.
    fn load(&self) -> Result<Vec<ServerRecord>, StoreError>;

    /// Replaces the stored list with `servers`.
    ///
    /// # Errors
    /// Fails if the list cannot be written.
    fn save(&self, servers: &[ServerRecord]) -> Result<(), StoreError>;
}

/// A registry kept in memory, for tests and this first slice. Clones share
/// nothing: share one through an `Arc` to model a device's storage.
#[derive(Debug, Default)]
pub struct MemoryRegistryStore {
    servers: Mutex<Vec<ServerRecord>>,
}

impl RegistryStore for MemoryRegistryStore {
    fn load(&self) -> Result<Vec<ServerRecord>, StoreError> {
        Ok(self
            .servers
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone())
    }

    fn save(&self, servers: &[ServerRecord]) -> Result<(), StoreError> {
        *self.servers.lock().unwrap_or_else(PoisonError::into_inner) = servers.to_vec();
        Ok(())
    }
}
