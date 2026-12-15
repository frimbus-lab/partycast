//! Voice against a real LiveKit in a container (ADR 0009), shared by two
//! PartyCast servers the way a host runs several communities on one LiveKit.
//! Needs Docker: `mise run test:livekit`.

use std::net::SocketAddr;
use std::time::Duration;

use axum::http::{Method, StatusCode};
use futures_util::StreamExt;
use partycast_protocol::{Channel, Role, VoiceToken};
use partycast_server::livekit::rooms::RoomService;
use partycast_server::media::MediaConfig;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;

use crate::common;

use common::media::{MediaServer, Participant, eventually};
use common::realtime::{Socket, connect, listen, quiet, serve};
use common::{Client, Server, state};

/// A PartyCast server on a shared LiveKit, an admin and a voice channel.
struct Community {
    server: Server,
    address: SocketAddr,
    admin: Client,
    channel: Channel,
    /// The server's LiveKit API key.
    key: &'static str,
}

impl Community {
    async fn on(media: &MediaServer, key: &'static str, features: MediaConfig) -> Self {
        let server = Server::with_features(Some(&media.for_server(key)), features);
        let address = listen(&server).await;
        let admin = server.new_member().role(Role::Admin).create().await;
        let channel = server.new_channel(&admin).voice().create().await;
        Self {
            server,
            address,
            admin,
            channel,
            key,
        }
    }

    fn url(&self) -> String {
        format!("http://{}", self.address)
    }

    fn room(&self) -> String {
        self.server.room(self.channel.id)
    }

    /// The admin joins the voice channel through this server's `/rtc` proxy.
    async fn join(&self, camera: bool) -> Participant {
        let tag = self.server.key_tag(&self.admin, self.channel.id).await;
        let who = (self.admin.id, tag.as_str());
        Participant::join(&self.url(), self.key, &self.room(), who, camera).await
    }

    async fn watch(&self) -> Socket {
        connect(self.address, &self.admin, Value::Null).await.0
    }

    fn rooms(&self, media: &MediaServer) -> RoomService {
        RoomService::new(&media.for_server(self.key))
    }
}

/// Voice with cameras and screen sharing, as the switches default to, and
/// watch links.
const EVERYTHING: MediaConfig = MediaConfig {
    voice: true,
    camera: None,
    screen_share: None,
    watch_links: true,
    watch_guests: None,
};

/// One LiveKit and the communities on it, each with its own key and every
/// media feature.
async fn communities<const N: usize>(keys: [&'static str; N]) -> (MediaServer, [Community; N]) {
    communities_with(keys.map(|key| (key, EVERYTHING))).await
}

/// One LiveKit and the communities on it, each with its own key and media.
async fn communities_with<const N: usize>(
    setups: [(&'static str, MediaConfig); N],
) -> (MediaServer, [Community; N]) {
    let mut media = MediaServer::reserve();
    let mut communities = Vec::new();
    for (key, features) in setups {
        communities.push(Community::on(&media, key, features).await);
    }
    let addresses: Vec<SocketAddr> = communities.iter().map(|c| c.address).collect();
    media.start(&setups.map(|(key, _)| key), &addresses).await;
    let Ok(communities) = communities.try_into() else {
        unreachable!("one community per key")
    };
    (media, communities)
}

/// The next frame of `kind`, skipping others, within 20 seconds.
async fn frame_of(socket: &mut Socket, kind: &str) -> Value {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
    loop {
        let frame = tokio::time::timeout_at(deadline, socket.next()).await;
        let frame = frame.unwrap_or_else(|_| panic!("no {kind} within 20 seconds"));
        let frame = frame.unwrap_or_else(|| panic!("the stream ended before {kind}"));
        if let Message::Text(text) = frame.unwrap_or_else(|e| panic!("before {kind}: {e}")) {
            let frame: Value = serde_json::from_str(&text).unwrap();
            if frame["type"] == kind {
                return frame;
            }
        }
    }
}

/// The status of a plain HTTP GET, without an HTTP client dependency.
async fn status_of(address: SocketAddr, path: &str) -> u16 {
    let mut stream = TcpStream::connect(address).await.unwrap();
    let request = format!("GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    response[9..12].parse().unwrap()
}

/// LiveKit's own check of a token and its grant, without joining.
async fn validates(community: &Community, token: &str) -> bool {
    let path = format!("/rtc/validate?access_token={token}");
    status_of(community.address, &path).await == 200
}

#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn livekit_accepts_tokens_for_every_feature_set() {
    let with = |camera, screen_share| MediaConfig {
        voice: true,
        camera: Some(camera),
        screen_share: Some(screen_share),
        watch_links: false,
        watch_guests: None,
    };
    let setups = [
        ("voice", with(false, false)),
        ("camera", with(true, false)),
        ("screens", with(false, true)),
        ("everything", with(true, true)),
    ];
    let (_media, communities) = communities_with(setups).await;
    for (community, expected) in communities.iter().zip([1, 2, 3, 4]) {
        let (server, admin) = (&community.server, &community.admin);
        let (status, body) = server.voice_token(admin, community.channel.id).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let token: VoiceToken = serde_json::from_value(body).unwrap();
        assert_eq!(token.sources.len(), expected, "{}", community.key);
        assert!(
            validates(community, &token.token).await,
            "{}",
            community.key
        );
        assert!(!validates(community, &format!("{}x", token.token)).await);
    }
}

#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn two_servers_share_one_livekit_without_mixing_their_rooms() {
    let (media, [amigos, vizinhos]) = communities(["amigos", "vizinhos"]).await;
    // Both servers number their first voice channel and member alike.
    assert_eq!(amigos.channel.id, vizinhos.channel.id);
    assert_eq!(amigos.admin.id, vizinhos.admin.id);
    assert_ne!(amigos.room(), vizinhos.room());
    let (mut on_amigos, mut on_vizinhos) = (amigos.watch().await, vizinhos.watch().await);

    let ana = amigos.join(true).await;
    let joined = frame_of(&mut on_amigos, "voiceJoined").await;
    assert_eq!(joined["voiceState"]["channelId"], json!(amigos.channel.id));
    let camera = frame_of(&mut on_amigos, "voiceUpdated").await;
    assert_eq!(camera["voiceState"]["video"], true);
    // The other server received the same webhooks and ignored them.
    quiet(&mut on_vizinhos, Duration::from_millis(500)).await;

    let bia = vizinhos.join(false).await;
    frame_of(&mut on_vizinhos, "voiceJoined").await;
    quiet(&mut on_amigos, Duration::from_millis(500)).await;

    // LiveKit does not separate rooms by key: each key sees every room,
    // which is why room names carry the server's fingerprint.
    let seen_by_vizinhos = vizinhos.rooms(&media).list_rooms().await.unwrap();
    assert!(
        seen_by_vizinhos.contains(&amigos.room()),
        "{seen_by_vizinhos:?}"
    );

    ana.leave().await;
    let left = frame_of(&mut on_amigos, "voiceLeft").await;
    assert_eq!(left["memberId"], json!(amigos.admin.id));
    quiet(&mut on_vizinhos, Duration::from_millis(500)).await;
    bia.leave().await;
    frame_of(&mut on_vizinhos, "voiceLeft").await;
}

#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn a_restarted_server_finds_who_is_in_voice() {
    let (media, [amigos]) = communities(["amigos"]).await;
    let mut watcher = amigos.watch().await;
    let _ana = amigos.join(false).await;
    frame_of(&mut watcher, "voiceJoined").await;
    // A new process on the same data: its event stream starts empty.
    let restarted = state(amigos.server.dir.path(), Some(&media.for_server("amigos")));
    let address = serve(restarted.clone()).await;
    let (_socket, ready) = connect(address, &amigos.admin, Value::Null).await;
    assert_eq!(ready["voice"], json!([]));
    partycast_server::voice::reconcile(&restarted)
        .await
        .unwrap();
    let (_socket, ready) = connect(address, &amigos.admin, Value::Null).await;
    assert_eq!(
        ready["voice"][0]["memberId"],
        json!(amigos.admin.id),
        "{ready}"
    );
}

#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn joining_a_second_channel_ends_the_first_session() {
    let (media, [amigos]) = communities(["amigos"]).await;
    let mut watcher = amigos.watch().await;
    let _first = amigos.join(false).await;
    frame_of(&mut watcher, "voiceJoined").await;
    let lounge = amigos
        .server
        .new_channel(&amigos.admin)
        .voice()
        .create()
        .await;
    let lounge_room = amigos.server.room(lounge.id);
    let (url, id) = (amigos.url(), amigos.admin.id);
    let tag = amigos.server.key_tag(&amigos.admin, lounge.id).await;
    let _second = Participant::join(&url, "amigos", &lounge_room, (id, &tag), false).await;
    let moved = frame_of(&mut watcher, "voiceJoined").await;
    assert_eq!(moved["voiceState"]["channelId"], json!(lounge.id));
    let (rooms, first_room) = (amigos.rooms(&media), amigos.room());
    eventually("the first session ends", || async {
        rooms
            .list_participants(&first_room)
            .await
            .unwrap()
            .is_empty()
    })
    .await;
}

#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn deleting_a_channel_ends_its_room() {
    let (media, [amigos]) = communities(["amigos"]).await;
    let mut watcher = amigos.watch().await;
    let _ana = amigos.join(false).await;
    frame_of(&mut watcher, "voiceJoined").await;
    let path = format!("/channels/{}", amigos.channel.id);
    let deleted = amigos
        .server
        .act(&amigos.admin, Method::DELETE, &path, Value::Null)
        .await;
    assert_eq!(deleted.0, StatusCode::NO_CONTENT);
    frame_of(&mut watcher, "voiceLeft").await;
    let (rooms, room) = (amigos.rooms(&media), amigos.room());
    eventually("the room closes", || async {
        !rooms.list_rooms().await.unwrap().contains(&room)
    })
    .await;
}

/// The screen-share cap revokes a source; LiveKit must then end the track.
#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn revoking_a_source_ends_its_track() {
    let (media, [amigos]) = communities(["amigos"]).await;
    let mut watcher = amigos.watch().await;
    let _ana = amigos.join(true).await;
    frame_of(&mut watcher, "voiceJoined").await;
    let camera = frame_of(&mut watcher, "voiceUpdated").await;
    assert_eq!(camera["voiceState"]["video"], true);
    let identity = amigos.admin.id.to_string();
    let microphone = [partycast_protocol::MediaSource::Microphone];
    let rooms = amigos.rooms(&media);
    rooms
        .set_sources(&amigos.room(), &identity, &microphone, true)
        .await
        .unwrap();
    let ended = frame_of(&mut watcher, "voiceUpdated").await;
    assert_eq!(ended["voiceState"]["video"], false);
}

/// Only this server's tokens name members; LiveKit's own CLI, holding a key,
/// can join as anyone, and the server removes it.
#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn a_stranger_in_a_room_is_removed() {
    let (media, [amigos]) = communities(["amigos"]).await;
    let (rooms, room) = (amigos.rooms(&media), amigos.room());
    let _guest = Participant::join_as_stranger(&amigos.url(), "amigos", &room, "guest").await;
    eventually("the stranger is removed", || async {
        let participants = rooms.list_participants(&room).await.unwrap();
        !participants.iter().any(|p| p.identity == "guest")
    })
    .await;
}

/// Reconciliation sends a grant again when LiveKit's differs: a camera on a
/// server without cameras ends.
#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn reconciliation_corrects_a_grant_livekit_holds() {
    let no_camera = MediaConfig {
        camera: Some(false),
        ..EVERYTHING
    };
    let (_media, [amigos]) = communities_with([("amigos", no_camera)]).await;
    let mut watcher = amigos.watch().await;
    // The CLI signs its own token, with every source.
    let _ana = amigos.join(true).await;
    frame_of(&mut watcher, "voiceJoined").await;
    let camera = frame_of(&mut watcher, "voiceUpdated").await;
    assert_eq!(camera["voiceState"]["video"], true);
    partycast_server::voice::reconcile(&amigos.server.state)
        .await
        .unwrap();
    let ended = frame_of(&mut watcher, "voiceUpdated").await;
    assert_eq!(ended["voiceState"]["video"], false);
}

/// Reconciliation also restores the data grant viewers tell sharers with
/// (ADR 0020) when LiveKit's has drifted from it.
#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn reconciliation_restores_the_data_grant() {
    let (media, [amigos]) = communities(["amigos"]).await;
    let mut watcher = amigos.watch().await;
    let _ana = amigos.join(false).await;
    frame_of(&mut watcher, "voiceJoined").await;
    let (rooms, room) = (amigos.rooms(&media), amigos.room());
    let identity = amigos.admin.id.to_string();
    let microphone = [partycast_protocol::MediaSource::Microphone];
    let data_granted = || async {
        let participants = rooms.list_participants(&room).await.unwrap();
        let ana = participants.iter().find(|p| p.identity == identity);
        ana.and_then(|p| p.permission.as_ref())
            .map(|p| p.can_publish_data)
    };
    rooms
        .set_sources(&room, &identity, &microphone, false)
        .await
        .unwrap();
    eventually("the data grant drifts", || async {
        data_granted().await == Some(false)
    })
    .await;
    partycast_server::voice::reconcile(&amigos.server.state)
        .await
        .unwrap();
    eventually("the data grant is restored", || async {
        data_granted().await == Some(true)
    })
    .await;
}
