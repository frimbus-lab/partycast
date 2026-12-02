//! The sweep of ADR 0010 and issue #4: it runs at start and every hour, and
//! removes pending uploads nobody sent within a day, blob records nothing
//! references, and files in the store without a record that have not changed
//! for an hour. It holds the database while it runs, as uploads do while they
//! record a file, so it never races one.

use std::time::{Duration, SystemTime};

use rusqlite::Connection;

use super::records;
use crate::blobs::BlobStore;
use crate::blobs::records as blob_records;
use crate::http::AppState;

/// How long an upload may wait for a message.
pub const PENDING_GRACE: Duration = Duration::from_hours(24);
/// How long a file without a record is left alone: one being written now is
/// recorded within moments.
pub const ORPHAN_GRACE: Duration = Duration::from_hours(1);
/// How often the sweep runs.
pub const INTERVAL: Duration = Duration::from_hours(1);

/// What one sweep removed.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Swept {
    pub pending: usize,
    pub records: usize,
    pub files: usize,
}

/// Sweeps once, as of `now`.
///
/// # Errors
/// Fails on a database error or when the store cannot be listed; a file
/// that cannot be removed is logged and left for the next sweep.
pub fn sweep(
    connection: &mut Connection,
    store: &dyn BlobStore,
    now: SystemTime,
) -> anyhow::Result<Swept> {
    let transaction = connection.transaction()?;
    let before = unix(now) - seconds(PENDING_GRACE);
    let pending = records::expire_pending(&transaction, before)?.len();
    let forgotten = blob_records::forget_unreferenced(&transaction)?;
    transaction.commit()?;
    remove(store, &forgotten);
    let recorded = blob_records::recorded(connection)?;
    let orphans: Vec<String> = store
        .list()?
        .into_iter()
        .filter(|(digest, changed)| {
            let age = now.duration_since(*changed).unwrap_or_default();
            !recorded.contains(digest) && age >= ORPHAN_GRACE
        })
        .map(|(digest, _)| digest)
        .collect();
    remove(store, &orphans);
    Ok(Swept {
        pending,
        records: forgotten.len(),
        files: orphans.len(),
    })
}

/// Removes the bytes of `digests`, logging what cannot be removed.
pub fn remove(store: &dyn BlobStore, digests: &[String]) {
    for digest in digests {
        if let Err(error) = store.remove(digest) {
            tracing::warn!(%error, digest, "could not remove a file nothing references");
        }
    }
}

fn unix(time: SystemTime) -> i64 {
    let seconds = time
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default();
    i64::try_from(seconds.as_secs()).unwrap_or(i64::MAX)
}

fn seconds(duration: Duration) -> i64 {
    i64::try_from(duration.as_secs()).unwrap_or(i64::MAX)
}

/// Sweeps now and every [`INTERVAL`], until the task is aborted.
pub fn start(state: &AppState) -> tokio::task::JoinHandle<()> {
    let (db, store) = (state.db.clone(), state.blobs.clone());
    tokio::spawn(async move {
        let mut ticks = tokio::time::interval(INTERVAL);
        loop {
            ticks.tick().await;
            let store = store.clone();
            let swept = db
                .call(move |connection| sweep(connection, &*store, SystemTime::now()))
                .await;
            match swept {
                Ok(swept) if swept == Swept::default() => {}
                Ok(swept) => tracing::info!(?swept, "removed files nothing references"),
                Err(error) => tracing::warn!(%error, "could not sweep unreferenced files"),
            }
        }
    })
}

#[cfg(test)]
mod tests;
