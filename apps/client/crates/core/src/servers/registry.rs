//! The servers this device joined, each with the fingerprint pinned when it
//! was first joined. The registry is also the network's allowlist: the
//! client connects only to the origins in it (ADR 0008).

use std::sync::{Arc, PoisonError, RwLock};

use partycast_identity::{Fingerprint, Origin};

use crate::ports::{RegistryStore, ServerRecord, StoreError};

/// Why a server could not be added.
#[derive(Debug, Clone, thiserror::Error)]
pub enum RegistryError {
    /// The origin is pinned to another fingerprint. The person resolves this
    /// by forgetting the server; it is never re-pinned silently (joining §4).
    #[error("{origin} is pinned to {pinned}, not {presented}")]
    PinConflict {
        origin: Origin,
        pinned: Fingerprint,
        presented: Fingerprint,
    },
    #[error(transparent)]
    Store(#[from] StoreError),
}

/// The joined servers, kept in a [`RegistryStore`].
#[derive(Debug)]
pub struct Registry {
    store: Arc<dyn RegistryStore>,
    servers: RwLock<Vec<ServerRecord>>,
}

impl Registry {
    /// The registry as `store` last saved it.
    ///
    /// # Errors
    /// Fails if the store cannot be read.
    pub fn open(store: Arc<dyn RegistryStore>) -> Result<Self, StoreError> {
        let servers = RwLock::new(store.load()?);
        Ok(Self { store, servers })
    }

    /// Every joined server, in the order they were joined.
    pub fn servers(&self) -> Vec<ServerRecord> {
        self.read().clone()
    }

    /// The joined server at `origin`.
    pub fn get(&self, origin: &Origin) -> Option<ServerRecord> {
        self.read()
            .iter()
            .find(|server| server.origin == *origin)
            .cloned()
    }

    pub fn contains(&self, origin: &Origin) -> bool {
        self.get(origin).is_some()
    }

    /// Records a joined server, or updates its name if it is already there
    /// with the same fingerprint.
    ///
    /// # Errors
    /// Refuses a different fingerprint for an origin already pinned, and
    /// fails if the store cannot be written.
    pub fn pin(&self, record: ServerRecord) -> Result<(), RegistryError> {
        let mut servers = self.servers.write().unwrap_or_else(PoisonError::into_inner);
        let mut next = servers.clone();
        match next.iter_mut().find(|s| s.origin == record.origin) {
            Some(pinned) if pinned.fingerprint != record.fingerprint => {
                return Err(RegistryError::PinConflict {
                    origin: record.origin,
                    pinned: pinned.fingerprint.clone(),
                    presented: record.fingerprint,
                });
            }
            Some(pinned) => pinned.name = record.name,
            None => next.push(record),
        }
        self.store.save(&next)?;
        *servers = next;
        Ok(())
    }

    fn read(&self) -> std::sync::RwLockReadGuard<'_, Vec<ServerRecord>> {
        self.servers.read().unwrap_or_else(PoisonError::into_inner)
    }
}
