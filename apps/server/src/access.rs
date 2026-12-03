//! Which access modes the server announces and enforces (ADR 0035,
//! discovery.md): `invite` and `request` as configured, and `password`
//! exactly when a password is set.

use std::sync::Arc;

use anyhow::Context;
use partycast_protocol::AccessMode;

use crate::api::ApiError;
use crate::db::Database;
use crate::decodes::Decodes;
use crate::password::attempts::Attempts;
use crate::password::store;

/// Server passwords hashed at once, at most: each takes 19 MiB (ADR 0035).
const PASSWORD_HASHES: usize = 2;

/// What decides whether a join without an invitation may proceed.
#[derive(Debug, Clone)]
pub struct Joins {
    /// The access modes the configuration turns on.
    pub configured: Configured,
    /// Joins without an invitation, per client address.
    pub attempts: Arc<Attempts>,
    /// Slots for hashing server passwords; beyond them the server is busy.
    hashes: Decodes,
}

impl Joins {
    pub fn new(access: &[AccessMode]) -> Self {
        Self {
            configured: Configured::new(access),
            attempts: Arc::default(),
            hashes: Decodes::new(PASSWORD_HASHES),
        }
    }

    /// Runs `work`, a password hash or check, on a blocking thread in one
    /// of the hashing slots, outside the database lock.
    ///
    /// # Errors
    /// `busy` when every slot is taken; otherwise the error of `work`.
    pub async fn hash<T, F>(&self, work: F) -> Result<T, ApiError>
    where
        F: FnOnce() -> anyhow::Result<T> + Send + 'static,
        T: Send + 'static,
    {
        let slot = self.hashes.reserve()?;
        let result = tokio::task::spawn_blocking(move || {
            let _slot = slot;
            work()
        })
        .await
        .context("password hashing failed")?;
        Ok(result?)
    }
}

/// What the configuration's `access` turns on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Configured {
    pub invite: bool,
    pub request: bool,
    /// Listed, which announces nothing by itself: only a set password does.
    pub password: bool,
}

impl Configured {
    pub fn new(access: &[AccessMode]) -> Self {
        Self {
            invite: access.contains(&AccessMode::Invite),
            request: access.contains(&AccessMode::Request),
            password: access.contains(&AccessMode::Password),
        }
    }

    /// The modes discovery lists, given whether a password is set.
    pub fn announced(self, password_set: bool) -> Vec<AccessMode> {
        [
            (self.invite, AccessMode::Invite),
            (self.request, AccessMode::Request),
            (password_set, AccessMode::Password),
        ]
        .into_iter()
        .filter_map(|(on, mode)| on.then_some(mode))
        .collect()
    }
}

/// Logs a warning when the configuration lists `password` but no password
/// is set, so it is not announced.
///
/// # Errors
/// Fails on a database error.
pub async fn warn_if_password_unset(configured: Configured, db: &Database) -> anyhow::Result<()> {
    if !configured.password {
        return Ok(());
    }
    let set = db
        .call(|connection| Ok::<_, anyhow::Error>(store::is_set(connection)?))
        .await?;
    if !set {
        tracing::warn!(
            "access lists `password`, but no password is set, so it is not announced; \
             set one with `partycast-server password set` or in Server settings → Access"
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    fn mode() -> impl Strategy<Value = AccessMode> {
        use AccessMode::{Invite, Password, Request};
        prop::sample::select(vec![Invite, Request, Password])
    }

    #[tokio::test]
    async fn two_hashes_run_at_once_and_a_third_is_told_the_server_is_busy() {
        let joins = Joins::new(&[]);
        let (release, wait) = std::sync::mpsc::channel::<()>();
        let wait = Arc::new(std::sync::Mutex::new(wait));
        let (started, running) = tokio::sync::mpsc::unbounded_channel();
        let mut tasks = Vec::new();
        for _ in 0..PASSWORD_HASHES {
            let (joins, wait, started) = (joins.clone(), Arc::clone(&wait), started.clone());
            tasks.push(tokio::spawn(async move {
                joins
                    .hash(move || {
                        started.send(()).unwrap();
                        Ok(wait.lock().unwrap().recv()?)
                    })
                    .await
            }));
        }
        let mut running = running;
        for _ in 0..PASSWORD_HASHES {
            running.recv().await.unwrap();
        }
        let busy = joins.hash(|| Ok(())).await.unwrap_err();
        assert!(format!("{busy:?}").contains("Busy"), "{busy:?}");
        for _ in 0..PASSWORD_HASHES {
            release.send(()).unwrap();
        }
        for task in tasks {
            task.await.unwrap().unwrap();
        }
        assert!(joins.hash(|| Ok(())).await.is_ok(), "the slots came back");
    }

    proptest! {
        #[test]
        fn password_is_announced_exactly_when_set(
            access in prop::collection::vec(mode(), 0..4),
            set in any::<bool>(),
        ) {
            let announced = Configured::new(&access).announced(set);
            prop_assert_eq!(announced.contains(&AccessMode::Password), set);
            for mode in [AccessMode::Invite, AccessMode::Request] {
                prop_assert_eq!(announced.contains(&mode), access.contains(&mode));
            }
        }
    }
}
