//! Watch links against a real LiveKit in a container (voice.md §8, ADR 0038):
//! what LiveKit lets a guest's token do. LiveKit's CLI joins through a
//! [`TokenProxy`] that swaps the token it signs for one PartyCast issued.
//! Needs Docker: `mise run test:livekit`.

use std::net::SocketAddr;

use axum::http::{Method, StatusCode};
use data_encoding::BASE64;
use partycast_protocol::{Channel, Role, WatchLink, WatchToken};
use partycast_server::livekit::rooms::RoomService;
use partycast_server::livekit::{auth, jwt};
use partycast_server::media::MediaConfig;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::common;

use common::media::{MediaServer, Participant, WEBHOOK_KEY, eventually};
use common::realtime::listen;
use common::token_proxy::TokenProxy;
use common::voice::track_event;
use common::{Client, Server, credentials};

const KEY: &str = "amigos";

/// A server offering watch links on a real LiveKit, and a member whose live
/// link a participant feeds with LiveKit's looping demo video.
struct Watched {
    media: MediaServer,
    server: Server,
    channel: Channel,
    link: WatchLink,
    _feed: Participant,
}

impl Watched {
    async fn start() -> Self {
        Self::with_cap(None).await
    }

    /// With at most `cap` guests per link, the default if `None`.
    async fn with_cap(cap: Option<u32>) -> Self {
        let mut media = MediaServer::reserve();
        let features = MediaConfig {
            voice: true,
            watch_links: true,
            watch_guests: cap,
            ..MediaConfig::default()
        };
        let server = Server::with_features(Some(&media.for_server(KEY)), features);
        let address = listen(&server).await;
        let ana = server.new_member().role(Role::Admin).create().await;
        let channel = server.new_channel(&ana).voice().create().await;
        media.start(&[KEY], &[address]).await;
        let link = create_link(&server, &ana, channel.id).await;
        let feed = feed(&media, &server, &link).await;
        Self {
            media,
            server,
            channel,
            link,
            _feed: feed,
        }
    }

    fn room(&self) -> String {
        format!("{}-watch-{}", self.server.state.fingerprint(), self.link.id)
    }

    fn rooms(&self) -> RoomService {
        RoomService::new(&self.media.for_server(KEY))
    }

    /// A guest's token, as the watch page asks for it.
    async fn guest_token(&self) -> WatchToken {
        let body = json!({ "code": self.link.code, "name": "Zé" });
        let (status, body) = self.server.post("/watch-tokens", body).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        serde_json::from_value(body).unwrap()
    }

    /// LiveKit's CLI joins as a guest, with a guest's token, asking for
    /// `room`, with `options`, once it logs `ready`.
    async fn guest(&self, room: &str, options: &[&str], ready: &str) -> (WatchToken, Participant) {
        let token = self.guest_token().await;
        let guest = self.join_with(&token, room, options, Some(ready)).await;
        (token, guest)
    }

    /// LiveKit's CLI joins `room` with the guest's `token` and `options`,
    /// once it logs `ready`, or at once without.
    async fn join_with(
        &self,
        token: &WatchToken,
        room: &str,
        options: &[&str],
        ready: Option<&str>,
    ) -> Participant {
        let proxy = TokenProxy::start(self.media.signaling(), token.token.clone()).await;
        let mut all = vec!["--identity".to_owned(), token.identity.clone()];
        all.extend(options.iter().map(|&option| option.to_owned()));
        match ready {
            Some(ready) => Participant::start(&proxy.url, KEY, room, all, ready).await,
            None => Participant::spawn(&proxy.url, KEY, room, all).await,
        }
    }

    /// The identities in `room`, as LiveKit lists them.
    async fn identities(&self, room: &str) -> Vec<String> {
        let listed = self.rooms().list_participants(room).await.unwrap();
        listed.into_iter().map(|p| p.identity).collect()
    }
}

/// The member shows a screen share in voice, as LiveKit's webhooks report it,
/// and creates a watch link.
async fn create_link(server: &Server, ana: &Client, channel_id: u64) -> WatchLink {
    let joined = server.joined(ana, channel_id, "EV_join").await;
    let signer = credentials(WEBHOOK_KEY);
    assert_eq!(server.webhook(&signer, &joined).await, StatusCode::OK);
    let room = server.room(channel_id);
    let who = ana.id.to_string();
    let screen = track_event("EV_screen", "track_published", &room, &who, "SCREEN_SHARE");
    assert_eq!(server.webhook(&signer, &screen).await, StatusCode::OK);
    let (status, body) = server
        .act(ana, Method::POST, "/watch-links", Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    serde_json::from_value(body).unwrap()
}

/// The member's participant in the watch room, publishing LiveKit's demo
/// video. The CLI cannot label a track a screen share, so its token is the
/// member's watch token with any source allowed instead of the three: the
/// same identity, key tag and room, still subscribing to nothing and sending
/// no data, which the server checks before it admits the participant.
async fn feed(media: &MediaServer, server: &Server, link: &WatchLink) -> Participant {
    let secret = credentials(KEY).secret;
    let mut claims: Value = jwt::verify(&link.publish.token, secret.expose()).unwrap();
    claims["video"]
        .as_object_mut()
        .unwrap()
        .remove("canPublishSources");
    let token = jwt::sign(&claims, secret.expose());
    let proxy = TokenProxy::start(media.signaling(), token).await;
    let room = format!("{}-watch-{}", server.state.fingerprint(), link.id);
    let options = vec![
        "--identity".to_owned(),
        link.publish.identity.clone(),
        "--publish-demo".to_owned(),
    ];
    Participant::start(&proxy.url, KEY, &room, options, "connected to room").await
}

#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn a_guest_receives_the_members_share_in_the_watch_room() {
    let watched = Watched::start().await;
    let (token, _guest) = watched
        .guest(&watched.room(), &["--auto-subscribe"], "track subscribed")
        .await;
    let identities = watched.identities(&watched.room()).await;
    assert!(identities.contains(&token.identity), "{identities:?}");
    assert!(
        identities.contains(&watched.link.publish.identity),
        "{identities:?}"
    );
}

#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn livekit_refuses_a_guests_track_and_its_grant_sends_no_data() {
    let watched = Watched::start().await;
    let room = watched.room();
    let (token, _publisher) = watched
        .guest(&room, &["--publish-demo"], "connected to room")
        .await;
    eventually("LiveKit refuses the guest's track", || async {
        let logs = watched.media.logs().await;
        logs.lines().any(|line| {
            line.contains("no permission to publish track") && line.contains(&token.identity)
        })
    })
    .await;
    let listed = watched.rooms().list_participants(&room).await.unwrap();
    let guest = listed
        .iter()
        .find(|p| p.identity == token.identity)
        .unwrap();
    assert!(guest.tracks.is_empty(), "{guest:?}");
    let permission = guest.permission.as_ref().unwrap();
    assert!(
        !permission.can_publish && !permission.can_publish_data,
        "{permission:?}"
    );
    assert!(permission.can_subscribe);
}

#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn a_guests_data_reaches_nobody() {
    let watched = Watched::start().await;
    let room = watched.room();
    let (_, listener) = watched
        .guest(&room, &["--auto-subscribe"], "track subscribed")
        .await;
    let (sender, _talker) = watched
        .guest(
            &room,
            &["--publish-data", "from-guest"],
            "connected to room",
        )
        .await;
    // The server's own message is the sign that data flows to the listener.
    send_data(&watched.media, &room, "from-the-server").await;
    eventually("the listener receives the server's message", || async {
        listener.logs().await.contains("received data")
    })
    .await;
    let logs = listener.logs().await;
    let from_guest = logs
        .lines()
        .any(|line| line.contains("received data") && line.contains(&sender.identity));
    assert!(!from_guest, "{logs}");
}

#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn a_guests_token_joins_no_voice_room() {
    let watched = Watched::start().await;
    let voice_room = watched.server.room(watched.channel.id);
    let (token, _guest) = watched.guest(&voice_room, &[], "connected to room").await;
    // Whatever room the client asks for, the token's room is the one joined.
    eventually("the guest is in the watch room", || async {
        watched
            .identities(&watched.room())
            .await
            .contains(&token.identity)
    })
    .await;
    let in_voice = watched.rooms().list_participants(&voice_room).await;
    let in_voice: Vec<String> = in_voice
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.identity)
        .collect();
    assert!(!in_voice.contains(&token.identity), "{in_voice:?}");
}

/// With the room full, LiveKit itself refuses a further guest before any
/// media flows, whatever token they hold, and still lets the member in again:
/// the room holds the member and the cap's guests (ADR 0038).
#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn livekit_refuses_a_guest_beyond_the_cap_and_lets_the_member_back() {
    let watched = Watched::with_cap(Some(1)).await;
    let room = watched.room();
    // Asked for while the link has room, as someone holding a token can.
    let late = watched.guest_token().await;
    let (first, _watching) = watched
        .guest(&room, &["--auto-subscribe"], "track subscribed")
        .await;
    let refused = watched
        .join_with(&late, &room, &["--auto-subscribe"], None)
        .await;
    eventually("LiveKit refuses the guest beyond the cap", || async {
        let logs = watched.media.logs().await;
        logs.lines().any(|line| {
            line.contains("exceeded its max participants") && line.contains(&late.identity)
        })
    })
    .await;
    assert!(!refused.logs().await.contains("track subscribed"));
    let _back = feed(&watched.media, &watched.server, &watched.link).await;
    let identities = watched.identities(&room).await;
    assert!(identities.contains(&first.identity), "{identities:?}");
    assert!(!identities.contains(&late.identity), "{identities:?}");
    assert!(
        identities.contains(&watched.link.publish.identity),
        "{identities:?}"
    );
}

/// A room LiveKit lost, as when it restarts, and that a guest's join creates
/// again, gets the limit from the guest's token.
#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn a_watch_room_a_guests_join_creates_has_the_limit() {
    let watched = Watched::with_cap(Some(3)).await;
    let room = watched.room();
    watched.rooms().delete_room(&room).await.unwrap();
    let (_, _guest) = watched.guest(&room, &[], "connected to room").await;
    let rooms = watched.rooms().rooms().await.unwrap();
    let created = rooms.iter().find(|listed| listed.name == room).unwrap();
    assert_eq!(created.max_participants, 4, "{rooms:?}");
}

/// Sends `text` to everyone in `room` with `RoomService.SendData`, signed
/// with the server's key.
async fn send_data(media: &MediaServer, room: &str, text: &str) {
    let now = u64::try_from(partycast_server::db::unix_time()).unwrap();
    let token = auth::api_token(&credentials(KEY), room, now);
    let body = json!({ "room": room, "data": BASE64.encode(text.as_bytes()), "kind": "RELIABLE" });
    let body = body.to_string();
    let address: SocketAddr = media.signaling();
    let request = format!(
        "POST /twirp/livekit.RoomService/SendData HTTP/1.1\r\nHost: {address}\r\n\
         Authorization: Bearer {token}\r\nContent-Type: application/json\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let mut stream = TcpStream::connect(address).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    assert!(response.starts_with("HTTP/1.1 200"), "{response}");
}
