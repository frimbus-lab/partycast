//! Pending sign-in challenges (identity spec §7). They live in memory: a
//! restart only makes clients that were mid-sign-in ask for a new one.

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

/// How long a challenge can be answered, as the identity spec recommends.
pub const LIFETIME: Duration = Duration::from_secs(60);

/// Caps memory under a flood of challenge requests.
const MAX_PENDING: usize = 10_000;

/// What the server signed, kept so it can rebuild the member message from its
/// own values rather than the client's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub client_nonce: String,
    pub issued_at: u64,
}

#[derive(Debug)]
pub struct Challenges {
    lifetime: Duration,
    pending: Mutex<HashMap<String, (Pending, Instant)>>,
}

impl Default for Challenges {
    fn default() -> Self {
        Self::with_lifetime(LIFETIME)
    }
}

impl Challenges {
    pub fn with_lifetime(lifetime: Duration) -> Self {
        Self {
            lifetime,
            pending: Mutex::default(),
        }
    }

    /// Remembers a challenge. Returns `false` when too many are pending.
    pub fn insert(&self, server_nonce: String, challenge: Pending) -> bool {
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        if pending.len() >= MAX_PENDING {
            pending.retain(|_, (_, created)| created.elapsed() < self.lifetime);
            if pending.len() >= MAX_PENDING {
                return false;
            }
        }
        pending.insert(server_nonce, (challenge, Instant::now()));
        true
    }

    /// Removes the challenge whatever happens next, so each one is answered
    /// at most once, and returns it if it has not expired.
    pub fn take(&self, server_nonce: &str) -> Option<Pending> {
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        let (challenge, created) = pending.remove(server_nonce)?;
        (created.elapsed() < self.lifetime).then_some(challenge)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pending() -> Pending {
        Pending {
            client_nonce: "c".into(),
            issued_at: 1,
        }
    }

    #[test]
    fn a_challenge_is_answered_at_most_once() {
        let challenges = Challenges::default();
        assert!(challenges.insert("n".into(), pending()));
        assert_eq!(challenges.take("n"), Some(pending()));
        assert_eq!(challenges.take("n"), None);
        assert_eq!(challenges.take("unknown"), None);
    }

    #[test]
    fn expired_challenges_are_refused_and_make_room() {
        let challenges = Challenges::with_lifetime(Duration::ZERO);
        assert!(challenges.insert("n".into(), pending()));
        assert_eq!(challenges.take("n"), None);
        for index in 0..=MAX_PENDING {
            assert!(challenges.insert(index.to_string(), pending()));
        }
    }

    #[test]
    fn a_flood_of_live_challenges_is_capped() {
        let challenges = Challenges::default();
        for index in 0..MAX_PENDING {
            assert!(challenges.insert(index.to_string(), pending()));
        }
        assert!(!challenges.insert("one more".into(), pending()));
    }
}
