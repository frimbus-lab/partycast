//! Watch links (`docs/spec/voice.md` §8, ADR 0038): a member sharing a screen
//! invites browser guests, who have no account, to watch it in a LiveKit room
//! of its own, the watch room. The member's client publishes the share there
//! a second time; guests only subscribe.
//!
//! The database keeps live links; [`Rosters`] keeps who is in each watch
//! room, from webhooks and listings. Webhooks admit and remove participants
//! as they join, a tick every second ends links that expired or that nobody
//! shares into and announces guest counts, and the reconciliation corrects
//! the rest every 30 seconds.

pub mod code;
mod ending;
mod events;
pub mod guest;
mod links;
mod reconcile;
pub mod roster;
pub mod store;
mod tokens;

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use tokio::time::MissedTickBehavior;

pub use ending::{settle, sweep};
pub(crate) use events::apply as apply_event;
pub(crate) use links::{create, end_own, guest_token};
pub use reconcile::reconcile;
use roster::Rosters;

use crate::http::AppState;

/// How often expiries, the grace and guest counts are checked.
pub const TICK: Duration = Duration::from_secs(1);

/// Watch links on a server that offers them.
#[derive(Debug)]
pub struct Watch {
    /// Guests who may watch one link at once.
    cap: u32,
    rosters: Mutex<Rosters>,
}

impl Watch {
    pub fn new(cap: u32) -> Self {
        Self {
            cap,
            rosters: Mutex::default(),
        }
    }

    pub const fn cap(&self) -> u32 {
        self.cap
    }

    /// How many participants LiveKit lets into a watch room: the member's
    /// and the cap's guests, and no slack, so no guest beyond the cap
    /// receives the share while the member publishes it. LiveKit replaces a
    /// participant that joins again with the same identity before counting,
    /// so the member reconnecting keeps their place; only while the member is
    /// out of the room altogether can guests beyond the cap, whom the server
    /// removes as they join, briefly take it (ADR 0038).
    pub const fn room_limit(&self) -> u32 {
        self.cap.saturating_add(1)
    }

    fn cap_usize(&self) -> usize {
        usize::try_from(self.cap).unwrap_or(usize::MAX)
    }

    fn rosters(&self) -> MutexGuard<'_, Rosters> {
        self.rosters.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Watch room names: `<fingerprint>-watch-<link id>`, apart from voice rooms
/// (`-voice-`), so no rule of voice ever applies to them.
#[derive(Debug, Clone)]
pub struct WatchRooms {
    prefix: String,
}

impl WatchRooms {
    pub fn new(fingerprint: &str) -> Self {
        Self {
            prefix: format!("{fingerprint}-watch-"),
        }
    }

    pub fn room(&self, link_id: u64) -> String {
        format!("{}{link_id}", self.prefix)
    }

    /// The link of one of this server's watch rooms; `None` for any other.
    pub fn link(&self, room: &str) -> Option<u64> {
        crate::voice::decimal_id(room.strip_prefix(&self.prefix)?)
    }
}

/// Ends links that are due and announces guest counts every [`TICK`],
/// forever, if the server offers watch links. Abort the task to stop it.
pub async fn run_ticker(state: AppState) {
    if state.watch.is_none() {
        return;
    }
    let mut interval = tokio::time::interval(TICK);
    interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        interval.tick().await;
        sweep(&state, tokio::time::Instant::now()).await;
    }
}

/// When the server starts: with watch links off, every link ends, so none
/// comes back when they are turned on again.
///
/// # Errors
/// Fails on a database error.
pub async fn start(state: &AppState) -> anyhow::Result<()> {
    if state.features.watch_links {
        return Ok(());
    }
    let now = state.now();
    state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            for link in store::all(&transaction)? {
                store::end(&transaction, link, store::Ending::FeatureOff, now)?;
            }
            transaction.commit()?;
            Ok::<_, anyhow::Error>(())
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn watch_rooms_are_apart_from_voice_rooms() {
        let rooms = WatchRooms::new("pc1-abc");
        assert_eq!(rooms.room(5), "pc1-abc-watch-5");
        assert_eq!(rooms.link("pc1-abc-watch-5"), Some(5));
        let voice = crate::voice::RoomNames::new("pc1-abc");
        assert_eq!(voice.channel(&rooms.room(5)), None);
        for other in ["pc1-abc-voice-5", "pc1-xyz-watch-5", "pc1-abc-watch-05"] {
            assert_eq!(rooms.link(other), None, "{other}");
        }
    }
}
