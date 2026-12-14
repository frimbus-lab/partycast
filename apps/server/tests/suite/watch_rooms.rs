//! Who may be in a watch room (voice.md §8), that no rule of voice treats a
//! watch room or a guest as voice, and the guest count in voice state.

use std::time::Duration;

use axum::http::StatusCode;
use partycast_server::watch::{reconcile, sweep};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::common;

use common::Client;
use common::fake_livekit::listed;
use common::realtime::{Socket, connect, listen, next_event};
use common::voice::{event, metadata, tagged};
use common::watch::{Watching, only_subscribing};
use partycast_protocol::WatchLink;

/// The next `voiceUpdated` whose state has `webGuests` equal to `guests`
/// (absent for `Value::Null`), skipping others.
async fn web_guests(socket: &mut Socket, guests: Value) {
    loop {
        let frame = next_event(socket).await;
        if frame["type"] == "voiceUpdated"
            && frame["voiceState"]
                .get("webGuests")
                .cloned()
                .unwrap_or(Value::Null)
                == guests
        {
            return;
        }
    }
}

#[tokio::test]
async fn a_guest_in_a_voice_room_is_removed_and_never_counted_as_a_member() {
    let watching = Watching::start(10).await;
    let address = listen(&watching.server).await;
    let room = watching.server.room(watching.channel.id);
    let guest = format!("guest-{}", "a".repeat(26));
    let joined = only_subscribing(event("EV_1", "participant_joined", &room, &guest, "PA_g"));
    assert_eq!(watching.hook(&joined).await, StatusCode::OK);
    watching.livekit.removed(&room, &guest).await;
    let (_socket, ready) = connect(address, &watching.admin, Value::Null).await;
    assert_eq!(ready["voice"], json!([]));
}

/// A member is in a voice channel and in their own watch room at once: the
/// watch room is no voice channel, so "one channel at a time" leaves them be.
#[tokio::test]
async fn a_member_is_in_voice_and_in_their_watch_room_at_once() {
    let watching = Watching::start(10).await;
    let address = listen(&watching.server).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    watching.publish(&link, "a").await;
    let (_socket, ready) = connect(address, &watching.admin, Value::Null).await;
    let voice = &ready["voice"][0];
    assert_eq!(voice["memberId"], json!(ana.id), "{ready}");
    assert_eq!(voice["channelId"], json!(watching.channel.id));
    assert_eq!(voice["screen"], true);
    assert_eq!(voice["webGuests"], 0);
    assert!(!watching.livekit.was_removed(&ana.id.to_string()));
}

/// A live link of a new member, and the participant `identity` joining its
/// room with metadata `tag` and LiveKit's `permission`.
struct Joining {
    watching: Watching,
    ana: Client,
    link: WatchLink,
}

impl Joining {
    async fn start() -> Self {
        let watching = Watching::start(10).await;
        let ana = watching.server.new_member().create().await;
        let link = watching.live_link(&ana, "a").await;
        Self {
            watching,
            ana,
            link,
        }
    }

    /// `identity` joins the room with `tag` and `permission`, and the server
    /// asks LiveKit to remove it.
    async fn removed(&self, (identity, tag): (&str, &str), permission: Value, id: &str) {
        let room = self.watching.room(self.link.id);
        let mut joined = tagged(
            event(id, "participant_joined", &room, identity, "PA_x"),
            tag,
        );
        joined["participant"]["permission"] = permission;
        assert_eq!(self.watching.hook(&joined).await, StatusCode::OK);
        self.watching.livekit.removed(&room, identity).await;
    }

    fn tag(&self) -> String {
        metadata(&self.link.publish.token)
    }
}

#[tokio::test]
async fn strangers_and_other_members_are_removed_from_a_watch_room() {
    let joining = Joining::start().await;
    let bia = joining.watching.server.new_member().create().await;
    let tag = joining.tag();
    joining.removed(("stranger", &tag), json!({}), "EV_1").await;
    // Another member, even with the link's own tag.
    let publishing = json!({ "canPublish": true });
    joining
        .removed((&bia.id.to_string(), &tag), publishing, "EV_2")
        .await;
}

#[tokio::test]
async fn the_member_needs_the_tag_of_the_links_key_and_a_grant_that_only_publishes() {
    let joining = Joining::start().await;
    let ana = joining.ana.id.to_string();
    let publishing = json!({ "canPublish": true });
    joining.removed((&ana, "k1.x.y"), publishing, "EV_1").await;
    let more = Joining::start().await;
    let subscribing = json!({ "canSubscribe": true, "canPublish": true });
    let ana = more.ana.id.to_string();
    more.removed((&ana, &more.tag()), subscribing, "EV_2").await;
}

/// A guest whose grant publishes media or data, or shows them to the room,
/// came with a token the server did not sign so, and goes.
#[tokio::test]
async fn a_guest_whose_grant_publishes_or_shows_them_was_not_the_servers_and_goes() {
    let joining = Joining::start().await;
    let guest = |c: &str| format!("guest-{}", c.repeat(26));
    let media = json!({ "canSubscribe": true, "canPublish": true, "hidden": true });
    joining.removed((&guest("b"), ""), media, "EV_1").await;
    let data = json!({ "canSubscribe": true, "canPublishData": true, "hidden": true });
    joining.removed((&guest("c"), ""), data, "EV_2").await;
    let shown = json!({ "canSubscribe": true });
    joining.removed((&guest("d"), ""), shown, "EV_3").await;
}

#[tokio::test]
async fn the_guest_count_shows_in_voice_state_at_most_once_a_second() {
    let watching = Watching::start(10).await;
    let address = listen(&watching.server).await;
    let ana = watching.server.new_member().create().await;
    let (mut socket, _) = connect(address, &watching.admin, Value::Null).await;
    let link = watching.live_link(&ana, "a").await;
    web_guests(&mut socket, json!(0)).await;
    let guest = format!("guest-{}", "d".repeat(26));
    watching.guest_joins(link.id, &guest, "EV_g").await;
    // Within the second of the last count it waits for the tick.
    sweep(
        &watching.server.state,
        Instant::now() + Duration::from_secs(1),
    )
    .await;
    web_guests(&mut socket, json!(1)).await;
    watching.end(&ana, link.id).await;
    sweep(
        &watching.server.state,
        Instant::now() + Duration::from_secs(2),
    )
    .await;
    web_guests(&mut socket, Value::Null).await;
}

/// The listing of a watch room with the member, a stranger, three guests
/// for a cap of two, a guest whose grant publishes, and one shown to the
/// room.
fn crowd(member: &str, tag: &str) -> Vec<Value> {
    let subscribing = json!({ "can_subscribe": true, "hidden": true });
    let publishing = json!({ "can_publish": true });
    let shown = json!({ "can_subscribe": true });
    vec![
        listed(member, 1, tag, &publishing),
        listed("stranger", 2, "", &subscribing),
        listed(&guest("e"), 3, "", &subscribing),
        listed(&guest("f"), 4, "", &subscribing),
        listed(&guest("g"), 5, "", &subscribing),
        listed(&guest("h"), 6, "", &publishing),
        listed(&guest("i"), 7, "", &shown),
    ]
}

fn guest(c: &str) -> String {
    format!("guest-{}", c.repeat(26))
}

#[tokio::test]
async fn reconciliation_removes_who_may_not_be_there_and_guests_over_the_cap() {
    let watching = Watching::start(2).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let room = watching.room(link.id);
    let member = ana.id.to_string();
    watching
        .livekit
        .set_room(&room, crowd(&member, &metadata(&link.publish.token)));
    reconcile(&watching.server.state).await.unwrap();
    for removed in ["stranger".to_owned(), guest("g"), guest("h"), guest("i")] {
        watching.livekit.removed(&room, &removed).await;
    }
    for kept in [member, guest("e"), guest("f")] {
        assert!(!watching.livekit.was_removed(&kept), "{kept}");
    }
    // The two guests within the cap are counted: the link is full.
    let full = watching.guest_token(&link.code).await;
    assert_eq!(full.0, StatusCode::CONFLICT, "{full:?}");
}

#[tokio::test]
async fn reconciliation_deletes_this_servers_watch_rooms_without_a_live_link() {
    let watching = Watching::start(2).await;
    let orphan = watching.room(41);
    watching.livekit.set_room(&orphan, Vec::new());
    let other_server = "pc1-other-watch-41";
    watching.livekit.set_room(other_server, Vec::new());
    reconcile(&watching.server.state).await.unwrap();
    watching.livekit.deleted(&orphan).await;
    let asked = watching.livekit.calls("DeleteRoom");
    assert!(
        !asked.contains(&json!({ "room": other_server })),
        "{asked:?}"
    );
}

/// A live link's room that LiveKit lost, as when it restarts, is created
/// again with its participant limit; an ended link's is not.
#[tokio::test]
async fn reconciliation_creates_again_the_room_of_a_live_link_that_livekit_lost() {
    let watching = Watching::start(2).await;
    let ana = watching.server.new_member().create().await;
    let bia = watching.server.new_member().create().await;
    // The ended link first: its room would be created before the live one's.
    let ended = watching.live_link(&bia, "b").await;
    let live = watching.live_link(&ana, "a").await;
    let (live_room, ended_room) = (watching.room(live.id), watching.room(ended.id));
    watching.livekit.created(&ended_room, 3, 1).await;
    assert_eq!(watching.end(&bia, ended.id).await.0, StatusCode::NO_CONTENT);
    watching.livekit.deleted(&ended_room).await;
    watching.livekit.created(&live_room, 3, 1).await;
    watching.livekit.forget(&live_room);
    reconcile(&watching.server.state).await.unwrap();
    watching.livekit.created(&live_room, 3, 2).await;
    watching.livekit.created(&ended_room, 3, 1).await;
}

/// voice.md §8: guests read how many watch in the room's metadata, which the
/// server writes at most once a second, only when the count changed, and
/// again into a room LiveKit lost and the reconciliation created anew.
#[tokio::test]
async fn the_guest_count_is_written_into_the_rooms_metadata() {
    let watching = Watching::start(10).await;
    let ana = watching.server.new_member().create().await;
    let link = watching.live_link(&ana, "a").await;
    let (state, room) = (&watching.server.state, watching.room(link.id));
    let start = Instant::now();
    let second = Duration::from_secs(1);
    sweep(state, start).await;
    watching.livekit.watching(&room, 0, 1).await;
    watching.guest_joins(link.id, &guest("d"), "EV_g1").await;
    watching.guest_joins(link.id, &guest("e"), "EV_g2").await;
    // Within the second of the last write it waits; then the latest count.
    sweep(state, start + second / 2).await;
    sweep(state, start + second).await;
    watching.livekit.watching(&room, 2, 2).await;
    // Unchanged, nothing is written: LiveKit's calls run in order, so once
    // the room is created again, a write queued before it would show.
    sweep(state, start + second * 3).await;
    watching.livekit.forget(&room);
    reconcile(state).await.unwrap();
    watching.livekit.created(&room, 11, 2).await;
    assert_eq!(watching.livekit.metadata(&room).len(), 2);
    sweep(state, start + second * 4).await;
    watching.livekit.watching(&room, 2, 3).await;
}
