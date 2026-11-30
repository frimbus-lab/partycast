//! Voice channels against `docs/spec/voice.md`, with LiveKit's webhooks
//! signed in the test. `tests/livekit.rs` runs the same flows against a real
//! LiveKit.

use std::time::Duration;

use axum::http::{Method, StatusCode};
use partycast_protocol::{Role, VoiceToken};
use partycast_server::livekit::jwt;
use serde_json::{Value, json};

mod common;

use common::realtime::{Socket, connect, listen, next, quiet, send};
use common::voice::{event, track_event};
use common::{Server, credentials, error, expected, livekit};

/// A server whose LiveKit is unreachable: tokens and webhooks work, and the
/// calls it makes to LiveKit fail quietly.
fn server() -> Server {
    Server::with_media(Some(&livekit("http://127.0.0.1:9".into(), "server")))
}

/// The voice state in a `voiceJoined` or `voiceUpdated` frame of `kind`.
fn voice_state(frame: &Value, kind: &str) -> Value {
    assert_eq!(frame["type"], kind, "{frame}");
    frame["voiceState"].clone()
}

/// The member and channel of a `voiceLeft` frame.
fn left(frame: &Value) -> (u64, u64) {
    assert_eq!(frame["type"], "voiceLeft", "{frame}");
    let id = |field: &str| frame[field].as_u64().unwrap();
    (id("memberId"), id("channelId"))
}

fn state(member_id: u64, channel_id: u64, flags: [bool; 4]) -> Value {
    let [self_mute, self_deaf, video, screen] = flags;
    json!({
        "memberId": member_id, "channelId": channel_id, "selfMute": self_mute,
        "selfDeaf": self_deaf, "video": video, "screen": screen,
    })
}

#[tokio::test]
async fn a_token_joins_one_room_as_the_member_with_their_sources() {
    let server = server();
    let admin = server.new_member().role(Role::Admin).create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    let (status, body) = server.voice_token(&admin, channel.id).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let token: VoiceToken = serde_json::from_value(body).unwrap();
    assert_eq!(token.identity, admin.id.to_string());
    let claims: Value = jwt::verify(&token.token, credentials("server").secret.expose()).unwrap();
    assert_eq!(claims["sub"], json!(admin.id.to_string()));
    assert_eq!(claims["exp"], json!(token.expires_at));
    assert_eq!(claims["name"], json!(admin.nickname));
    let grant = &claims["video"];
    assert_eq!(grant["room"], json!(server.room(channel.id)));
    assert_eq!(grant["roomJoin"], true);
    assert_eq!(grant["canPublishData"], true);
    let sources = json!(["microphone", "camera", "screen_share", "screen_share_audio"]);
    assert_eq!(grant["canPublishSources"], sources);
    assert_eq!(
        serde_json::to_value(&token.sources).unwrap(),
        json!(["microphone", "camera", "screenShare", "screenShareAudio"])
    );
    let lifetime = token.expires_at - u64::try_from(partycast_server::db::unix_time()).unwrap();
    assert!((590..=600).contains(&lifetime), "{lifetime}");
}

#[tokio::test]
async fn tokens_are_only_for_voice_channels_on_servers_with_voice() {
    let server = server();
    let admin = server.new_member().role(Role::Admin).create().await;
    let text = server.new_channel(&admin).create().await;
    let missing = expected(StatusCode::NOT_FOUND, "not_found");
    assert_eq!(
        error(server.voice_token(&admin, text.id).await),
        expected(StatusCode::BAD_REQUEST, "bad_request")
    );
    assert_eq!(error(server.voice_token(&admin, 999).await), missing);
    let chat_only = Server::new();
    let member = chat_only.new_member().role(Role::Admin).create().await;
    let general = chat_only.voice_token(&member, 1).await;
    assert_eq!(
        error(general),
        expected(StatusCode::FORBIDDEN, "feature_disabled")
    );
}

#[tokio::test]
async fn voice_channels_hold_no_messages() {
    let server = server();
    let admin = server.new_member().role(Role::Admin).create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    assert_eq!(channel.kind, partycast_protocol::ChannelKind::Voice);
    let path = format!("/channels/{}/messages", channel.id);
    let sent = server
        .act(&admin, Method::POST, &path, json!({ "content": "oi" }))
        .await;
    assert_eq!(
        error(sent),
        expected(StatusCode::BAD_REQUEST, "bad_request")
    );
    let (status, history) = server.act(&admin, Method::GET, &path, Value::Null).await;
    assert_eq!((status, history), (StatusCode::OK, json!([])));
}

/// Posts `event` signed with the server's webhook key.
async fn hook(server: &Server, event: &Value) -> StatusCode {
    server.webhook(&credentials("server"), event).await
}

#[tokio::test]
async fn livekit_reports_joins_tracks_and_leaves_to_everyone() {
    let server = server();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let bia = server.new_member().create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    let (mut watcher, ready) = connect(address, &admin, Value::Null).await;
    assert_eq!(ready["voice"], json!([]));
    let (room, who) = (server.room(channel.id), bia.id.to_string());
    let joined = event("EV_1", "participant_joined", &room, &who, "PA_1");
    assert_eq!(hook(&server, &joined).await, StatusCode::OK);
    let frame = next(&mut watcher).await;
    assert_eq!(
        voice_state(&frame, "voiceJoined"),
        state(bia.id, channel.id, [false; 4])
    );
    let camera = track_event("EV_2", "track_published", &room, &who, "CAMERA");
    hook(&server, &camera).await;
    let camera = state(bia.id, channel.id, [false, false, true, false]);
    let frame = next(&mut watcher).await;
    assert_eq!(voice_state(&frame, "voiceUpdated"), camera);
    let (_late, ready) = connect(address, &admin, Value::Null).await;
    assert_eq!(ready["voice"], json!([camera]));
    let leave = event("EV_3", "participant_left", &room, &who, "PA_1");
    hook(&server, &leave).await;
    assert_eq!(left(&next(&mut watcher).await), (bia.id, channel.id));
}

/// Joins `member` to `channel_id` through a webhook and waits for the event.
async fn join(server: &Server, watcher: &mut Socket, member_id: u64, channel_id: u64, id: &str) {
    let (room, who) = (server.room(channel_id), member_id.to_string());
    let joined = event(id, "participant_joined", &room, &who, "PA_1");
    assert_eq!(hook(server, &joined).await, StatusCode::OK);
    voice_state(&next(watcher).await, "voiceJoined");
}

async fn switches(socket: &mut Socket, self_mute: bool, self_deaf: bool) {
    let frame = json!({ "type": "voice", "selfMute": self_mute, "selfDeaf": self_deaf });
    send(socket, frame).await;
}

#[tokio::test]
async fn switches_reported_by_the_client_reach_everyone_paced() {
    let server = server();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    let (mut socket, _) = connect(address, &admin, Value::Null).await;
    join(&server, &mut socket, admin.id, channel.id, "EV_1").await;
    switches(&mut socket, true, true).await;
    let deaf = state(admin.id, channel.id, [true, true, false, false]);
    assert_eq!(voice_state(&next(&mut socket).await, "voiceUpdated"), deaf);
    // Within a second, only the latest of several changes applies, once.
    switches(&mut socket, false, false).await;
    switches(&mut socket, true, false).await;
    quiet(&mut socket, Duration::from_millis(500)).await;
    let muted = state(admin.id, channel.id, [true, false, false, false]);
    assert_eq!(voice_state(&next(&mut socket).await, "voiceUpdated"), muted);
}

#[tokio::test]
async fn webhooks_about_other_rooms_or_strangers_change_nothing() {
    let server = server();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    let text = server.new_channel(&admin).create().await;
    let (mut watcher, _) = connect(address, &admin, Value::Null).await;
    let (room, who) = (server.room(channel.id), admin.id.to_string());
    let joined = event("EV_1", "participant_joined", &room, &who, "PA_1");
    let intruder = server.webhook(&credentials("intruder"), &joined).await;
    assert_eq!(intruder, StatusCode::UNAUTHORIZED);
    let ignored = [
        ("EV_2", "pc1-another-server-voice-2", who.as_str()),
        ("EV_3", &server.room(text.id), &who),
        ("EV_4", &server.room(999), &who),
        ("EV_5", &room, "999"),
        ("EV_6", &room, "guest"),
    ];
    for (id, room, who) in ignored {
        let event = event(id, "participant_joined", room, who, "PA_1");
        assert_eq!(hook(&server, &event).await, StatusCode::OK, "{event}");
    }
    let egress = event("EV_7", "egress_started", &room, &who, "PA_1");
    assert_eq!(hook(&server, &egress).await, StatusCode::OK);
    quiet(&mut watcher, Duration::from_millis(300)).await;
}

/// A member made a new member keeps any LiveKit token they held, but the
/// webhook reporting them joining with it removes them instead (ADR 0024).
#[tokio::test]
async fn a_member_made_a_new_member_cannot_rejoin_voice() {
    let server = server();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let member = server.new_member().create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    let (status, _) = server.voice_token(&member, channel.id).await;
    assert_eq!(status, StatusCode::OK);
    let demote = json!({ "role": "newMember" });
    let path = format!("/members/{}", member.id);
    let (status, _) = server.act(&admin, Method::PATCH, &path, demote).await;
    assert_eq!(status, StatusCode::OK);
    let refused = server.voice_token(&member, channel.id).await;
    assert_eq!(error(refused), expected(StatusCode::NOT_FOUND, "not_found"));
    let (mut watcher, _) = connect(address, &admin, Value::Null).await;
    let (room, who) = (server.room(channel.id), member.id.to_string());
    let joined = event("EV_1", "participant_joined", &room, &who, "PA_1");
    assert_eq!(hook(&server, &joined).await, StatusCode::OK);
    quiet(&mut watcher, Duration::from_millis(300)).await;
}

#[tokio::test]
async fn a_replayed_webhook_changes_nothing() {
    let server = server();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    let (mut watcher, _) = connect(address, &admin, Value::Null).await;
    join(&server, &mut watcher, admin.id, channel.id, "EV_1").await;
    let (room, who) = (server.room(channel.id), admin.id.to_string());
    hook(
        &server,
        &event("EV_2", "participant_left", &room, &who, "PA_1"),
    )
    .await;
    assert_eq!(next(&mut watcher).await["type"], "voiceLeft");
    let replay = event("EV_1", "participant_joined", &room, &who, "PA_1");
    assert_eq!(hook(&server, &replay).await, StatusCode::OK);
    quiet(&mut watcher, Duration::from_millis(300)).await;
}

#[tokio::test]
async fn deleting_a_voice_channel_empties_it_first() {
    let server = server();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    let (mut watcher, _) = connect(address, &admin, Value::Null).await;
    join(&server, &mut watcher, admin.id, channel.id, "EV_1").await;
    let path = format!("/channels/{}", channel.id);
    let (status, _) = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(next(&mut watcher).await["type"], "voiceLeft");
    assert_eq!(next(&mut watcher).await["type"], "channelDeleted");
}

#[tokio::test]
async fn a_resumed_connection_receives_the_voice_changes_it_missed() {
    let server = server();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    let (socket, ready) = connect(address, &admin, Value::Null).await;
    drop(socket);
    let (mut watcher, _) = connect(address, &admin, Value::Null).await;
    join(&server, &mut watcher, admin.id, channel.id, "EV_1").await;
    let (mut resumed, ready) = connect(address, &admin, ready["cursor"].clone()).await;
    assert_eq!(ready["resumed"], true);
    // Presence changes from the reconnects come first.
    for _ in 0..4 {
        if next(&mut resumed).await["type"] == "voiceJoined" {
            return;
        }
    }
    panic!("the join was not replayed");
}

#[tokio::test]
async fn servers_without_voice_leave_it_out() {
    let server = Server::new();
    let address = listen(&server).await;
    let admin = server.new_member().create().await;
    let (_socket, ready) = connect(address, &admin, Value::Null).await;
    assert!(ready.get("voice").is_none(), "{ready}");
    let joined = event("EV_1", "participant_joined", &server.room(1), "1", "PA_1");
    assert_eq!(hook(&server, &joined).await, StatusCode::NOT_FOUND);
}
