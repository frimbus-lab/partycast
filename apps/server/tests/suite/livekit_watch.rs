//! Watch links against a real LiveKit in a container (voice.md §8, ADR 0038):
//! what LiveKit lets a guest's token do, and what a guest, hidden, lets the
//! room's other participants learn of it. Needs Docker: `mise run
//! test:livekit`.

use data_encoding::BASE64;
use partycast_server::livekit::auth;
use partycast_server::watch::sweep;
use serde_json::json;
use tokio::time::Instant;

use crate::common;

use common::credentials;
use common::media::{MediaServer, Participant, eventually};
use common::watched::{KEY, Watched, twirp};

/// A hidden guest still receives the member's tracks, and LiveKit still
/// lists it, marked hidden (LiveKit 1.13.11 stores every participant it
/// admits, `pkg/service/roommanager.go`, `StoreParticipant`).
#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn a_hidden_guest_receives_the_members_share_and_is_listed() {
    let watched = Watched::start().await;
    let room = watched.room();
    let (token, _guest) = watched
        .guest(&room, &["--auto-subscribe"], "track subscribed")
        .await;
    let listed = watched.rooms().list_participants(&room).await.unwrap();
    let guest = listed
        .iter()
        .find(|p| p.identity == token.identity)
        .unwrap();
    assert!(guest.permission.as_ref().unwrap().hidden, "{guest:?}");
    let identities = watched.identities(&room).await;
    assert!(
        identities.contains(&watched.link.publish.identity),
        "{identities:?}"
    );
}

/// voice.md §8: guests learn nothing of each other, and the member nothing
/// of them, only how many watch, which the server counts from LiveKit's
/// webhooks about hidden participants and writes into the room's metadata.
#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn guests_learn_nothing_of_each_other_and_the_member_nothing_of_them() {
    let mut watched = Watched::start().await;
    let room = watched.room();
    let (first, watching) = watched
        .guest(&room, &["--auto-subscribe"], "track subscribed")
        .await;
    let (second, other) = watched
        .guest(&room, &["--auto-subscribe"], "track subscribed")
        .await;
    // participant_joined came for both: the server counts two.
    shows_watching(&watched, &watching, 2).await;
    let other_logs = other.logs().await;
    other.leave().await;
    // participant_left came too.
    shows_watching(&watched, &watching, 1).await;
    // The member leaving and coming back reaches the first guest: it would
    // have been told of the second guest as well, were they not hidden.
    let feed = watched.feed.take().unwrap();
    let member_logs = feed.logs().await;
    feed.leave().await;
    watched.feed = Some(watched.feed().await);
    let member = watched.link.publish.identity.clone();
    eventually("the guest is told the member came back", || async {
        connected(&watching.logs().await, &member)
    })
    .await;
    let watching_logs = watching.logs().await;
    assert!(!watching_logs.contains(&second.identity), "{watching_logs}");
    assert!(!other_logs.contains(&first.identity), "{other_logs}");
    for guest in [&first, &second] {
        assert!(!member_logs.contains(&guest.identity), "{member_logs}");
    }
}

/// Only the server sets the room's metadata: it needs `roomAdmin`, which no
/// watch token grants, so a guest's token is refused.
#[tokio::test]
#[ignore = "needs Docker; run `mise run test:livekit`"]
async fn a_guest_cannot_change_the_rooms_metadata() {
    let watched = Watched::start().await;
    let room = watched.room();
    let (token, watching) = watched
        .guest(&room, &["--auto-subscribe"], "track subscribed")
        .await;
    shows_watching(&watched, &watching, 1).await;
    let forged = json!({ "room": room, "metadata": r#"{"v":1,"watching":40}"# });
    for token in [&token.token, &watched.link.publish.token] {
        let response = twirp(&watched.media, "UpdateRoomMetadata", token, &forged).await;
        assert!(!response.starts_with("HTTP/1.1 200"), "{response}");
    }
    let rooms = watched.rooms().rooms().await.unwrap();
    let listed = rooms.iter().find(|listed| listed.name == room).unwrap();
    assert_eq!(listed.metadata, r#"{"v":1,"watching":1}"#);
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
    let _back = watched.feed().await;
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
    let response = twirp(media, "SendData", &token, &body).await;
    assert!(response.starts_with("HTTP/1.1 200"), "{response}");
}

/// Whether LiveKit's CLI logged a participant `identity` connecting to it.
fn connected(logs: &str, identity: &str) -> bool {
    let named = format!("\"participant\": \"{identity}\"");
    logs.lines()
        .any(|line| line.contains("participant connected") && line.contains(&named))
}

/// Ticks the server's watch links until `guest`, LiveKit's CLI, logs the
/// room's metadata changing to `watching` guests.
async fn shows_watching(watched: &Watched, guest: &Participant, watching: u32) {
    let escaped = format!("\\\"watching\\\":{watching}}}");
    let plain = format!("\"watching\":{watching}}}");
    eventually(&format!("the guest reads {watching} watching"), || async {
        sweep(&watched.server.state, Instant::now()).await;
        let logs = guest.logs().await;
        logs.lines().any(|line| {
            line.contains("room metadata changed")
                && (line.contains(&escaped) || line.contains(&plain))
        })
    })
    .await;
}
