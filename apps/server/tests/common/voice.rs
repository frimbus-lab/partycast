//! Voice helpers: tokens, and webhooks signed the way LiveKit signs them.

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use data_encoding::BASE64;
use partycast_server::livekit::{Credentials, jwt};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;

use super::{Client, Response, Server};

impl Server {
    /// The LiveKit room of voice channel `channel_id` on this server.
    pub fn room(&self, channel_id: u64) -> String {
        format!("{}-voice-{channel_id}", self.state.fingerprint())
    }

    pub async fn voice_token(&self, client: &Client, channel_id: u64) -> Response {
        let path = format!("/channels/{channel_id}/voice-token");
        self.act(client, Method::POST, &path, Value::Null).await
    }

    /// The participant metadata of a voice token the server issues `client`
    /// for voice channel `channel_id` now: the tag of their session's key.
    pub async fn key_tag(&self, client: &Client, channel_id: u64) -> String {
        let (status, body) = self.voice_token(client, channel_id).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        metadata(body["token"].as_str().unwrap())
    }

    /// A `participant_joined` webhook for `client` in voice channel
    /// `channel_id`, with a token the server issues them now.
    pub async fn joined(&self, client: &Client, channel_id: u64, id: &str) -> Value {
        let tag = self.key_tag(client, channel_id).await;
        let (room, who) = (self.room(channel_id), client.id.to_string());
        tagged(event(id, "participant_joined", &room, &who, "PA_1"), &tag)
    }

    /// Posts `event` to the webhook endpoint, signed by `signer`.
    pub async fn webhook(&self, signer: &Credentials, event: &Value) -> StatusCode {
        let body = event.to_string();
        let request = Request::post("/livekit/webhook")
            .header("authorization", signature(body.as_bytes(), signer))
            .header("content-type", "application/webhook+json")
            .body(Body::from(body))
            .unwrap();
        let router = partycast_server::http::router(self.state.clone());
        router.oneshot(request).await.unwrap().status()
    }
}

/// LiveKit's `Authorization` header for `body`.
pub fn signature(body: &[u8], signer: &Credentials) -> String {
    let now = partycast_server::db::unix_time();
    let claims = json!({
        "iss": signer.key,
        "nbf": now,
        "exp": now + 300,
        "sha256": BASE64.encode(&Sha256::digest(body)),
    });
    jwt::sign(&claims, signer.secret.expose())
}

/// A webhook about participant `sid` of member `identity` in `room`, in the
/// JSON LiveKit writes. `id` must be new unless a replay is meant.
pub fn event(id: &str, kind: &str, room: &str, identity: &str, sid: &str) -> Value {
    json!({
        "event": kind,
        "id": id,
        "room": { "sid": "RM_test", "name": room },
        "participant": {
            "sid": sid,
            "identity": identity,
            "state": "ACTIVE",
            "joinedAtMs": "1795706695554",
        },
        "createdAt": "1795706695",
    })
}

/// The participant metadata a LiveKit access token sets.
pub fn metadata(token: &str) -> String {
    let payload = token.split('.').nth(1).unwrap();
    let claims: Value = serde_json::from_slice(
        &data_encoding::BASE64URL_NOPAD
            .decode(payload.as_bytes())
            .unwrap(),
    )
    .unwrap();
    claims["metadata"].as_str().unwrap_or_default().to_owned()
}

/// `event` with its participant's metadata set to `tag`.
pub fn tagged(mut event: Value, tag: &str) -> Value {
    event["participant"]["metadata"] = json!(tag);
    event
}

/// A track webhook: `source` is LiveKit's name, such as `CAMERA`.
pub fn track_event(id: &str, kind: &str, room: &str, identity: &str, source: &str) -> Value {
    let mut event = event(id, kind, room, identity, "PA_1");
    event["track"] = json!({ "sid": format!("TR_{source}"), "type": "VIDEO", "source": source });
    event
}
