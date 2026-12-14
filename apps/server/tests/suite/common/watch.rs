//! Watch link helpers (voice.md §8): a server offering them on a fake
//! LiveKit, a member sharing a screen, and webhooks about watch rooms.

use axum::http::{Method, StatusCode};
use partycast_protocol::{Channel, Role, WatchLink};
use partycast_server::media::MediaConfig;
use serde_json::{Value, json};

use super::fake_livekit::FakeLiveKit;
use super::voice::{event, metadata, tagged, track_event};
use super::{Client, Response, Server, credentials, livekit};

/// A server offering watch links with at most `cap` guests, on a fake
/// LiveKit, with an admin and a voice channel.
pub struct Watching {
    pub server: Server,
    pub livekit: FakeLiveKit,
    pub admin: Client,
    pub channel: Channel,
}

impl Watching {
    pub async fn start(cap: u32) -> Self {
        let media = MediaConfig {
            voice: true,
            watch_links: true,
            watch_guests: Some(cap),
            ..MediaConfig::default()
        };
        Self::with(media).await
    }

    pub async fn with(media: MediaConfig) -> Self {
        let fake = FakeLiveKit::start().await;
        let server = Server::with_features(Some(&livekit(fake.url.clone(), "server")), media);
        let admin = server.new_member().role(Role::Admin).create().await;
        let channel = server.new_channel(&admin).voice().create().await;
        Self {
            server,
            livekit: fake,
            admin,
            channel,
        }
    }

    /// `client` joins the voice channel and shares a screen, as LiveKit's
    /// webhooks report it; `tag` keeps event ids apart.
    pub async fn share(&self, client: &Client, tag: &str) {
        let joined = self
            .server
            .joined(client, self.channel.id, &format!("EV_{tag}_j"))
            .await;
        assert_eq!(self.hook(&joined).await, StatusCode::OK);
        let room = self.server.room(self.channel.id);
        let id = format!("EV_{tag}_s");
        let screen = track_event(
            &id,
            "track_published",
            &room,
            &client.id.to_string(),
            "SCREEN_SHARE",
        );
        assert_eq!(self.hook(&screen).await, StatusCode::OK);
    }

    /// `client` shares a screen and creates a watch link.
    pub async fn live_link(&self, client: &Client, tag: &str) -> WatchLink {
        self.share(client, tag).await;
        let (status, body) = self.create(client).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        serde_json::from_value(body).unwrap()
    }

    pub async fn create(&self, client: &Client) -> Response {
        self.server
            .act(client, Method::POST, "/watch-links", Value::Null)
            .await
    }

    pub async fn end(&self, client: &Client, link_id: u64) -> Response {
        let path = format!("/watch-links/{link_id}");
        self.server
            .act(client, Method::DELETE, &path, Value::Null)
            .await
    }

    /// A guest asks to watch, without a session.
    pub async fn guest_token(&self, code: &str) -> Response {
        let body = json!({ "code": code });
        self.server.post("/watch-tokens", body).await
    }

    /// The watch room of link `link_id`.
    pub fn room(&self, link_id: u64) -> String {
        format!("{}-watch-{link_id}", self.server.state.fingerprint())
    }

    /// Posts `event`, signed as LiveKit signs webhooks.
    pub async fn hook(&self, event: &Value) -> StatusCode {
        self.server.webhook(&credentials("server"), event).await
    }

    /// The member of `link` joins its room with the token it came with, and
    /// publishes a screen share there.
    pub async fn publish(&self, link: &WatchLink, tag: &str) {
        let (room, who) = (self.room(link.id), link.publish.identity.as_str());
        let joined = event(
            &format!("EV_{tag}_wj"),
            "participant_joined",
            &room,
            who,
            "PA_w",
        );
        let joined = tagged(joined, &metadata(&link.publish.token));
        assert_eq!(self.hook(&only_publishing(joined)).await, StatusCode::OK);
        let mut screen = track_event(
            &format!("EV_{tag}_ws"),
            "track_published",
            &room,
            who,
            "SCREEN_SHARE",
        );
        screen["participant"]["sid"] = json!("PA_w");
        assert_eq!(self.hook(&screen).await, StatusCode::OK);
    }

    /// A guest with `identity` joins the room of `link_id`, as LiveKit
    /// reports a participant whose token only subscribes.
    pub async fn guest_joins(&self, link_id: u64, identity: &str, id: &str) -> StatusCode {
        let sid = format!("PA_{identity}");
        let joined = event(
            id,
            "participant_joined",
            &self.room(link_id),
            identity,
            &sid,
        );
        self.hook(&only_subscribing(joined)).await
    }
}

/// `event` with the permission LiveKit reports for a guest's token: it
/// subscribes, and is hidden.
pub fn only_subscribing(mut event: Value) -> Value {
    event["participant"]["permission"] = json!({ "canSubscribe": true, "hidden": true });
    event
}

/// `event` with the permission LiveKit reports for a member's watch token.
pub fn only_publishing(mut event: Value) -> Value {
    let sources = ["MICROPHONE", "SCREEN_SHARE", "SCREEN_SHARE_AUDIO"];
    event["participant"]["permission"] =
        json!({ "canPublish": true, "canPublishSources": sources });
    event
}
