//! `POST /livekit/webhook`: LiveKit reports joins, leaves and tracks
//! (`docs/spec/voice.md` §4).

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::header::AUTHORIZATION;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use tokio::time::Instant;

use super::state::{Action, Session, Track};
use super::{Voice, decimal_id, may_join, session, source};
use crate::db::unix_time;
use crate::http::AppState;
use crate::livekit::WEBHOOK_PATH;
use crate::livekit::auth::verify_webhook;
use crate::livekit::models::{Participant, Track as LiveKitTrack, WebhookEvent};

/// The route exists with or without voice; without it, it answers 404.
pub fn routes() -> Router<AppState> {
    Router::new().route(WEBHOOK_PATH, post(receive))
}

/// Verifies a webhook and applies it. Events for other servers' rooms and
/// repeated events are accepted and ignored.
async fn receive(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> StatusCode {
    let Some(voice) = state.voice.clone() else {
        return StatusCode::NOT_FOUND;
    };
    let authorization = headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok());
    let now = u64::try_from(unix_time()).unwrap_or_default();
    if let Err(refused) = verify_webhook(authorization, &body, &voice.webhook, now) {
        // Anyone can post here, so a refusal is not worth a warning.
        tracing::debug!(?refused, "refused a LiveKit webhook");
        return StatusCode::UNAUTHORIZED;
    }
    let Ok(event) = serde_json::from_slice::<WebhookEvent>(&body) else {
        return StatusCode::BAD_REQUEST;
    };
    let room = event.room.as_ref().map(|room| room.name.clone());
    let Some(room) = room.and_then(|room| Room::of(&state, &voice, &room)) else {
        return StatusCode::OK;
    };
    // LiveKit gives every event an id; one without cannot be told apart.
    if !event.id.is_empty() && voice.first_sighting(&event.id) {
        match room {
            Room::Voice(channel_id) => {
                let actions = apply(&state, &voice, channel_id, event).await;
                voice.perform(actions);
            }
            Room::Watch(link_id) => crate::watch::apply_event(&state, link_id, event).await,
        }
    }
    StatusCode::OK
}

/// One of this server's rooms. Rooms of other servers on the same LiveKit
/// are none of these.
enum Room {
    /// A voice channel's, by channel id.
    Voice(u64),
    /// A watch link's, by link id (voice.md §8). No rule of voice applies.
    Watch(u64),
}

impl Room {
    fn of(state: &AppState, voice: &Voice, name: &str) -> Option<Self> {
        if let Some(channel_id) = voice.names.channel(name) {
            return Some(Self::Voice(channel_id));
        }
        crate::watch::WatchRooms::new(state.fingerprint())
            .link(name)
            .map(Self::Watch)
    }
}

/// Applies an event about the room of `channel_id`.
async fn apply(
    state: &AppState,
    voice: &Arc<Voice>,
    channel_id: u64,
    event: WebhookEvent,
) -> Vec<Action> {
    if event.event == "room_finished" {
        return state
            .hub
            .voice(|voice| voice.close(channel_id, Instant::now()));
    }
    let Some(participant) = &event.participant else {
        return Vec::new();
    };
    // Only this server's tokens name members: anyone else is removed.
    if decimal_id(&participant.identity).is_none() {
        if event.event == "participant_joined" {
            voice.remove_stranger(channel_id, &participant.identity);
        }
        return Vec::new();
    }
    participant_event(state, voice, channel_id, event).await
}

/// Applies a webhook about one participant of the channel's room.
async fn participant_event(
    state: &AppState,
    voice: &Arc<Voice>,
    channel_id: u64,
    event: WebhookEvent,
) -> Vec<Action> {
    let Some(participant) = event.participant else {
        return Vec::new();
    };
    // Only this server's tokens name members; anyone else is not shown.
    let Some(member_id) = decimal_id(&participant.identity) else {
        return Vec::new();
    };
    let now = Instant::now();
    match event.event.as_str() {
        "participant_joined" => {
            let joining = Joining::of(member_id, channel_id, &participant);
            join(state, Arc::clone(voice), joining, now).await
        }
        "participant_left" | "participant_connection_aborted" => state
            .hub
            .voice(|voice| voice.leave(member_id, channel_id, &participant.sid, now)),
        "track_published" | "track_unpublished" => {
            let published = event.event == "track_published";
            let track_event = TrackEvent {
                member_id,
                channel_id,
                participant: &participant,
                published,
            };
            track(state, track_event, event.track, now)
        }
        _ => Vec::new(),
    }
}

/// A participant that joined: the member, their voice session, and the key
/// tag their token carried.
struct Joining {
    member_id: u64,
    session: Session,
    tag: String,
}

impl Joining {
    fn of(member_id: u64, channel_id: u64, participant: &Participant) -> Self {
        Self {
            member_id,
            session: session(channel_id, participant),
            tag: participant.metadata.clone(),
        }
    }
}

/// Admits a member to a voice channel if they may be there and their token's
/// key is still theirs, checked under the database lock so a join cannot
/// follow the channel's deletion or the key's revocation. Anyone else is
/// removed from the room.
async fn join(state: &AppState, voice: Arc<Voice>, joining: Joining, now: Instant) -> Vec<Action> {
    let Joining {
        member_id,
        session,
        tag,
    } = joining;
    let channel_id = session.channel_id;
    let joined = state
        .write(move |connection, hub| {
            let may = may_join(connection, member_id, channel_id)?.is_some();
            if may && voice.key_enrolled(connection, member_id, &tag)? {
                Ok(hub.voice(|voice| voice.join(member_id, session, now)))
            } else {
                Ok(vec![Action::Remove {
                    channel_id,
                    member_id,
                }])
            }
        })
        .await;
    joined.unwrap_or_else(|error| {
        tracing::warn!(?error, member_id, "cannot admit a member to voice");
        Vec::new()
    })
}

/// Who published or unpublished a track, and which.
#[derive(Clone, Copy)]
struct TrackEvent<'a> {
    member_id: u64,
    channel_id: u64,
    participant: &'a Participant,
    published: bool,
}

fn track(
    state: &AppState,
    event: TrackEvent<'_>,
    track: Option<LiveKitTrack>,
    now: Instant,
) -> Vec<Action> {
    let Some((source, track)) = track.and_then(|track| Some((source(&track.source)?, track)))
    else {
        return Vec::new();
    };
    let track = Track {
        channel_id: event.channel_id,
        sid: &event.participant.sid,
        track_sid: &track.sid,
        source,
        published: event.published,
    };
    state
        .hub
        .voice(|voice| voice.track(event.member_id, track, now))
}
