//! Watch links against `docs/spec/voice.md` §8: creating them, and guests
//! asking to watch. `tests/suite/watch_ending.rs` covers how links end,
//! `tests/suite/watch_rooms.rs` what may be in a watch room, and `tests/suite/livekit.rs`
//! the same against the real LiveKit.

use axum::http::{Method, StatusCode};
use partycast_protocol::{Role, WatchToken};
use partycast_server::livekit::jwt;
use serde_json::{Value, json};

use crate::common;

use common::watch::Watching;
use common::{Server, credentials, error, expected};

/// The claims of a LiveKit token the server signed.
fn claims(token: &str) -> Value {
    jwt::verify(token, credentials("server").secret.expose()).unwrap()
}

#[tokio::test]
async fn a_members_token_only_publishes_their_share_into_their_own_room() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    assert_eq!(link.code.len(), 26);
    assert!(
        link.code
            .bytes()
            .all(|b| matches!(b, b'a'..=b'z' | b'2'..=b'7'))
    );
    assert_eq!(link.max_guests, 10);
    let now = u64::try_from(partycast_server::db::unix_time()).unwrap();
    assert!(
        (now + 86_390..=now + 86_400).contains(&link.ends_at),
        "{}",
        link.ends_at
    );
    assert_eq!(link.publish.identity, ana.id.to_string());
    let claims = claims(&link.publish.token);
    let grant = &claims["video"];
    assert_eq!(grant["room"], json!(watching.room(link.id)));
    assert_eq!(grant["roomJoin"], true);
    assert_eq!(grant["canSubscribe"], false);
    assert_eq!(grant["canPublishData"], false);
    assert_eq!(grant["canUpdateOwnMetadata"], false);
    let sources = json!(["microphone", "screen_share", "screen_share_audio"]);
    assert_eq!(grant["canPublishSources"], sources);
    for absent in ["roomAdmin", "roomCreate", "roomList"] {
        assert!(grant.get(absent).is_none(), "{absent}: {grant}");
    }
    // The key tag of the device's key, as voice tokens carry (voice.md §2).
    assert!(claims["metadata"].as_str().unwrap().starts_with("k1."));
}

/// LiveKit lets into a watch room the member and the cap's guests, and
/// refuses anyone beyond before media flows: the server creates the room so,
/// and a room a token's join creates, such as after LiveKit restarted, is
/// created so too (ADR 0038). The member's token lives 10 minutes, a
/// guest's one.
#[tokio::test]
async fn the_watch_room_holds_the_member_and_the_caps_guests_at_most() {
    let watching = Watching::start(4).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let room = watching.room(link.id);
    watching.livekit.created(&room, 5, 1).await;
    let (status, body) = watching.guest_token(&link.code).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let token: WatchToken = serde_json::from_value(body).unwrap();
    for jwt in [&link.publish.token, &token.token] {
        assert_eq!(claims(jwt)["roomConfig"], json!({ "maxParticipants": 5 }));
    }
    let now = u64::try_from(partycast_server::db::unix_time()).unwrap();
    assert_eq!(
        claims(&link.publish.token)["exp"],
        json!(link.publish.expires_at)
    );
    assert!((now + 590..=now + 600).contains(&link.publish.expires_at));
}

/// A guest's grant: it joins `room` hidden, subscribes, and nothing else.
fn only_watches(grant: &Value, room: &str) {
    assert_eq!(grant["room"], json!(room));
    assert_eq!(grant["canSubscribe"], true);
    assert_eq!(grant["hidden"], true);
    assert_eq!(grant["canPublish"], false);
    assert_eq!(grant["canPublishData"], false);
    assert_eq!(grant["canUpdateOwnMetadata"], false);
    for absent in ["canPublishSources", "roomAdmin", "roomCreate", "roomList"] {
        assert!(grant.get(absent).is_none(), "{absent}: {grant}");
    }
}

/// voice.md §8: a guest has no name, and LiveKit hides them from everyone
/// else in the room; they learn the member's nickname and the server's name.
#[tokio::test]
async fn a_guests_token_only_subscribes_in_the_watch_room_unnamed_and_hidden() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let (status, body) = watching.guest_token(&link.code).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let token: WatchToken = serde_json::from_value(body.clone()).unwrap();
    assert_eq!(token.nickname, ana.nickname);
    assert_eq!(token.server_name, "Os Amigos");
    assert_eq!(token.livekit_url, None);
    assert!(body.get("livekitUrl").is_none());
    let identity = token.identity.strip_prefix("guest-").unwrap();
    assert_eq!(identity.len(), 26, "{identity}");
    // The member is shown to guests, as ever.
    assert!(claims(&link.publish.token)["video"].get("hidden").is_none());
    let claims = claims(&token.token);
    assert_eq!(claims["sub"], json!(token.identity));
    for absent in ["name", "metadata"] {
        assert!(claims.get(absent).is_none(), "{absent}: {claims}");
    }
    only_watches(&claims["video"], &watching.room(link.id));
    // It lives only until the page connects; LiveKit renews it once connected.
    let now = u64::try_from(partycast_server::db::unix_time()).unwrap();
    assert_eq!(claims["exp"], json!(token.expires_at));
    assert!((now + 50..=now + 60).contains(&token.expires_at), "{now}");
    // Every token is a new guest.
    let (_, again) = watching.guest_token(&link.code).await;
    assert_ne!(again["identity"], body["identity"]);
}

#[tokio::test]
async fn unknown_malformed_and_ended_codes_get_the_same_answer() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let (status, _) = watching.end(&ana, link.id).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let unknown = "a".repeat(26);
    let answers = [
        watching.guest_token(&link.code).await,
        watching.guest_token(&unknown).await,
        watching.guest_token("short").await,
        watching.guest_token(&link.code.to_uppercase()).await,
    ];
    for answer in &answers {
        assert_eq!(answer.0, StatusCode::NOT_FOUND);
        assert_eq!(answer, &answers[0], "the same body each time");
    }
    // The answer names no code.
    assert!(!answers[0].1.to_string().contains(&link.code));
}

/// A guest sends only the code. A name, as an older page sent, is ignored
/// like any unknown field: it reaches neither the token nor LiveKit.
#[tokio::test]
async fn a_name_a_guest_sends_goes_nowhere() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let named = json!({ "code": link.code, "name": "Zé" });
    let (status, body) = watching.server.post("/watch-tokens", named).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let token: WatchToken = serde_json::from_value(body).unwrap();
    assert!(claims(&token.token).get("name").is_none());
}

#[tokio::test]
async fn tokens_issued_are_not_guests_joined_and_a_full_link_says_so() {
    let watching = Watching::start(2).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let mut guests = Vec::new();
    for _ in 0..3 {
        let (status, body) = watching.guest_token(&link.code).await;
        assert_eq!(status, StatusCode::OK, "nobody joined yet: {body}");
        guests.push(body["identity"].as_str().unwrap().to_owned());
    }
    for (n, guest) in guests.iter().enumerate() {
        watching
            .guest_joins(link.id, guest, &format!("EV_g{n}"))
            .await;
    }
    // The third to join is over the cap of 2 and is removed.
    watching
        .livekit
        .removed(&watching.room(link.id), &guests[2])
        .await;
    assert!(!watching.livekit.was_removed(&guests[0]));
    let full = watching.guest_token(&link.code).await;
    assert_eq!(error(full), expected(StatusCode::CONFLICT, "watch_full"));
}

#[tokio::test]
async fn links_and_guest_tokens_need_the_feature() {
    let disabled = expected(StatusCode::FORBIDDEN, "feature_disabled");
    let voice_only = partycast_server::media::MediaConfig {
        voice: true,
        ..Default::default()
    };
    let off = Watching::with(voice_only).await;
    let ana = off.server.new_member().create().await;
    off.share(&ana, "a").await;
    assert_eq!(error(off.create(&ana).await), disabled);
    assert_eq!(error(off.guest_token(&"a".repeat(26)).await), disabled);
    let chat_only = Server::new();
    let bia = chat_only.new_member().create().await;
    let body = json!({ "code": "a".repeat(26) });
    assert_eq!(error(chat_only.post("/watch-tokens", body).await), disabled);
    let create = chat_only.act(&bia, Method::POST, "/watch-links", Value::Null);
    assert_eq!(error(create.await), disabled);
}

#[tokio::test]
async fn links_need_the_permission_and_a_share_shown_in_voice() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let not_sharing = expected(StatusCode::CONFLICT, "not_sharing");
    assert_eq!(error(watching.create(&ana).await), not_sharing);
    // A new member may share nothing (ADR 0024).
    let new = watching
        .server
        .new_member()
        .role(Role::NewMember)
        .create()
        .await;
    let forbidden = expected(StatusCode::FORBIDDEN, "forbidden");
    assert_eq!(error(watching.create(&new).await), forbidden);
}

#[tokio::test]
async fn creating_and_ending_are_audited_without_the_code() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let first = watching.live_link(&ana, "a").await;
    let (status, body) = watching.create(&ana).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let second = body["id"].as_u64().unwrap();
    watching.end(&ana, second).await;
    let log = watching.server.audit_log(&watching.admin).await;
    let entry = |action: &str, target: u64, detail: Value| {
        let wanted = json!({ "action": action, "actorId": ana.id, "targetId": target });
        log.iter().any(|entry| {
            entry["action"] == wanted["action"]
                && entry["actorId"] == wanted["actorId"]
                && entry["targetId"] == wanted["targetId"]
                && entry.get("detail").cloned().unwrap_or(Value::Null) == detail
        })
    };
    assert!(entry("watchLinkCreated", first.id, Value::Null), "{log:?}");
    assert!(
        entry("watchLinkEnded", first.id, json!("replaced")),
        "{log:?}"
    );
    assert!(entry("watchLinkCreated", second, Value::Null), "{log:?}");
    assert!(entry("watchLinkEnded", second, json!("ended")), "{log:?}");
    assert!(!format!("{log:?}").contains(&first.code));
}

#[tokio::test]
async fn guests_asking_to_watch_are_rate_limited_by_address() {
    let watching = Watching::start(10).await;
    let limited = expected(StatusCode::TOO_MANY_REQUESTS, "rate_limited");
    let mut refused = false;
    for _ in 0..100 {
        if error(watching.guest_token(&"a".repeat(26)).await) == limited {
            refused = true;
            break;
        }
    }
    assert!(refused, "a flood of guesses is refused");
}
