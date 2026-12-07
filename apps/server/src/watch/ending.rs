//! How links end (voice.md §8): the database row goes, with its audit entry,
//! and the room goes, which disconnects every guest. Also the announcements
//! of guest counts in voice state.

use partycast_protocol::Role;
use rusqlite::Connection;
use tokio::time::Instant;

use super::WatchRooms;
use super::store::{self, Ending};
use crate::http::AppState;
use crate::members;
use crate::permissions::{self, Permission};

/// Stops following the links' rooms and asks LiveKit to end them; announces
/// their members' guest counts.
pub(crate) fn close_rooms(state: &AppState, link_ids: &[u64]) {
    let rooms = WatchRooms::new(state.fingerprint());
    let members: Vec<u64> = state.watch.as_ref().map_or_else(Vec::new, |watch| {
        let mut rosters = watch.rosters();
        link_ids
            .iter()
            .filter_map(|&id| rosters.close(id))
            .collect()
    });
    if let Some(voice) = &state.voice {
        for &id in link_ids {
            voice.delete_room(rooms.room(id));
        }
    }
    for member_id in members {
        announce(state, member_id);
    }
}

/// Announces the member's guest count in voice state, if it changed and the
/// last announcement was long enough ago; the tick announces it otherwise.
pub(crate) fn announce(state: &AppState, member_id: u64) {
    let Some(watch) = &state.watch else {
        return;
    };
    let mut rosters = watch.rosters();
    if let Some(guests) = rosters.announce(member_id, Instant::now()) {
        // Announced under the roster's lock, so counts arrive in order.
        drop(
            state
                .hub
                .voice(|voice| voice.set_web_guests(member_id, guests)),
        );
    }
}

/// Ends the links with these ids that still exist, for these reasons.
pub(crate) async fn end_links(state: &AppState, due: Vec<(u64, Ending)>) {
    let now = state.now();
    let ids: Vec<u64> = due.iter().map(|&(id, _)| id).collect();
    let ended = state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            for (id, why) in due {
                if let Some(link) = store::get(&transaction, id)? {
                    store::end(&transaction, link, why, now)?;
                }
            }
            transaction.commit()?;
            Ok::<_, anyhow::Error>(())
        })
        .await;
    match ended {
        Ok(()) => close_rooms(state, &ids),
        Err(error) => tracing::warn!(error = format!("{error:#}"), "cannot end watch links"),
    }
}

/// Every second: ends links past their expiry or unfed for longer than the
/// grace, and announces guest counts that waited.
pub async fn sweep(state: &AppState, now: Instant) {
    let Some(watch) = &state.watch else {
        return;
    };
    let shares = |member_id| {
        let shown = state.hub.with_voice(|voice| voice.state(member_id));
        shown.is_some_and(|voice_state| voice_state.screen)
    };
    let due = watch.rosters().due((now, state.now()), shares);
    if !due.is_empty() {
        end_links(state, due).await;
    }
    let mut rosters = watch.rosters();
    for (member_id, guests) in rosters.announce_all(now) {
        drop(
            state
                .hub
                .voice(|voice| voice.set_web_guests(member_id, guests)),
        );
    }
}

/// After a member was removed, changed role or lost a device: ends their
/// link if they may no longer share a screen, and closes the rooms of links
/// of theirs that are gone, such as one their revoked key created.
pub async fn settle(state: &AppState, member_id: u64) {
    let Some(watch) = &state.watch else {
        return;
    };
    let now = state.now();
    let live = state
        .db
        .call(move |connection| keep_if_allowed(connection, member_id, now))
        .await;
    match live {
        Ok(live) => {
            let mut gone = watch.rosters().links_of(member_id);
            gone.retain(|&id| Some(id) != live);
            close_rooms(state, &gone);
        }
        Err(error) => tracing::warn!(error = format!("{error:#}"), "cannot settle watch links"),
    }
}

/// The member's live link, ended first if their role no longer allows
/// sharing a screen.
fn keep_if_allowed(
    connection: &mut Connection,
    member_id: u64,
    now: i64,
) -> anyhow::Result<Option<u64>> {
    let transaction = connection.transaction()?;
    let role = members::get(&transaction, member_id)?.map_or(Role::NewMember, |m| m.role);
    let mut link = store::of_member(&transaction, member_id)?;
    if let Some(ended) = link.filter(|_| !permissions::allows(role, Permission::ShareScreen)) {
        store::end(&transaction, ended, Ending::Permission, now)?;
        link = None;
    }
    transaction.commit()?;
    Ok(link.map(|link| link.id))
}
