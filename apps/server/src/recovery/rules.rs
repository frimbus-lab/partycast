//! The recovery phrase's rules (ADR 0033, chat.md §14) as pure functions of
//! what is stored and the time, so every read and every use of a commitment
//! sees the same answer at the same instant, with nothing running in the
//! background.

use std::fmt;

use data_encoding::BASE64URL_NOPAD;
use partycast_identity::RecoveryCommitment;

/// How long a change waits, and how old keys must be to approve one.
pub const WAIT: i64 = 7 * 24 * 60 * 60;

/// A commitment (identity §14.3) as stored: its 32 bytes. Not secret, but
/// never shown: it would link the member to their phrase.
#[derive(Clone, PartialEq, Eq)]
pub struct Commitment(pub [u8; 32]);

impl Commitment {
    /// A commitment from the wire, base64url of 32 bytes.
    pub fn parse(text: &str) -> Option<Self> {
        let commitment: RecoveryCommitment = text.parse().ok()?;
        Some(Self::of(&commitment))
    }

    /// # Panics
    /// Never: a parsed commitment is 32 bytes of base64url.
    pub fn of(commitment: &RecoveryCommitment) -> Self {
        let bytes = BASE64URL_NOPAD
            .decode(commitment.as_str().as_bytes())
            .expect("a parsed commitment is base64url");
        Self(bytes.try_into().expect("a parsed commitment is 32 bytes"))
    }

    /// The commitment as identity's step-up proofs name it.
    ///
    /// # Panics
    /// Never: 32 bytes always encode to a valid commitment.
    pub fn to_identity(&self) -> RecoveryCommitment {
        let text = BASE64URL_NOPAD.encode(&self.0);
        text.parse().expect("32 bytes encode to a commitment")
    }
}

impl fmt::Debug for Commitment {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Commitment(<redacted>)")
    }
}

/// What a pending change does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Set,
    Replace,
    Remove,
}

impl Action {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Set => "set",
            Self::Replace => "replace",
            Self::Remove => "remove",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        [Self::Set, Self::Replace, Self::Remove]
            .into_iter()
            .find(|action| action.as_str() == name)
    }
}

/// A change waiting seven days.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub action: Action,
    /// The new commitment; `None` for `Remove`.
    pub commitment: Option<Commitment>,
    /// When it was asked for, in Unix seconds.
    pub at: i64,
    /// The key id that asked.
    pub by_key: u64,
}

impl Pending {
    /// When it takes effect.
    pub const fn effective_at(&self) -> i64 {
        self.at.saturating_add(WAIT)
    }

    /// Whether its wait is over at `now`.
    pub const fn is_due(&self, now: i64) -> bool {
        now >= self.effective_at()
    }
}

/// A member's phrase as stored.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Phrase {
    /// The commitment in effect; `None`: no phrase.
    pub commitment: Option<Commitment>,
    pub created_at: Option<i64>,
    pub created_by_key: Option<u64>,
    pub pending: Option<Pending>,
}

impl Phrase {
    /// The phrase in effect at `now`: a pending change whose wait is over
    /// has taken effect, at the end of its wait.
    #[must_use]
    pub fn at(self, now: i64) -> Self {
        match self.pending {
            Some(pending) if pending.is_due(now) => {
                let at = pending.effective_at();
                Self::applied(pending, at)
            }
            _ => self,
        }
    }

    /// The phrase once `pending` takes effect at `time`.
    pub fn applied(pending: Pending, time: i64) -> Self {
        let Some(commitment) = pending.commitment else {
            return Self::default();
        };
        Self {
            commitment: Some(commitment),
            created_at: Some(time),
            created_by_key: Some(pending.by_key),
            pending: None,
        }
    }
}

/// Whether a key added at `key_added_at` has been its member's only one for
/// the last seven days, or since the member joined at `joined_at`: no other
/// current key, and none revoked in that time (`revoked_at`, the times the
/// member's other keys were revoked).
pub fn only_key(
    (key_added_at, joined_at): (i64, i64),
    others: usize,
    revoked_at: &[i64],
    now: i64,
) -> bool {
    let since = (now - WAIT).max(joined_at);
    others == 0 && key_added_at <= since && revoked_at.iter().all(|&at| at <= since)
}

/// Whether key `approver`, added at `approver_added_at`, may approve
/// `pending` at `now`, the key that asked for it having been added at
/// `requester_added_at` (`None`: it is no longer the member's): only a first
/// phrase, from another key, both keys added at least seven days ago.
pub fn may_approve(
    pending: &Pending,
    (approver, approver_added_at): (u64, i64),
    requester_added_at: Option<i64>,
    now: i64,
) -> bool {
    let old_enough = |added_at: i64| added_at <= now - WAIT;
    pending.action == Action::Set
        && !pending.is_due(now)
        && approver != pending.by_key
        && old_enough(approver_added_at)
        && requester_added_at.is_some_and(old_enough)
}

#[cfg(test)]
mod tests;
