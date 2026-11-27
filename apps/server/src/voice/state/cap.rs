//! The screen-share cap of `docs/spec/voice.md` §5: at most
//! [`MAX_SCREEN_SHARES`] members of a room show a share.

use std::collections::HashMap;

use super::{Action, Entry, MAX_SCREEN_SHARES, VoiceStates};

impl VoiceStates {
    /// Revokes a share beyond the cap, and restores the grant once a revoked
    /// member's screen tracks are gone.
    pub(super) fn enforce_cap(&mut self, member_id: u64) -> Vec<Action> {
        let Some(entry) = self.entries.get(&member_id) else {
            return Vec::new();
        };
        let channel_id = entry.session.channel_id;
        let sharing = !entry.session.screens.is_empty();
        let allowed = match (entry.over_cap, sharing) {
            (true, false) => true,
            (false, true) if self.shares_besides(channel_id, member_id) >= MAX_SCREEN_SHARES => {
                false
            }
            _ => return Vec::new(),
        };
        if let Some(entry) = self.entries.get_mut(&member_id) {
            entry.over_cap = !allowed;
        }
        vec![Action::AllowScreen {
            channel_id,
            member_id,
            allowed,
        }]
    }

    fn shares_besides(&self, channel_id: u64, member_id: u64) -> usize {
        (self.entries.iter())
            .filter(|&(&other, entry)| {
                other != member_id && entry.session.channel_id == channel_id && shows_screen(entry)
            })
            .count()
    }

    /// Applies the cap to the members in `order`, in that order, after the
    /// shares of everyone else.
    pub(super) fn recap(&mut self, order: &[u64]) -> Vec<Action> {
        let mut shown: HashMap<u64, usize> = HashMap::new();
        for (member_id, entry) in &self.entries {
            if !order.contains(member_id) && shows_screen(entry) {
                *shown.entry(entry.session.channel_id).or_default() += 1;
            }
        }
        let mut actions = Vec::new();
        for &member_id in order {
            let Some(entry) = self.entries.get_mut(&member_id) else {
                continue;
            };
            let channel_id = entry.session.channel_id;
            let sharing = !entry.session.screens.is_empty();
            let count = shown.entry(channel_id).or_default();
            let over_cap = sharing && (entry.over_cap || *count >= MAX_SCREEN_SHARES);
            if over_cap != entry.over_cap {
                entry.over_cap = over_cap;
                let allowed = !over_cap;
                actions.push(Action::AllowScreen {
                    channel_id,
                    member_id,
                    allowed,
                });
            }
            *count += usize::from(sharing && !over_cap);
        }
        actions
    }
}

/// Whether the member's share shows: they share, within the cap.
pub(super) fn shows_screen(entry: &Entry) -> bool {
    !entry.over_cap && !entry.session.screens.is_empty()
}
