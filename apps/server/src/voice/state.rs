//! Who is in which voice channel (`docs/spec/voice.md` §3): membership and
//! tracks as LiveKit reports them, switches as clients report them, and the
//! screen-share cap of §5.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use partycast_protocol::VoiceState;
use tokio::time::Instant;

/// Members of one room who may show a screen share at once.
pub const MAX_SCREEN_SHARES: usize = 4;

/// A member's LiveKit participant in a room, as a webhook or a listing
/// describes it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Session {
    pub channel_id: u64,
    /// LiveKit's participant id, new for every connection.
    pub sid: String,
    /// Unix milliseconds; the newest session of a member wins.
    pub joined_at: u64,
    /// Ids of published camera tracks.
    pub cameras: BTreeSet<String>,
    /// Ids of published screen-share video tracks.
    pub screens: BTreeSet<String>,
}

/// A published track that changes a voice state.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Camera,
    Screen,
}

/// The microphone and speaker switches a client reports.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Switches {
    pub self_mute: bool,
    pub self_deaf: bool,
}

/// A change to announce on the realtime stream.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    Joined(VoiceState),
    Updated(VoiceState),
    Left { member_id: u64, channel_id: u64 },
}

/// Something to ask LiveKit to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// Disconnect the member's participant from the channel's room.
    Remove { channel_id: u64, member_id: u64 },
    /// Grant or revoke the member's screen-share sources in the room.
    AllowScreen {
        channel_id: u64,
        member_id: u64,
        allowed: bool,
    },
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Update {
    pub changes: Vec<Change>,
    pub actions: Vec<Action>,
}

#[derive(Debug, Clone)]
struct Entry {
    session: Session,
    /// The member shared a screen past the cap; their screen sources are
    /// revoked until their screen tracks are gone.
    over_cap: bool,
}

#[derive(Debug, Default)]
pub struct VoiceStates {
    entries: BTreeMap<u64, Entry>,
    /// Each member's latest switches, kept across sessions so a report that
    /// arrives before LiveKit's join still applies.
    switches: HashMap<u64, Switches>,
    /// When a webhook last changed each member, so a listing taken before
    /// that cannot undo it.
    changed_at: HashMap<u64, Instant>,
    /// Guests watching each member's live watch link (voice.md §8).
    web_guests: HashMap<u64, u32>,
}

impl VoiceStates {
    /// The member's participant became active in a room. A member is in one
    /// room at a time: a session elsewhere is ended.
    pub fn join(&mut self, member_id: u64, session: Session, now: Instant) -> Update {
        self.changed_at.insert(member_id, now);
        let mut update = Update::default();
        if let Some(entry) = self.entries.get(&member_id) {
            let elsewhere = entry.session.channel_id != session.channel_id;
            if entry.session.sid == session.sid || entry.session.joined_at > session.joined_at {
                // A late webhook about an older session: that one goes.
                if elsewhere && entry.session.sid != session.sid {
                    update.actions.push(remove(member_id, &session));
                }
                return update;
            }
            if elsewhere {
                update.actions.push(remove(member_id, &entry.session));
            }
        }
        self.change(member_id, &mut update, |states| {
            states.adopt(member_id, session);
            states.enforce_cap(member_id)
        });
        update
    }

    /// The participant `sid` left. A participant that was already replaced
    /// leaves nothing behind.
    pub fn leave(&mut self, member_id: u64, channel_id: u64, sid: &str, now: Instant) -> Update {
        self.changed_at.insert(member_id, now);
        let mut update = Update::default();
        if self.session(member_id, channel_id, sid).is_some() {
            self.change(member_id, &mut update, |states| {
                states.entries.remove(&member_id);
                Vec::new()
            });
        }
        update
    }

    /// The participant `sid` published or unpublished a track.
    pub fn track(&mut self, member_id: u64, track: Track<'_>, now: Instant) -> Update {
        self.changed_at.insert(member_id, now);
        let mut update = Update::default();
        if self
            .session(member_id, track.channel_id, track.sid)
            .is_none()
        {
            return update;
        }
        self.change(member_id, &mut update, |states| {
            if let Some(entry) = states.entries.get_mut(&member_id) {
                let tracks = match track.source {
                    Source::Camera => &mut entry.session.cameras,
                    Source::Screen => &mut entry.session.screens,
                };
                if track.published {
                    tracks.insert(track.track_sid.to_owned());
                } else {
                    tracks.remove(track.track_sid);
                }
            }
            states.enforce_cap(member_id)
        });
        update
    }

    /// A client's switches. They apply now if the member is in voice, and
    /// to their next session otherwise.
    pub fn report(&mut self, member_id: u64, switches: Switches) -> Update {
        let mut update = Update::default();
        self.change(member_id, &mut update, |states| {
            states.switches.insert(member_id, switches);
            Vec::new()
        });
        update
    }

    /// The guests watching the member's watch link, `None` when they have
    /// no live link. Announced if they are in voice.
    pub fn set_web_guests(&mut self, member_id: u64, guests: Option<u32>) -> Update {
        let mut update = Update::default();
        self.change(member_id, &mut update, |states| {
            match guests {
                Some(guests) => states.web_guests.insert(member_id, guests),
                None => states.web_guests.remove(&member_id),
            };
            Vec::new()
        });
        update
    }

    /// The member is no longer a member: they leave voice, and LiveKit is
    /// asked to disconnect them. A listing taken before `now` cannot bring
    /// them back.
    pub fn remove(&mut self, member_id: u64, now: Instant) -> Update {
        self.changed_at.insert(member_id, now);
        self.switches.remove(&member_id);
        let mut update = Update::default();
        if let Some(entry) = self.entries.get(&member_id) {
            update.actions.push(remove(member_id, &entry.session));
            self.change(member_id, &mut update, |states| {
                states.entries.remove(&member_id);
                Vec::new()
            });
        }
        update
    }

    /// The channel is gone: everyone in it leaves. A listing taken before
    /// `now` cannot bring them back.
    pub fn close(&mut self, channel_id: u64, now: Instant) -> Update {
        let members: Vec<u64> = self
            .entries
            .iter()
            .filter(|(_, entry)| entry.session.channel_id == channel_id)
            .map(|(&member_id, _)| member_id)
            .collect();
        let mut update = Update::default();
        for member_id in members {
            self.changed_at.insert(member_id, now);
            self.change(member_id, &mut update, |states| {
                states.entries.remove(&member_id);
                Vec::new()
            });
        }
        update
    }

    /// Corrects the state to what LiveKit listed, starting at `since`.
    /// Members a webhook changed after `since` keep what the webhook said.
    /// A member listed in several rooms stays in the one joined last. Every
    /// listed session is taken before the cap is applied, so the order of
    /// the listing does not decide who may share.
    pub fn reconcile(&mut self, listed: Vec<(u64, Session)>, since: Instant) -> Update {
        let mut update = Update::default();
        let mut newest = newest_sessions(listed, &mut update.actions);
        let fresh = |states: &Self, member_id: &u64| {
            states
                .changed_at
                .get(member_id)
                .is_some_and(|at| *at > since)
        };
        newest.retain(|member_id, _| !fresh(self, member_id));
        let gone = (self.entries.keys())
            .filter(|member_id| !newest.contains_key(member_id) && !fresh(self, member_id));
        let mut members: Vec<u64> = gone.copied().collect();
        members.extend(newest.keys());
        let order = self.cap_order(&newest);
        self.change_all(&members, &mut update, |states| {
            for member_id in &members {
                if !newest.contains_key(member_id) {
                    states.entries.remove(member_id);
                }
            }
            for (member_id, session) in newest {
                states.adopt(member_id, session);
            }
            states.recap(&order)
        });
        update
    }

    /// The order listed members take shares in: those already shown keep
    /// their place, and new ones queue by join time.
    fn cap_order(&self, listed: &BTreeMap<u64, Session>) -> Vec<u64> {
        let mut order: Vec<u64> = listed.keys().copied().collect();
        let shown = |id: u64| self.state(id).is_some_and(|state| state.screen);
        order.sort_by_key(|&id| (!shown(id), listed[&id].joined_at));
        order
    }

    /// Whether the member's grant should include screen sharing now, as
    /// far as the cap goes, and the channel they are in.
    pub fn screen_allowed(&self, member_id: u64) -> Option<(u64, bool)> {
        let entry = self.entries.get(&member_id)?;
        Some((entry.session.channel_id, !entry.over_cap))
    }

    /// Everyone in voice, by member id.
    pub fn snapshot(&self) -> Vec<VoiceState> {
        (self.entries.keys())
            .filter_map(|&member_id| self.state(member_id))
            .collect()
    }

    /// The member's voice state, if they are in voice.
    pub fn state(&self, member_id: u64) -> Option<VoiceState> {
        let entry = self.entries.get(&member_id)?;
        let switches = self.switches.get(&member_id).copied().unwrap_or_default();
        Some(VoiceState {
            member_id,
            channel_id: entry.session.channel_id,
            self_mute: switches.self_mute,
            self_deaf: switches.self_deaf,
            video: !entry.session.cameras.is_empty(),
            screen: shows_screen(entry),
            web_guests: self.web_guests.get(&member_id).copied(),
        })
    }

    fn session(&self, member_id: u64, channel_id: u64, sid: &str) -> Option<&Session> {
        let session = &self.entries.get(&member_id)?.session;
        (session.channel_id == channel_id && session.sid == sid).then_some(session)
    }

    /// Runs `mutate`, then records the change it made to the member's
    /// voice state and the actions it asked for.
    fn change(
        &mut self,
        member_id: u64,
        update: &mut Update,
        mutate: impl FnOnce(&mut Self) -> Vec<Action>,
    ) {
        let before = self.state(member_id);
        update.actions.extend(mutate(self));
        let after = self.state(member_id);
        update.changes.extend(change(before, after));
    }

    /// Like [`VoiceStates::change`], for several members at once.
    fn change_all(
        &mut self,
        members: &[u64],
        update: &mut Update,
        mutate: impl FnOnce(&mut Self) -> Vec<Action>,
    ) {
        let before: Vec<_> = members.iter().map(|&id| self.state(id)).collect();
        update.actions.extend(mutate(self));
        for (&member_id, before) in members.iter().zip(before) {
            update.changes.extend(change(before, self.state(member_id)));
        }
    }

    /// Takes `session` as the member's, keeping a revoked share revoked
    /// while the same participant holds it.
    fn adopt(&mut self, member_id: u64, session: Session) {
        let over_cap = self
            .entries
            .get(&member_id)
            .is_some_and(|entry| entry.over_cap && entry.session.sid == session.sid);
        self.entries.insert(member_id, Entry { session, over_cap });
    }
}

/// A track event for [`VoiceStates::track`].
#[derive(Debug, Clone, Copy)]
pub struct Track<'a> {
    pub channel_id: u64,
    /// The participant that published it.
    pub sid: &'a str,
    pub track_sid: &'a str,
    pub source: Source,
    pub published: bool,
}

/// Each member's newest session; the others are to be removed.
fn newest_sessions(
    listed: Vec<(u64, Session)>,
    removals: &mut Vec<Action>,
) -> BTreeMap<u64, Session> {
    let mut newest: BTreeMap<u64, Session> = BTreeMap::new();
    for (member_id, session) in listed {
        match newest.get(&member_id) {
            Some(kept) if kept.joined_at > session.joined_at => {
                removals.push(remove(member_id, &session));
            }
            _ => {
                if let Some(older) = newest.insert(member_id, session) {
                    removals.push(remove(member_id, &older));
                }
            }
        }
    }
    newest
}

fn remove(member_id: u64, session: &Session) -> Action {
    Action::Remove {
        channel_id: session.channel_id,
        member_id,
    }
}

fn change(before: Option<VoiceState>, after: Option<VoiceState>) -> Option<Change> {
    match (before, after) {
        (None, Some(after)) => Some(Change::Joined(after)),
        (Some(before), Some(after)) if before.channel_id != after.channel_id => {
            Some(Change::Joined(after))
        }
        (Some(before), Some(after)) => (before != after).then_some(Change::Updated(after)),
        (Some(before), None) => Some(Change::Left {
            member_id: before.member_id,
            channel_id: before.channel_id,
        }),
        (None, None) => None,
    }
}

mod cap;

use cap::shows_screen;

#[cfg(test)]
mod properties;
#[cfg(test)]
mod tests;
