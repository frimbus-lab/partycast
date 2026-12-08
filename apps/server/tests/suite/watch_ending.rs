//! Every way a watch link ends (voice.md §8): ending it, replacing it, the
//! grace, the expiry, the member's removal, role or device, and the host
//! turning the feature off. Ending deletes the watch room, which disconnects
//! every guest; the code then gets `404`.

use std::time::Duration;

use axum::http::{Method, StatusCode};
use partycast_protocol::{Role, WatchLink};
use partycast_server::media::MediaConfig;
use partycast_server::watch::{reconcile, start, sweep};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::common;

use common::watch::Watching;
use common::{error, expected, livekit};

/// Waits for the link's room to be deleted, then finds its code ended.
async fn ended(watching: &Watching, link: &WatchLink) {
    watching.livekit.deleted(&watching.room(link.id)).await;
    let answer = watching.guest_token(&link.code, "Zé").await;
    assert_eq!(error(answer), expected(StatusCode::NOT_FOUND, "not_found"));
}

async fn still_live(watching: &Watching, link: &WatchLink) {
    let (status, body) = watching.guest_token(&link.code, "Zé").await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[tokio::test]
async fn the_member_ends_their_link_but_not_anyone_elses() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let bia = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let theirs = watching.end(&bia, link.id).await;
    assert_eq!(error(theirs), expected(StatusCode::NOT_FOUND, "not_found"));
    still_live(&watching, &link).await;
    assert_eq!(watching.end(&ana, link.id).await.0, StatusCode::NO_CONTENT);
    ended(&watching, &link).await;
}

/// Guests watch until the room is gone, so a deletion LiveKit refuses is
/// asked again without waiting for the reconciliation (voice.md §8).
#[tokio::test]
async fn a_rooms_deletion_livekit_refuses_is_asked_again() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let room = watching.room(link.id);
    watching.livekit.fail("DeleteRoom", 1);
    assert_eq!(watching.end(&ana, link.id).await.0, StatusCode::NO_CONTENT);
    let asked = json!({ "room": room });
    common::media::eventually("the deletion is asked again", || {
        let calls = watching.livekit.calls("DeleteRoom");
        let times = calls.iter().filter(|body| **body == asked).count();
        async move { times == 2 }
    })
    .await;
}

#[tokio::test]
async fn a_member_has_one_live_link_and_a_new_one_ends_the_first() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let first = watching.live_link(&ana, "a").await;
    let (status, second) = watching.create(&ana).await;
    assert_eq!(status, StatusCode::OK, "{second}");
    ended(&watching, &first).await;
    let code = second["code"].as_str().unwrap();
    assert_eq!(watching.guest_token(code, "Zé").await.0, StatusCode::OK);
}

#[tokio::test]
async fn kicking_ends_the_members_link() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let path = format!("/members/{}", ana.id);
    let kicked = watching
        .server
        .act(&watching.admin, Method::DELETE, &path, Value::Null)
        .await;
    assert_eq!(kicked.0, StatusCode::NO_CONTENT);
    ended(&watching, &link).await;
}

#[tokio::test]
async fn banning_ends_the_members_link() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let ban = json!({ "memberId": ana.id });
    let banned = watching
        .server
        .act(&watching.admin, Method::POST, "/bans", ban)
        .await;
    assert!(banned.0.is_success(), "{banned:?}");
    ended(&watching, &link).await;
}

#[tokio::test]
async fn leaving_ends_the_members_link() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let left = watching
        .server
        .act(&ana, Method::DELETE, "/me", Value::Null)
        .await;
    assert_eq!(left.0, StatusCode::NO_CONTENT);
    ended(&watching, &link).await;
}

#[tokio::test]
async fn losing_the_permission_to_share_ends_the_link() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let path = format!("/members/{}", ana.id);
    let demoted = json!({ "role": "newMember" });
    let changed = watching
        .server
        .act(&watching.admin, Method::PATCH, &path, demoted)
        .await;
    assert_eq!(changed.0, StatusCode::OK, "{changed:?}");
    ended(&watching, &link).await;
    let log = watching.server.audit_log(&watching.admin).await;
    let entry = log
        .iter()
        .find(|entry| entry["action"] == "watchLinkEnded")
        .unwrap();
    assert_eq!(
        (entry.get("actorId"), &entry["detail"]),
        (None, &json!("permission"))
    );
}

#[tokio::test]
async fn revoking_the_device_that_created_the_link_ends_it_and_others_do_not() {
    let watching = Watching::start(10).await;
    let laptop = watching.server.new_member_with_device(Role::Member).await;
    let phone = watching.server.link_device(&laptop).await;
    let tablet = watching.server.link_device(&laptop).await;
    let link = watching.live_link(&phone.client, "p").await;
    let tablet_id = watching.server.key_id(&tablet.client).await;
    let revoked = watching.server.revoke(&laptop, tablet_id).await;
    assert_eq!(revoked.0, StatusCode::NO_CONTENT, "{revoked:?}");
    still_live(&watching, &link).await;
    let phone_id = watching.server.key_id(&phone.client).await;
    let revoked = watching.server.revoke(&laptop, phone_id).await;
    assert_eq!(revoked.0, StatusCode::NO_CONTENT, "{revoked:?}");
    ended(&watching, &link).await;
}

#[tokio::test]
async fn a_link_nobody_shares_into_ends_after_the_grace_and_a_shared_one_does_not() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let bia = watching.server.new_member().create().await;
    let idle = watching.live_link(&ana, "a").await;
    let shared = watching.live_link(&bia, "b").await;
    watching.publish(&shared, "b").await;
    let state = &watching.server.state;
    sweep(state, Instant::now() + Duration::from_secs(59)).await;
    still_live(&watching, &idle).await;
    sweep(state, Instant::now() + Duration::from_secs(61)).await;
    ended(&watching, &idle).await;
    still_live(&watching, &shared).await;
    let log = watching.server.audit_log(&watching.admin).await;
    assert!(
        log.iter()
            .any(|entry| entry["detail"] == "notSharing" && entry["targetId"] == idle.id)
    );
}

#[tokio::test]
async fn a_link_ends_after_24_hours_at_most() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    watching.publish(&link, "a").await;
    watching.server.clock.advance(Duration::from_hours(24));
    // Once expired, the code is ended even before the tick deletes the room.
    let answer = watching.guest_token(&link.code, "Zé").await;
    assert_eq!(error(answer), expected(StatusCode::NOT_FOUND, "not_found"));
    sweep(&watching.server.state, Instant::now()).await;
    ended(&watching, &link).await;
}

/// The server on `watching`'s data and LiveKit, restarted with `media`.
fn restart(watching: Watching, media: MediaConfig) -> Watching {
    let livekit_config = livekit(watching.livekit.url.clone(), "server");
    let server = watching.server.restarted(Some(&livekit_config), media);
    Watching { server, ..watching }
}

fn with_watch_links(on: bool) -> MediaConfig {
    MediaConfig {
        voice: true,
        watch_links: on,
        ..MediaConfig::default()
    }
}

#[tokio::test]
async fn links_survive_a_restart() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let watching = restart(watching, with_watch_links(true));
    start(&watching.server.state).await.unwrap();
    reconcile(&watching.server.state).await.unwrap();
    still_live(&watching, &link).await;
}

#[tokio::test]
async fn turning_the_feature_off_ends_every_link_and_deletes_their_rooms() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    watching
        .livekit
        .set_room(&watching.room(link.id), Vec::new());
    let watching = restart(watching, with_watch_links(false));
    start(&watching.server.state).await.unwrap();
    reconcile(&watching.server.state).await.unwrap();
    watching.livekit.deleted(&watching.room(link.id)).await;
    // Turned on again, the link does not come back.
    let watching = restart(watching, with_watch_links(true));
    reconcile(&watching.server.state).await.unwrap();
    let answer = watching.guest_token(&link.code, "Zé").await;
    assert_eq!(error(answer), expected(StatusCode::NOT_FOUND, "not_found"));
}
