//! Who is in each live link's watch room, as LiveKit reports it; since when
//! nobody has shared into it; the guest counts announced in voice state, at
//! most once a second for each member; and the counts written into each
//! room's metadata for guests, at most once a second for each room
//! (voice.md §8).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::time::Duration;

use tokio::time::Instant;

use super::store::{Ending, Link};

/// How long a link lives without its member sharing into its room: a
/// reconnect's grace, also for a link nobody has shared into yet.
pub const GRACE: Duration = Duration::from_secs(60);
/// The shortest time between two guest counts announced for a member.
pub const ANNOUNCE_EVERY: Duration = Duration::from_secs(1);

/// The member's participant in a watch room.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Publisher {
    /// LiveKit's participant id, new for every connection.
    pub sid: String,
    /// Ids of the screen-share video tracks it publishes.
    pub screens: BTreeSet<String>,
}

/// A guest's participant in a watch room.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Guest {
    pub sid: String,
    /// Unix milliseconds; when the room is over its cap, the latest go.
    pub joined_at: u64,
}

#[derive(Debug)]
struct Room {
    member_id: u64,
    expires_at: i64,
    publisher: Option<Publisher>,
    guests: BTreeMap<String, Guest>,
    /// Since when nobody has shared into the room; `None` while someone does.
    unfed_since: Option<Instant>,
    /// When a webhook last changed the room, so a listing taken before that
    /// cannot undo it.
    changed_at: Instant,
    /// The guest count the room's metadata holds, as last written or listed;
    /// `None` when it may hold none.
    written: Option<u32>,
    /// When the count was last written.
    written_at: Option<Instant>,
}

/// The guest count last announced for a member, and when.
#[derive(Debug, Clone, Copy)]
struct Shown {
    guests: Option<u32>,
    at: Instant,
}

#[derive(Debug, Default)]
pub struct Rosters {
    rooms: HashMap<u64, Room>,
    shown: HashMap<u64, Shown>,
}

impl Rosters {
    /// Starts following a live link's room, if it is not followed already.
    /// Nobody shares into it yet, so its grace starts `now`.
    pub fn open(&mut self, link: &Link, now: Instant) {
        self.rooms.entry(link.id).or_insert_with(|| Room {
            member_id: link.member_id,
            expires_at: link.expires_at,
            publisher: None,
            guests: BTreeMap::new(),
            unfed_since: Some(now),
            changed_at: now,
            written: None,
            written_at: None,
        });
    }

    /// Stops following a link's room. Returns its member.
    pub fn close(&mut self, link_id: u64) -> Option<u64> {
        self.rooms.remove(&link_id).map(|room| room.member_id)
    }

    /// The member of a followed link.
    pub fn member(&self, link_id: u64) -> Option<u64> {
        self.rooms.get(&link_id).map(|room| room.member_id)
    }

    /// The followed links, by id.
    pub fn links(&self) -> Vec<u64> {
        self.rooms.keys().copied().collect()
    }

    /// The followed links of `member_id`.
    pub fn links_of(&self, member_id: u64) -> Vec<u64> {
        (self.rooms.iter())
            .filter(|(_, room)| room.member_id == member_id)
            .map(|(&id, _)| id)
            .collect()
    }

    /// Guests in a followed link's room.
    pub fn guests(&self, link_id: u64) -> Option<usize> {
        self.rooms.get(&link_id).map(|room| room.guests.len())
    }

    /// The member's participant joined; it replaces any earlier one.
    pub fn member_joined(&mut self, link_id: u64, sid: &str, now: Instant) {
        self.change(link_id, now, |room| {
            room.publisher = Some(Publisher {
                sid: sid.to_owned(),
                screens: BTreeSet::new(),
            });
        });
    }

    /// The member's participant `sid` left, unless another replaced it.
    pub fn member_left(&mut self, link_id: u64, sid: &str, now: Instant) {
        self.change(link_id, now, |room| {
            if room.publisher.as_ref().is_some_and(|p| p.sid == sid) {
                room.publisher = None;
            }
        });
    }

    /// The member's participant `sid` published or unpublished a screen.
    pub fn screen(&mut self, link_id: u64, (sid, track): (&str, &str), published: bool) {
        let now = Instant::now();
        self.change(link_id, now, |room| {
            let Some(current) = room.publisher.as_mut().filter(|p| p.sid == sid) else {
                return;
            };
            if published {
                current.screens.insert(track.to_owned());
            } else {
                current.screens.remove(track);
            }
        });
    }

    /// Admits a guest if the room is followed and has room under `cap`, or
    /// already counts them. Returns whether they may stay.
    pub fn admit(&mut self, link_id: u64, (identity, guest): (&str, Guest), cap: usize) -> bool {
        let now = Instant::now();
        let mut admitted = false;
        self.change(link_id, now, |room| {
            if room.guests.contains_key(identity) || room.guests.len() < cap {
                room.guests.insert(identity.to_owned(), guest);
                admitted = true;
            }
        });
        admitted
    }

    /// The guest's participant `sid` left, unless another replaced it.
    pub fn guest_left(&mut self, link_id: u64, identity: &str, sid: &str) {
        self.change(link_id, Instant::now(), |room| {
            if room
                .guests
                .get(identity)
                .is_some_and(|guest| guest.sid == sid)
            {
                room.guests.remove(identity);
            }
        });
    }

    /// LiveKit closed the room: nobody is in it. Its metadata went with it,
    /// and a room a join creates again starts without any; there is nothing
    /// to write until a guest comes, which changes the count.
    pub fn emptied(&mut self, link_id: u64, now: Instant) {
        self.change(link_id, now, |room| {
            room.publisher = None;
            room.guests.clear();
            room.written = Some(0);
        });
    }

    /// Takes a listing of the room that began at `since`, unless a webhook
    /// changed the room after that.
    pub fn listed(&mut self, link_id: u64, listing: Listing, since: Instant) {
        if let Some(room) = self.rooms.get_mut(&link_id)
            && room.changed_at <= since
        {
            room.publisher = listing.publisher;
            room.guests = listing.guests;
        }
    }

    /// What LiveKit listed, in a listing that began at `since`, as the guest
    /// count in the room's metadata: `None` for none, as in a room it created
    /// again. Unless the count was written after that, it is written again at
    /// the next tick if it differs.
    pub fn metadata_listed(&mut self, link_id: u64, shown: Option<u32>, since: Instant) {
        if let Some(room) = self.rooms.get_mut(&link_id)
            && room.written_at.is_none_or(|at| at <= since)
        {
            room.written = shown;
        }
    }

    /// LiveKit holds the link's room anew, without metadata: the count is
    /// written again at the next tick.
    pub fn rewrite(&mut self, link_id: u64) {
        if let Some(room) = self.rooms.get_mut(&link_id) {
            room.written = None;
        }
    }

    /// The rooms whose metadata should now show a new guest count: it differs
    /// from what the metadata holds, and the last was written at least
    /// [`ANNOUNCE_EVERY`] ago. They then count as written.
    pub fn metadata_due(&mut self, now: Instant) -> Vec<(u64, u32)> {
        let mut due = Vec::new();
        for (&link_id, room) in &mut self.rooms {
            let guests = u32::try_from(room.guests.len()).unwrap_or(u32::MAX);
            let spaced = room.written_at.is_none_or(|at| now - at >= ANNOUNCE_EVERY);
            if room.written != Some(guests) && spaced {
                room.written = Some(guests);
                room.written_at = Some(now);
                due.push((link_id, guests));
            }
        }
        due
    }

    fn change(&mut self, link_id: u64, now: Instant, change: impl FnOnce(&mut Room)) {
        if let Some(room) = self.rooms.get_mut(&link_id) {
            change(room);
            room.changed_at = now;
        }
    }
}

/// A watch room's participants as LiveKit lists them, after removals.
#[derive(Debug, Default)]
pub struct Listing {
    pub publisher: Option<Publisher>,
    pub guests: BTreeMap<String, Guest>,
}

impl Rosters {
    /// The links that end now: past their expiry at Unix time `unix_now`, or
    /// unfed for longer than [`GRACE`]. A room is fed while its member's
    /// participant publishes a screen share and `shares(member)`: they show
    /// one in voice.
    pub fn due(
        &mut self,
        (now, unix_now): (Instant, i64),
        shares: impl Fn(u64) -> bool,
    ) -> Vec<(u64, Ending)> {
        let mut due = Vec::new();
        for (&link_id, room) in &mut self.rooms {
            let publishing = room
                .publisher
                .as_ref()
                .is_some_and(|p| !p.screens.is_empty());
            if publishing && shares(room.member_id) {
                room.unfed_since = None;
            } else {
                room.unfed_since.get_or_insert(now);
            }
            let unfed = room.unfed_since.is_some_and(|since| now - since >= GRACE);
            if room.expires_at <= unix_now {
                due.push((link_id, Ending::Expired));
            } else if unfed {
                due.push((link_id, Ending::NotSharing));
            }
        }
        due
    }

    /// The guest count to show for the member: present while they have a
    /// followed link.
    fn wanted(&self, member_id: u64) -> Option<u32> {
        (self.rooms.values())
            .filter(|room| room.member_id == member_id)
            .map(|room| u32::try_from(room.guests.len()).unwrap_or(u32::MAX))
            .max()
    }

    /// The member's guest count, if it changed since the last announced and
    /// that was at least [`ANNOUNCE_EVERY`] ago; it then counts as announced.
    pub fn announce(&mut self, member_id: u64, now: Instant) -> Option<Option<u32>> {
        let wanted = self.wanted(member_id);
        let shown = self.shown.get(&member_id);
        let changed = shown.map_or(wanted.is_some(), |shown| shown.guests != wanted);
        let spaced = shown.is_none_or(|shown| now - shown.at >= ANNOUNCE_EVERY);
        (changed && spaced).then(|| {
            let shown = Shown {
                guests: wanted,
                at: now,
            };
            self.shown.insert(member_id, shown);
            wanted
        })
    }

    /// [`Rosters::announce`] for every member with a link or a count shown.
    pub fn announce_all(&mut self, now: Instant) -> Vec<(u64, Option<u32>)> {
        let mut members: BTreeSet<u64> = self.shown.keys().copied().collect();
        members.extend(self.rooms.values().map(|room| room.member_id));
        let announced = (members.into_iter())
            .filter_map(|member| Some((member, self.announce(member, now)?)))
            .collect();
        // Forget members without a link once nothing is left to announce.
        self.shown
            .retain(|_, shown| shown.guests.is_some() || now - shown.at < ANNOUNCE_EVERY);
        announced
    }
}

#[cfg(test)]
mod tests;
