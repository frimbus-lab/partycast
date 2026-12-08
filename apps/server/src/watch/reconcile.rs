//! Brings watch rooms in line with live links, at start-up and with every
//! reconciliation of voice (voice.md §8): links past their expiry or whose
//! member may no longer share a screen end, rooms without a live link are
//! deleted, and anyone who may not be in a room is removed, guests over the
//! cap last.

use std::collections::{BTreeMap, BTreeSet};

use partycast_protocol::Role;
use rusqlite::Connection;
use tokio::time::Instant;

use super::events::{only_publishes, only_subscribes};
use super::roster::{Guest, Listing, Publisher};
use super::store::{self, Ending, Link};
use super::{WatchRooms, code, ending};
use crate::http::AppState;
use crate::livekit::models::{Participant, Room};
use crate::members;
use crate::permissions::{self, Permission};
use crate::voice::Voice;

/// Live links by id, and the highest link id ever issued when they were read.
type Live = (BTreeMap<u64, Link>, u64);

/// Lists this server's watch rooms and corrects them and the links.
///
/// # Errors
/// Fails when LiveKit cannot be listed or the database fails.
pub async fn reconcile(state: &AppState) -> anyhow::Result<()> {
    let Some(voice) = state.voice.clone() else {
        return Ok(());
    };
    let since = Instant::now();
    let (live, newest) = live_links(state).await?;
    // Before asking LiveKit, so links survive a restart while it is down.
    follow(state, (&live, newest), since);
    let rooms = WatchRooms::new(state.fingerprint());
    let mut unlisted: BTreeSet<u64> = live.keys().copied().collect();
    for listed in voice.room_service().rooms().await? {
        let Some(link_id) = rooms.link(&listed.name) else {
            continue;
        };
        let Some(link) = live.get(&link_id) else {
            voice.delete_room(listed.name);
            continue;
        };
        unlisted.remove(&link_id);
        correct(state, &voice, (link, &listed), since).await?;
    }
    recreate(state, &voice, &unlisted);
    Ok(())
}

/// Removes who may not be in the room LiveKit `listed` for live `link`, in a
/// listing that began at `since`, and takes the rest, and the count its
/// metadata shows, as the room's.
async fn correct(
    state: &AppState,
    voice: &Voice,
    (link, listed): (&Link, &Room),
    since: Instant,
) -> anyhow::Result<()> {
    let participants = voice.room_service().list_participants(&listed.name).await?;
    let listing = sort(state, voice, (link, &listed.name), participants);
    if let Some(watch) = &state.watch {
        let mut rosters = watch.rosters();
        rosters.listed(link.id, listing, since);
        rosters.metadata_listed(link.id, ending::count_in(&listed.metadata), since);
        drop(rosters);
        ending::announce(state, link.member_id);
    }
    Ok(())
}

/// Creates again, with their participant limit, the rooms of live links that
/// LiveKit no longer holds, such as after it restarted, before anyone joins
/// them again; their guest counts are written again at the next tick. A room
/// a join creates gets the limit from the token anyway. A link that ended
/// meanwhile is no longer followed, and gets no room.
fn recreate(state: &AppState, voice: &Voice, link_ids: &BTreeSet<u64>) {
    let Some(watch) = &state.watch else {
        return;
    };
    let rooms = WatchRooms::new(state.fingerprint());
    for &link_id in link_ids {
        let mut rosters = watch.rosters();
        if rosters.member(link_id).is_some() {
            voice.create_room(rooms.room(link_id), watch.room_limit());
            // Queued after the room, so the count reaches the new room.
            rosters.rewrite(link_id);
        }
    }
}

/// The live links, after ending those past their expiry or whose member may
/// no longer share a screen. None while the server offers no watch links.
async fn live_links(state: &AppState) -> anyhow::Result<Live> {
    if state.watch.is_none() {
        return Ok((BTreeMap::new(), 0));
    }
    let now = state.now();
    state
        .db
        .call(move |connection| keep_valid(connection, now))
        .await
}

fn keep_valid(connection: &mut Connection, now: i64) -> anyhow::Result<Live> {
    let transaction = connection.transaction()?;
    let mut live = BTreeMap::new();
    for link in store::all(&transaction)? {
        let role = members::get(&transaction, link.member_id)?.map_or(Role::NewMember, |m| m.role);
        if link.expires_at <= now {
            store::end(&transaction, link, Ending::Expired, now)?;
        } else if !permissions::allows(role, Permission::ShareScreen) {
            store::end(&transaction, link, Ending::Permission, now)?;
        } else {
            live.insert(link.id, link);
        }
    }
    let newest = transaction
        .query_row(
            "SELECT seq FROM sqlite_sequence WHERE name = 'watch_links'",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);
    transaction.commit()?;
    Ok((live, newest))
}

/// The room's participants who may be there; everyone else is removed: a
/// member other than the link's, one without the tag of the link's key, a
/// participant LiveKit lets do more than its token would, a stranger, and
/// the guests who joined last beyond the cap.
fn sort(
    state: &AppState,
    voice: &Voice,
    (link, room): (&Link, &str),
    participants: Vec<Participant>,
) -> Listing {
    let mut listing = Listing::default();
    let mut guests = Vec::new();
    for participant in participants {
        let identity = participant.identity.clone();
        let granted = participant.permission.as_ref();
        if identity == link.member_id.to_string()
            && voice.tag_names(&participant.metadata, link.key_id)
            && only_publishes(granted)
        {
            listing.publisher = participant.is_active().then(|| publisher(&participant));
        } else if code::is_guest(&identity) && only_subscribes(granted) {
            guests.push(participant);
        } else {
            voice.remove_from(room.to_owned(), identity);
        }
    }
    guests.sort_by_key(|guest| guest.joined_at_ms);
    let cap = state.watch.as_ref().map_or(0, |watch| watch.cap_usize());
    for (index, guest) in guests.into_iter().enumerate() {
        if index >= cap {
            voice.remove_from(room.to_owned(), guest.identity);
            continue;
        }
        let admitted = Guest {
            sid: guest.sid,
            joined_at: guest.joined_at_ms,
        };
        listing.guests.insert(guest.identity, admitted);
    }
    listing
}

fn publisher(participant: &Participant) -> Publisher {
    let screens = (participant.tracks.iter())
        .filter(|track| track.source == "SCREEN_SHARE")
        .map(|track| track.sid.clone());
    Publisher {
        sid: participant.sid.clone(),
        screens: screens.collect(),
    }
}

/// Follows every live link's room, as after a restart, and stops following
/// the rooms of links that ended, such as by their member's removal. A link
/// created after the links were read, with an id above `newest`, is kept.
fn follow(state: &AppState, (live, newest): (&BTreeMap<u64, Link>, u64), since: Instant) {
    let Some(watch) = &state.watch else {
        return;
    };
    let gone: Vec<u64> = {
        let mut rosters = watch.rosters();
        for link in live.values() {
            rosters.open(link, since);
        }
        let followed = rosters.links().into_iter();
        followed
            .filter(|id| !live.contains_key(id) && *id <= newest)
            .collect()
    };
    ending::close_rooms(state, &gone);
    for member_id in live.values().map(|link| link.member_id) {
        ending::announce(state, member_id);
    }
}
