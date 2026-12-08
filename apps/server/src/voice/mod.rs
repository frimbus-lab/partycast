//! Voice channels on LiveKit (`docs/spec/voice.md`): access tokens, room
//! names, and what LiveKit is asked to do as voice state changes. Who is in
//! voice is kept by the realtime hub, fed by webhooks and listings.

mod grants;
mod key_tag;
mod reconcile;
pub mod state;
mod webhook;
mod worker;

use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, Mutex, PoisonError};

use partycast_protocol::{ChannelKind, Member, Role, VoiceToken};
use rusqlite::Connection;
use tokio::sync::mpsc;

pub use reconcile::{RECONCILE_INTERVAL, reconcile, run_reconciler};
pub use webhook::routes;

use crate::db::Database;
use crate::livekit::auth::{self, ACCESS_TOKEN_TTL, Participant};
use crate::livekit::models::Participant as Listed;
use crate::livekit::rooms::RoomService;
use crate::livekit::{Credentials, LiveKit};
use crate::media::MediaFeatures;
use crate::permissions::{self, Permission};
use crate::realtime::Hub;
use crate::{channels, devices, members, server_profile};
pub use grants::{sends_data, sources};
use state::{Action, Session, Source};
use worker::{Job, Worker};

/// Webhook ids remembered to refuse replays: more than LiveKit sends while
/// a webhook's signature is valid, at any plausible pace.
const SEEN_EVENTS: usize = 4096;

#[derive(Debug)]
pub struct Voice {
    rooms: RoomService,
    api: Credentials,
    webhook: Credentials,
    names: RoomNames,
    features: MediaFeatures,
    seen: Mutex<Seen>,
    jobs: mpsc::Sender<Job>,
}

impl Voice {
    /// Voice on `livekit` for the server with fingerprint `fingerprint`,
    /// offering `features`. Its calls to LiveKit run on a task of the
    /// current Tokio runtime, which reads roles from `db` and voice state
    /// from `hub`.
    pub fn new(
        livekit: &LiveKit,
        fingerprint: &str,
        features: MediaFeatures,
        (db, hub): (Database, Arc<Hub>),
    ) -> Self {
        let rooms = RoomService::new(livekit);
        let names = RoomNames::new(fingerprint);
        let (jobs, queue) = mpsc::channel(worker::QUEUE);
        let worker = Worker {
            rooms: rooms.clone(),
            names: names.clone(),
            features,
            db,
            hub,
            retry: jobs.downgrade(),
        };
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(worker.run(queue));
        }
        Self {
            rooms,
            api: livekit.api.clone(),
            webhook: livekit.webhook.clone(),
            names,
            features,
            seen: Mutex::default(),
            jobs,
        }
    }

    /// An access token for `member`, signed in with key `key_id`, to join
    /// voice channel `channel_id`.
    ///
    /// # Errors
    /// Fails when no randomness is available.
    pub fn token(
        &self,
        (member, key_id): (&Member, u64),
        channel_id: u64,
        now: u64,
    ) -> anyhow::Result<VoiceToken> {
        let sources = sources(member.role, self.features);
        let room = self.names.room(channel_id);
        let identity = member.id.to_string();
        let expires_at = now + ACCESS_TOKEN_TTL;
        let tag = key_tag::tag(self.api.secret.expose(), key_id)?;
        let participant = Participant {
            room: &room,
            identity: &identity,
            name: &member.nickname,
            metadata: &tag,
            sources: &sources,
            data: sends_data(member.role),
            subscribe: true,
            hidden: false,
            room_limit: None,
        };
        Ok(VoiceToken {
            token: auth::access_token(&self.api, participant, expires_at),
            expires_at,
            identity,
            sources,
        })
    }

    /// Whether `tag`, a participant's metadata, names a key member
    /// `member_id` still signs in with.
    ///
    /// # Errors
    /// Fails on a database error.
    fn key_enrolled(
        &self,
        connection: &Connection,
        member_id: u64,
        tag: &str,
    ) -> rusqlite::Result<bool> {
        let secret = self.api.secret.expose();
        let keys = devices::key_ids(connection, member_id)?;
        Ok(keys.into_iter().any(|key| key_tag::names(secret, tag, key)))
    }

    /// Asks LiveKit to end the voice channel's room.
    pub fn close(&self, channel_id: u64) {
        self.queue(Job::Close(channel_id));
    }

    /// Asks LiveKit to carry out `actions`, in order after earlier ones.
    pub fn perform(&self, actions: Vec<Action>) {
        for action in actions {
            self.queue(Job::Act(action));
        }
    }

    /// Asks LiveKit to disconnect a participant whose identity is no member.
    fn remove_stranger(&self, channel_id: u64, identity: &str) {
        let identity = identity.to_owned();
        self.queue(Job::RemoveStranger {
            channel_id,
            identity,
        });
    }

    /// Asks LiveKit to disconnect `identity` from `room`, a watch room.
    pub fn remove_from(&self, room: String, identity: String) {
        self.queue(Job::RemoveFrom { room, identity });
    }

    /// Asks LiveKit to end `room`, a watch room, trying again a few times if
    /// it fails or the queue is full (voice.md §8).
    pub fn delete_room(&self, room: String) {
        worker::queue_deletion(&self.jobs, room, 0);
    }

    /// Asks LiveKit to create `room`, a watch room, letting at most `limit`
    /// participants in.
    pub fn create_room(&self, room: String, limit: u32) {
        self.queue(Job::CreateRoom { room, limit });
    }

    /// Asks LiveKit to set the metadata of `room`, a watch room.
    pub fn set_room_metadata(&self, room: String, metadata: String) {
        self.queue(Job::RoomMetadata { room, metadata });
    }

    /// Whether `tag`, a participant's metadata, names key `key_id`.
    pub(crate) fn tag_names(&self, tag: &str, key_id: u64) -> bool {
        key_tag::names(self.api.secret.expose(), tag, key_id)
    }

    /// A fresh key tag for key `key_id` (§2).
    ///
    /// # Errors
    /// Fails when no randomness is available.
    pub(crate) fn key_tag(&self, key_id: u64) -> anyhow::Result<String> {
        key_tag::tag(self.api.secret.expose(), key_id)
    }

    /// The media features the server offers.
    pub(crate) const fn features(&self) -> MediaFeatures {
        self.features
    }

    /// The server's LiveKit credentials, which sign access tokens.
    pub(crate) const fn credentials(&self) -> &Credentials {
        &self.api
    }

    /// The room listing, for the reconciliation of watch rooms.
    pub(crate) const fn room_service(&self) -> &RoomService {
        &self.rooms
    }

    fn queue(&self, job: Job) {
        if let Err(error) = self.jobs.try_send(job) {
            tracing::warn!(%error, "LiveKit work is backed up; reconciliation will catch up");
        }
    }

    /// Whether `id` is a webhook not seen before; remembers it.
    fn first_sighting(&self, id: &str) -> bool {
        let mut seen = self.seen.lock().unwrap_or_else(PoisonError::into_inner);
        seen.insert(id)
    }
}

/// The member's role if `member_id` may be in `channel_id`: both exist, the
/// channel is a voice channel, and the member may join voice and sees the
/// channel, neither of which a new member does (ADR 0024). The webhook and
/// the reconciliation with LiveKit admit by it.
fn may_join(
    connection: &Connection,
    member_id: u64,
    channel_id: u64,
) -> rusqlite::Result<Option<Role>> {
    let voice = channels::get(connection, channel_id)?
        .is_some_and(|channel| channel.kind == ChannelKind::Voice);
    if !voice {
        return Ok(None);
    }
    let welcome = server_profile::welcome_channel(connection)?;
    let role = members::get(connection, member_id)?.map(|member| member.role);
    Ok(role.filter(|&role| {
        permissions::allows(role, Permission::JoinVoice)
            && permissions::sees_channel(role, welcome, channel_id)
    }))
}

/// A participant LiveKit described, in channel `channel_id`.
fn session(channel_id: u64, participant: &Listed) -> Session {
    let tracks = |wanted: Source| {
        (participant.tracks.iter())
            .filter(|track| source(&track.source) == Some(wanted))
            .map(|track| track.sid.clone())
            .collect()
    };
    Session {
        channel_id,
        sid: participant.sid.clone(),
        joined_at: participant.joined_at_ms,
        cameras: tracks(Source::Camera),
        screens: tracks(Source::Screen),
    }
}

/// The voice state flag a LiveKit track source sets, if any.
fn source(name: &str) -> Option<Source> {
    match name {
        "CAMERA" => Some(Source::Camera),
        "SCREEN_SHARE" => Some(Source::Screen),
        _ => None,
    }
}

/// Room names: `<fingerprint>-voice-<channel id>`. The fingerprint keeps the
/// rooms of servers sharing one LiveKit apart, because LiveKit does not
/// separate rooms by API key.
#[derive(Debug, Clone)]
pub struct RoomNames {
    prefix: String,
}

impl RoomNames {
    pub fn new(fingerprint: &str) -> Self {
        Self {
            prefix: format!("{fingerprint}-voice-"),
        }
    }

    pub fn room(&self, channel_id: u64) -> String {
        format!("{}{channel_id}", self.prefix)
    }

    /// The channel of one of this server's rooms; `None` for any other room.
    pub fn channel(&self, room: &str) -> Option<u64> {
        decimal_id(room.strip_prefix(&self.prefix)?)
    }
}

/// A positive id written in canonical decimal, as in room names and
/// participant identities.
pub fn decimal_id(text: &str) -> Option<u64> {
    let canonical = !text.starts_with('0') && text.bytes().all(|byte| byte.is_ascii_digit());
    text.parse().ok().filter(|_| canonical)
}

/// Recently seen webhook ids, oldest first.
#[derive(Debug, Default)]
struct Seen {
    order: VecDeque<String>,
    ids: HashSet<String>,
}

impl Seen {
    fn insert(&mut self, id: &str) -> bool {
        if self.ids.contains(id) {
            return false;
        }
        if self.order.len() == SEEN_EVENTS
            && let Some(oldest) = self.order.pop_front()
        {
            self.ids.remove(&oldest);
        }
        self.order.push_back(id.to_owned());
        self.ids.insert(id.to_owned());
        true
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    #[test]
    fn room_names_belong_to_one_server() {
        let names = RoomNames::new("pc1-abc");
        assert_eq!(names.room(12), "pc1-abc-voice-12");
        assert_eq!(names.channel("pc1-abc-voice-12"), Some(12));
        for other in [
            "pc1-xyz-voice-12",
            "pc1-abc-voice-012",
            "pc1-abc-voice-",
            "pc1-abc-voice-1x",
            "pc1-abc-voice-0",
        ] {
            assert_eq!(names.channel(other), None, "{other}");
        }
    }

    #[test]
    fn replayed_webhooks_are_recognized_and_old_ids_forgotten() {
        let mut seen = Seen::default();
        assert!(seen.insert("EV_a"));
        assert!(!seen.insert("EV_a"));
        for n in 0..SEEN_EVENTS {
            seen.insert(&format!("EV_{n}"));
        }
        assert!(seen.insert("EV_a"), "forgotten after {SEEN_EVENTS} others");
    }

    proptest! {
        #[test]
        fn rooms_name_their_channel(fingerprint in "pc1-[a-z2-7]{32}", channel in 1..u64::MAX) {
            let names = RoomNames::new(&fingerprint);
            prop_assert_eq!(names.channel(&names.room(channel)), Some(channel));
            prop_assert_eq!(decimal_id(&channel.to_string()), Some(channel));
        }
    }
}
