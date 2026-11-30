//! Voice channels on LiveKit (`docs/spec/voice.md`): access tokens, room
//! names, and what LiveKit is asked to do as voice state changes. Who is in
//! voice is kept by the realtime hub, fed by webhooks and listings.

mod reconcile;
pub mod state;
mod webhook;
mod worker;

use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, Mutex, PoisonError};

use partycast_protocol::{ChannelKind, MediaSource, Member, Role, VoiceToken};
use rusqlite::Connection;
use tokio::sync::mpsc;

pub use reconcile::{RECONCILE_INTERVAL, reconcile, run_reconciler};
pub use webhook::routes;

use crate::db::Database;
use crate::livekit::auth::{self, ACCESS_TOKEN_TTL, Participant};
use crate::livekit::models::{Participant as Listed, Permission as LiveKitPermission};
use crate::livekit::rooms::RoomService;
use crate::livekit::{Credentials, LiveKit};
use crate::media::MediaFeatures;
use crate::permissions::{self, Permission};
use crate::realtime::Hub;
use crate::{channels, members};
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

    /// An access token for `member` to join voice channel `channel_id`.
    pub fn token(&self, member: &Member, channel_id: u64, now: u64) -> VoiceToken {
        let sources = sources(member.role, self.features);
        let room = self.names.room(channel_id);
        let identity = member.id.to_string();
        let expires_at = now + ACCESS_TOKEN_TTL;
        let participant = Participant {
            room: &room,
            identity: &identity,
            name: &member.nickname,
            sources: &sources,
            data: sends_data(member.role),
        };
        VoiceToken {
            token: auth::access_token(&self.api, participant, expires_at),
            expires_at,
            identity,
            sources,
        }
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

/// What a member of `role` may publish in a voice channel (§2), of the
/// sources the server's `features` allow.
pub fn sources(role: Role, features: MediaFeatures) -> Vec<MediaSource> {
    let permitted = [
        (Permission::Speak, MediaSource::Microphone),
        (Permission::Video, MediaSource::Camera),
        (Permission::ShareScreen, MediaSource::ScreenShare),
        (Permission::ShareScreen, MediaSource::ScreenShareAudio),
    ];
    permitted
        .into_iter()
        .filter(|&(permission, source)| {
            permissions::allows(role, permission) && features.allows(source)
        })
        .map(|(_, source)| source)
        .collect()
}

/// Whether a member of `role` may send data messages in voice: those who
/// may watch tell the sharers they watch (ADR 0020).
pub const fn sends_data(role: Role) -> bool {
    permissions::allows(role, Permission::Watch)
}

/// What a member of `role` should be able to publish now: [`sources`],
/// without screen sharing unless `screen`.
fn wanted_sources(role: Role, features: MediaFeatures, screen: bool) -> Vec<MediaSource> {
    (sources(role, features).into_iter())
        .filter(|&source| screen || !is_screen(source))
        .collect()
}

/// What a participant may publish: media sources, and data.
#[derive(Debug, PartialEq, Eq)]
struct Granted {
    sources: HashSet<MediaSource>,
    data: bool,
}

/// What the server wants a member of `role` to be able to publish now:
/// [`wanted_sources`] and data if they may watch.
fn wanted(role: Role, features: MediaFeatures, screen: bool) -> Granted {
    Granted {
        sources: wanted_sources(role, features, screen).into_iter().collect(),
        data: sends_data(role),
    }
}

/// What LiveKit lets a participant publish; `None` when it did not say.
fn granted(permission: Option<&LiveKitPermission>) -> Option<Granted> {
    let permission = permission?;
    let all = [
        MediaSource::Microphone,
        MediaSource::Camera,
        MediaSource::ScreenShare,
        MediaSource::ScreenShareAudio,
    ];
    let listed = &permission.can_publish_sources;
    let allowed = |source: MediaSource| {
        let name = auth::source_name(source).unwrap_or_default();
        listed.is_empty() || listed.iter().any(|given| given.eq_ignore_ascii_case(name))
    };
    let sources = all
        .into_iter()
        .filter(|&source| permission.can_publish && allowed(source));
    Some(Granted {
        sources: sources.collect(),
        data: permission.can_publish_data,
    })
}

const fn is_screen(source: MediaSource) -> bool {
    matches!(
        source,
        MediaSource::ScreenShare | MediaSource::ScreenShareAudio
    )
}

/// The member's role if `member_id` may be in `channel_id`: both exist, and
/// the channel is a voice channel.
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
    Ok(members::get(connection, member_id)?.map(|member| member.role))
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

    #[test]
    fn members_may_speak_use_cameras_and_share_screens() {
        let all = [
            MediaSource::Microphone,
            MediaSource::Camera,
            MediaSource::ScreenShare,
            MediaSource::ScreenShareAudio,
        ];
        for role in [
            Role::Owner,
            Role::Admin,
            Role::Moderator,
            Role::Member,
            Role::Unknown,
        ] {
            assert_eq!(sources(role, MediaFeatures::ALL), all, "{role:?}");
        }
        let voice_only = MediaFeatures {
            voice: true,
            camera: false,
            screen_share: false,
        };
        assert_eq!(sources(Role::Owner, voice_only), [MediaSource::Microphone]);
    }

    #[test]
    fn grants_read_from_livekit_treat_an_empty_list_as_every_source() {
        let permission = |can_publish, sources: &[&str]| LiveKitPermission {
            can_publish,
            can_publish_sources: sources.iter().map(|&name| name.to_owned()).collect(),
            can_publish_data: true,
        };
        let all = granted(Some(&permission(true, &[]))).unwrap();
        assert_eq!(all.sources.len(), 4);
        assert!(all.data);
        let microphone = granted(Some(&permission(true, &["MICROPHONE"]))).unwrap();
        assert_eq!(microphone.sources, HashSet::from([MediaSource::Microphone]));
        assert!(
            granted(Some(&permission(false, &[])))
                .unwrap()
                .sources
                .is_empty()
        );
        assert_eq!(granted(None), None);
        let without_screen = wanted_sources(Role::Member, MediaFeatures::ALL, false);
        assert_eq!(
            without_screen,
            [MediaSource::Microphone, MediaSource::Camera]
        );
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
