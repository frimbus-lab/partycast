//! Update checks (ADR 0015): at start and then daily the server asks GitHub
//! Releases for the newest stable release, logs each newer one once, and
//! tells admins through `GET /api/v1/server/version`. The request carries
//! only a `User-Agent` naming this version. A failed check is logged and
//! never affects serving. Hosts turn checks off with `update_check = false`.

mod fetch;
pub mod github;
#[cfg(unix)]
pub mod rollback;
pub mod self_update;
pub mod version;

use std::sync::{Arc, PoisonError, RwLock};
use std::time::Duration;

use partycast_protocol::ServerVersion;
use semver::Version;
use tokio::task::JoinHandle;

pub use fetch::Fetcher;
pub use github::{GitHub, ReleaseSource};

use crate::db::unix_time;

/// Time between checks.
pub const CHECK_INTERVAL: Duration = Duration::from_hours(24);

/// What the server knows about releases, shared with request handlers.
#[derive(Debug, Clone)]
pub struct Updates {
    enabled: bool,
    current: Version,
    known: Arc<RwLock<Known>>,
}

#[derive(Debug, Default)]
struct Known {
    latest: Option<Version>,
    checked_at: Option<i64>,
    /// Checks are on, but the server cannot make them.
    unavailable: bool,
}

impl Updates {
    /// `enabled` is the host's `update_check`.
    pub fn new(enabled: bool) -> Self {
        Self::with_current(enabled, version::current())
    }

    /// As if this build were `current`.
    pub fn with_current(enabled: bool, current: Version) -> Self {
        Self {
            enabled,
            current,
            known: Arc::default(),
        }
    }

    /// Whether the server checks for releases: the host left checks on, and
    /// the server can make them.
    pub fn enabled(&self) -> bool {
        self.enabled && !self.known().unavailable
    }

    /// Records that checks cannot run, so that admins see them as off.
    fn mark_unavailable(&self) {
        self.known
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .unavailable = true;
    }

    fn known(&self) -> std::sync::RwLockReadGuard<'_, Known> {
        self.known.read().unwrap_or_else(PoisonError::into_inner)
    }

    /// Records a successful check at `now` that found `latest`. Returns
    /// whether `latest` is an update not recorded before, so that each new
    /// version is announced once.
    pub fn record(&self, latest: Option<Version>, now: i64) -> bool {
        let mut known = self.known.write().unwrap_or_else(PoisonError::into_inner);
        let new = latest.as_ref().is_some_and(|latest| {
            version::is_update(&self.current, latest) && known.latest.as_ref() != Some(latest)
        });
        known.latest = latest;
        known.checked_at = Some(now);
        new
    }

    /// The answer of `GET /api/v1/server/version`.
    pub fn status(&self) -> ServerVersion {
        let known = self.known();
        ServerVersion {
            current: self.current.to_string(),
            update_check: self.enabled && !known.unavailable,
            latest: known.latest.as_ref().map(ToString::to_string),
            update_available: (known.latest.as_ref())
                .is_some_and(|latest| version::is_update(&self.current, latest)),
            checked_at: known.checked_at.and_then(|at| u64::try_from(at).ok()),
        }
    }
}

/// Starts checking GitHub Releases now and every [`CHECK_INTERVAL`], unless
/// the host turned checks off.
pub fn start(updates: &Updates) -> Option<JoinHandle<()>> {
    start_with(updates, GitHub::new)
}

/// As [`start`], with GitHub's client from `github`. When it cannot be made,
/// checks are off and the status says so.
fn start_with(
    updates: &Updates,
    github: impl FnOnce() -> anyhow::Result<GitHub>,
) -> Option<JoinHandle<()>> {
    if !updates.enabled {
        tracing::info!("update checks are off (update_check = false)");
        return None;
    }
    match github() {
        Ok(github) => Some(spawn_checks(updates, github, CHECK_INTERVAL)),
        Err(error) => {
            tracing::warn!(error = format!("{error:#}"), "update checks are off");
            updates.mark_unavailable();
            None
        }
    }
}

/// Checks `source` now and then every `interval`.
pub fn spawn_checks(
    updates: &Updates,
    source: impl ReleaseSource,
    interval: Duration,
) -> JoinHandle<()> {
    let updates = updates.clone();
    tokio::spawn(async move {
        loop {
            check_once(&updates, &source).await;
            tokio::time::sleep(interval).await;
        }
    })
}

/// Asks `source` once and logs what it found; a failure is only logged.
pub async fn check_once(updates: &Updates, source: &impl ReleaseSource) {
    match source.latest().await {
        Ok(latest) => {
            let new = updates.record(latest.clone(), unix_time());
            if let Some(latest) = latest.filter(|_| new) {
                tracing::warn!(
                    current = %updates.current,
                    latest = %latest,
                    notes = %github::notes_url(&latest),
                    guide = github::UPDATE_GUIDE,
                    "partycast-server {latest} is available",
                );
            }
        }
        Err(error) => tracing::warn!(
            error = format!("{error:#}"),
            "cannot check GitHub Releases for updates; retrying in a day \
             (PARTYCAST_UPDATE_CHECK=false turns checks off)",
        ),
    }
}

#[cfg(test)]
mod tests;
