//! LiveKit's webhooks about a watch room (voice.md §8): only the link's
//! member, with the tag of the link's key, and guests under the cap may be
//! in it. Anyone else is removed as they join.

use std::sync::Arc;

use partycast_protocol::Role;
use tokio::time::Instant;

use super::roster::Guest;
use super::{Watch, WatchRooms, code, ending, store};
use crate::http::AppState;
use crate::livekit::models::{Participant, Permission as Granted, WebhookEvent};
use crate::permissions::{self, Permission};
use crate::voice::{Voice, decimal_id};
use crate::{api::ApiError, members};

/// One event about the watch room of link `link_id`.
struct Event<'a> {
    link_id: u64,
    kind: &'a str,
    participant: &'a Participant,
}

/// Applies an event about the watch room of link `link_id`.
pub async fn apply(state: &AppState, link_id: u64, event: WebhookEvent) {
    let Some(voice) = state.voice.clone() else {
        return;
    };
    let room = WatchRooms::new(state.fingerprint()).room(link_id);
    let Some(watch) = state.watch.clone() else {
        // Watch links are off: nobody may be in a watch room.
        if event.event == "participant_joined" {
            voice.delete_room(room);
        }
        return;
    };
    if event.event == "room_finished" {
        watch.rosters().emptied(link_id, Instant::now());
    } else if let Some(participant) = &event.participant {
        let one = Event {
            link_id,
            kind: event.event.as_str(),
            participant,
        };
        participant_event(state, (&watch, &voice), &room, &one, event.track.as_ref()).await;
    }
    // The roster's lock is released before announcing, which takes it again.
    let member = watch.rosters().member(link_id);
    if let Some(member_id) = member {
        ending::announce(state, member_id);
    }
}

/// Sends an event to the rules for guests, for the member, or, for anyone
/// else joining, removes them.
async fn participant_event(
    state: &AppState,
    (watch, voice): (&Watch, &Voice),
    room: &str,
    event: &Event<'_>,
    track: Option<&crate::livekit::models::Track>,
) {
    let identity = &event.participant.identity;
    if code::is_guest(identity) {
        guest_event(watch, voice, room, event);
    } else if let Some(member_id) = decimal_id(identity) {
        member_event(state, member_id, room, event, track).await;
    } else if event.kind == "participant_joined" {
        voice.remove_from(room.to_owned(), identity.clone());
    }
}

/// A guest joined or left. One joins if the link is live, they may only
/// subscribe, they are hidden, and fewer guests than the cap are in the room.
fn guest_event(watch: &Watch, voice: &Voice, room: &str, event: &Event<'_>) {
    let Event {
        link_id,
        kind,
        participant,
    } = *event;
    let identity = participant.identity.as_str();
    match kind {
        "participant_joined" => {
            let guest = Guest {
                sid: participant.sid.clone(),
                joined_at: participant.joined_at_ms,
            };
            let cap = watch.cap_usize();
            let admitted = only_subscribes(participant.permission.as_ref())
                && watch.rosters().admit(link_id, (identity, guest), cap);
            if !admitted {
                voice.remove_from(room.to_owned(), identity.to_owned());
            }
        }
        "participant_left" | "participant_connection_aborted" => {
            watch
                .rosters()
                .guest_left(link_id, identity, &participant.sid);
        }
        _ => {}
    }
}

/// Whether LiveKit lets a guest publish nothing at all and hides it from the
/// room's other participants, as the server's guest tokens grant. A token
/// signed elsewhere with the API key may grant more, or show the guest to
/// the others; its participant is removed.
pub(super) fn only_subscribes(granted: Option<&Granted>) -> bool {
    granted
        .is_none_or(|granted| !granted.can_publish && !granted.can_publish_data && granted.hidden)
}

/// Whether LiveKit lets the member's participant publish only, as the
/// server's watch tokens grant.
pub(super) fn only_publishes(granted: Option<&Granted>) -> bool {
    granted.is_none_or(|granted| !granted.can_subscribe && !granted.can_publish_data)
}

/// The member joined, left, or published or unpublished a track.
async fn member_event(
    state: &AppState,
    member_id: u64,
    room: &str,
    event: &Event<'_>,
    track: Option<&crate::livekit::models::Track>,
) {
    let (Some(watch), Some(voice)) = (state.watch.clone(), state.voice.clone()) else {
        return;
    };
    let Event {
        link_id,
        kind,
        participant,
    } = *event;
    let sid = participant.sid.as_str();
    match kind {
        "participant_joined" => {
            if !admit_member(state, (watch, Arc::clone(&voice)), member_id, event).await {
                voice.remove_from(room.to_owned(), participant.identity.clone());
            }
        }
        "participant_left" | "participant_connection_aborted" => {
            watch.rosters().member_left(link_id, sid, Instant::now());
        }
        "track_published" | "track_unpublished" => {
            if let Some(track) = track.filter(|track| track.source == "SCREEN_SHARE") {
                let published = kind == "track_published";
                watch
                    .rosters()
                    .screen(link_id, (sid, &track.sid), published);
            }
        }
        _ => {}
    }
}

/// Whether member `member_id` may publish into the room of live link
/// `link_id` with a token tagged `tag`: the link is theirs, the tag names its
/// key, and they may share a screen.
fn may_publish(
    connection: &rusqlite::Connection,
    voice: &Voice,
    (member_id, link_id): (u64, u64),
    tag: &str,
    now: i64,
) -> rusqlite::Result<bool> {
    let link = store::get(connection, link_id)?;
    let role = members::get(connection, member_id)?.map_or(Role::NewMember, |m| m.role);
    let theirs = link.is_some_and(|link| {
        link.member_id == member_id && link.expires_at > now && voice.tag_names(tag, link.key_id)
    });
    Ok(theirs && permissions::allows(role, Permission::ShareScreen))
}

/// Admits the member's participant if the link is live and theirs, its
/// token carries the tag of the link's key, they may share a screen, and
/// LiveKit lets it only publish. Checked under the database lock, so a join
/// cannot follow the link's end.
async fn admit_member(
    state: &AppState,
    (watch, voice): (Arc<Watch>, Arc<Voice>),
    member_id: u64,
    event: &Event<'_>,
) -> bool {
    let (link_id, sid) = (event.link_id, event.participant.sid.clone());
    let tag = event.participant.metadata.clone();
    let granted = only_publishes(event.participant.permission.as_ref());
    let now = state.now();
    let admitted = state
        .db
        .call(move |connection| {
            let may = may_publish(connection, &voice, (member_id, link_id), &tag, now)?;
            let admitted = may && granted && watch.rosters().member(link_id) == Some(member_id);
            if admitted {
                watch.rosters().member_joined(link_id, &sid, Instant::now());
            }
            Ok::<_, ApiError>(admitted)
        })
        .await;
    admitted.unwrap_or_else(|error| {
        tracing::warn!(
            ?error,
            member_id,
            "cannot admit a member to their watch room"
        );
        false
    })
}
