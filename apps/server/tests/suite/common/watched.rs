//! A watch link on a real LiveKit in a container (voice.md §8, ADR 0038), for
//! `tests/suite/livekit_watch.rs`: a server offering watch links, a member whose
//! live link LiveKit's CLI feeds, and guests that join with the tokens the
//! server issues. The CLI joins through a [`TokenProxy`] that swaps the
//! token it signs for one PartyCast issued.

use std::net::SocketAddr;

use axum::http::{Method, StatusCode};
use partycast_protocol::{Channel, Role, WatchLink, WatchToken};
use partycast_server::livekit::jwt;
use partycast_server::livekit::rooms::RoomService;
use partycast_server::media::MediaConfig;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use super::media::{MediaServer, Participant, WEBHOOK_KEY};
use super::realtime::listen;
use super::token_proxy::TokenProxy;
use super::voice::track_event;
use super::{Client, Server, credentials};

pub const KEY: &str = "amigos";

/// A server offering watch links on a real LiveKit, and a member whose live
/// link a participant feeds with LiveKit's looping demo video.
pub struct Watched {
    pub media: MediaServer,
    pub server: Server,
    pub channel: Channel,
    pub link: WatchLink,
    pub feed: Option<Participant>,
}

impl Watched {
    pub async fn start() -> Self {
        Self::with_cap(None).await
    }

    /// With at most `cap` guests per link, the default if `None`.
    pub async fn with_cap(cap: Option<u32>) -> Self {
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
        let mut watched = Self {
            media,
            server,
            channel,
            link,
            feed: None,
        };
        watched.feed = Some(watched.feed().await);
        watched
    }

    pub fn room(&self) -> String {
        format!("{}-watch-{}", self.server.state.fingerprint(), self.link.id)
    }

    pub fn rooms(&self) -> RoomService {
        RoomService::new(&self.media.for_server(KEY))
    }

    /// A guest's token, as the watch page asks for it: with the code alone.
    pub async fn guest_token(&self) -> WatchToken {
        let body = json!({ "code": self.link.code });
        let (status, body) = self.server.post("/watch-tokens", body).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        serde_json::from_value(body).unwrap()
    }

    /// LiveKit's CLI joins as a guest, with a guest's token, asking for
    /// `room`, with `options`, once it logs `ready`.
    pub async fn guest(
        &self,
        room: &str,
        options: &[&str],
        ready: &str,
    ) -> (WatchToken, Participant) {
        let token = self.guest_token().await;
        let guest = self.join_with(&token, room, options, Some(ready)).await;
        (token, guest)
    }

    /// LiveKit's CLI joins `room` with the guest's `token` and `options`,
    /// once it logs `ready`, or at once without.
    pub async fn join_with(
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
    pub async fn identities(&self, room: &str) -> Vec<String> {
        let listed = self.rooms().list_participants(room).await.unwrap();
        listed.into_iter().map(|p| p.identity).collect()
    }

    /// The member's participant in the watch room, publishing LiveKit's demo
    /// video. The CLI cannot label a track a screen share, so its token is
    /// the member's watch token with any source allowed instead of the
    /// three: the same identity, key tag and room, still subscribing to
    /// nothing and sending no data, which the server checks before it admits
    /// the participant.
    pub async fn feed(&self) -> Participant {
        let secret = credentials(KEY).secret;
        let mut claims: Value = jwt::verify(&self.link.publish.token, secret.expose()).unwrap();
        claims["video"]
            .as_object_mut()
            .unwrap()
            .remove("canPublishSources");
        let token = jwt::sign(&claims, secret.expose());
        let proxy = TokenProxy::start(self.media.signaling(), token).await;
        let options = vec![
            "--identity".to_owned(),
            self.link.publish.identity.clone(),
            "--publish-demo".to_owned(),
        ];
        Participant::start(&proxy.url, KEY, &self.room(), options, "connected to room").await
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

/// Calls LiveKit's `RoomService` `method` with `body` and the bearer `token`,
/// as any client that holds a token can; returns the HTTP response.
pub async fn twirp(media: &MediaServer, method: &str, token: &str, body: &Value) -> String {
    let body = body.to_string();
    let address: SocketAddr = media.signaling();
    let request = format!(
        "POST /twirp/livekit.RoomService/{method} HTTP/1.1\r\nHost: {address}\r\n\
         Authorization: Bearer {token}\r\nContent-Type: application/json\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let mut stream = TcpStream::connect(address).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    response
}
