//! The realtime WebSocket over a real TCP connection.

use std::time::Duration;

use axum::http::{Method, StatusCode};
use futures_util::SinkExt;
use partycast_protocol::Role;
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;

use crate::common;

use common::realtime::{Socket, close_code, connect, listen, next, open};
use common::{Client, Server};

async fn say(server: &Server, client: &Client, content: &str) -> Value {
    let body = json!({ "content": content });
    let (status, message) = server
        .act(client, Method::POST, "/channels/1/messages", body)
        .await;
    assert_eq!(status, StatusCode::CREATED);
    message
}

#[tokio::test]
async fn members_see_each_other_and_new_messages() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let (mut watcher, ready) = connect(address, &ana, Value::Null).await;
    assert_eq!(
        (&ready["online"], &ready["resumed"]),
        (&json!([ana.id]), &json!(false))
    );

    let (_bia_socket, _) = connect(address, &bia, Value::Null).await;
    let presence = next(&mut watcher).await;
    assert_eq!(
        (&presence["memberId"], &presence["online"]),
        (&json!(bia.id), &json!(true))
    );

    let message = say(&server, &bia, "oi").await;
    let created = next(&mut watcher).await;
    assert_eq!(
        (&created["type"], &created["message"]),
        (&json!("messageCreated"), &message)
    );
    assert!(created["seq"].as_u64() > presence["seq"].as_u64());
}

#[tokio::test]
async fn read_state_goes_only_to_its_member() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let (mut own, _) = connect(address, &ana, Value::Null).await;
    let (mut other, _) = connect(address, &bia, Value::Null).await;
    assert_eq!(next(&mut own).await["type"], "presence", "bia arriving");

    say(&server, &ana, "hi").await;
    assert_eq!(next(&mut own).await["type"], "messageCreated");
    assert_eq!(next(&mut own).await["type"], "readStateUpdated");
    assert_eq!(next(&mut other).await["type"], "messageCreated");
    say(&server, &bia, "hey").await;
    assert_eq!(
        next(&mut other).await["type"],
        "messageCreated",
        "not ana's read state"
    );
}

#[tokio::test]
async fn a_reconnecting_client_resumes_where_it_left_off() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let (mut socket, ready) = connect(address, &ana, Value::Null).await;
    let cursor = ready["cursor"].clone();
    socket.close(None).await.unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;

    let message = say(&server, &bia, "you missed this").await;
    let (mut socket, ready) = connect(address, &ana, cursor).await;
    assert_eq!(ready["resumed"], true);
    let mut missed = Vec::new();
    while missed
        .last()
        .is_none_or(|frame: &Value| frame["type"] != "messageCreated")
    {
        missed.push(next(&mut socket).await);
    }
    assert_eq!(missed[0]["type"], "presence", "ana going offline");
    assert_eq!(missed.last().unwrap()["message"], message);
}

async fn typing(socket: &mut Socket, channel_id: u64) {
    let frame = json!({ "type": "typing", "channelId": channel_id });
    socket.send(Message::text(frame.to_string())).await.unwrap();
}

#[tokio::test]
async fn typing_in_real_channels_reaches_others() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let cai = server.member(Role::Member, 3, "Cai").await;
    let (mut watcher, _) = connect(address, &ana, Value::Null).await;
    let (mut lost, _) = connect(address, &bia, Value::Null).await;
    let (mut typist, _) = connect(address, &cai, Value::Null).await;
    for _ in 0..2 {
        assert_eq!(next(&mut watcher).await["type"], "presence");
    }
    typing(&mut lost, 99).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    typing(&mut typist, 1).await;
    let frame = next(&mut watcher).await;
    assert_eq!(
        frame["type"], "typing",
        "no typing for a missing channel first"
    );
    assert_eq!(
        (&frame["channelId"], &frame["memberId"]),
        (&json!(1), &json!(cai.id))
    );
}

#[tokio::test]
async fn bad_handshakes_are_closed_with_a_reason() {
    let server = Server::new();
    let address = listen(&server).await;
    let mut socket = open(address).await;
    let hello = json!({ "type": "hello", "token": "forged" });
    socket.send(Message::text(hello.to_string())).await.unwrap();
    assert_eq!(close_code(&mut socket).await, Some(CloseCode::from(4001)));

    let mut socket = open(address).await;
    let typing = json!({ "type": "typing", "channelId": 1 });
    socket
        .send(Message::text(typing.to_string()))
        .await
        .unwrap();
    assert_eq!(close_code(&mut socket).await, Some(CloseCode::from(4003)));
}

#[tokio::test]
async fn shutting_down_closes_connections() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let (mut socket, _) = connect(address, &ana, Value::Null).await;
    server.state.shut_down();
    server
        .state
        .wait_for_disconnects(Duration::from_secs(3))
        .await;
    // The close frame was sent before the wait ended, so it is already here.
    let code = tokio::time::timeout(Duration::from_millis(200), close_code(&mut socket)).await;
    assert_eq!(code.ok().flatten(), Some(CloseCode::Away));
}

#[tokio::test]
async fn a_cursor_from_another_server_run_does_not_resume() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let stale = json!({ "epoch": "before the restart", "seq": 1 });
    let (_, ready) = connect(address, &ana, stale).await;
    assert_eq!(ready["resumed"], false);
}

#[tokio::test]
async fn unknown_client_frames_are_ignored() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let (mut socket, _) = connect(address, &ana, Value::Null).await;
    let future = json!({ "type": "voiceJoin", "channelId": 1 });
    socket
        .send(Message::text(future.to_string()))
        .await
        .unwrap();
    say(&server, &ana, "still here").await;
    assert_eq!(next(&mut socket).await["type"], "messageCreated");
}

#[tokio::test]
async fn ping_is_answered_with_its_nonce_after_the_replayed_events() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let (mut socket, ready) = connect(address, &ana, Value::Null).await;
    let cursor = ready["cursor"].clone();
    socket.close(None).await.unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    say(&server, &bia, "while you were away").await;

    let (mut socket, ready) = connect(address, &ana, cursor).await;
    assert_eq!(ready["resumed"], true);
    let ping = json!({ "type": "ping", "nonce": 4_000_000_000_u32 });
    socket.send(Message::text(ping.to_string())).await.unwrap();
    let mut frames = Vec::new();
    while frames
        .last()
        .is_none_or(|frame: &Value| frame["type"] != "pong")
    {
        frames.push(next(&mut socket).await);
    }
    let types: Vec<&Value> = frames.iter().map(|frame| &frame["type"]).collect();
    assert!(types.contains(&&json!("messageCreated")), "{types:?}");
    let answer = frames.last().unwrap();
    assert_eq!(
        answer,
        &json!({ "type": "pong", "nonce": 4_000_000_000_u32 })
    );
}

#[tokio::test]
async fn pong_never_overtakes_live_events_queued_before_it() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let (mut socket, _) = connect(address, &ana, Value::Null).await;
    for round in 0..6 {
        say(&server, &bia, &format!("queued {round}")).await;
    }
    let ping = json!({ "type": "ping", "nonce": 1 });
    socket.send(Message::text(ping.to_string())).await.unwrap();
    let mut created = 0;
    loop {
        let frame = next(&mut socket).await;
        if frame["type"] == "pong" {
            break;
        }
        created += usize::from(frame["type"] == "messageCreated");
    }
    assert_eq!(created, 6, "every event queued before the ping comes first");
}

#[tokio::test]
async fn a_member_holds_a_limited_number_of_connections() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let mut open_sockets = Vec::new();
    for _ in 0..8 {
        open_sockets.push(connect(address, &ana, Value::Null).await.0);
    }
    let mut extra = open(address).await;
    let hello = json!({ "type": "hello", "token": ana.token });
    extra.send(Message::text(hello.to_string())).await.unwrap();
    assert_eq!(close_code(&mut extra).await, Some(CloseCode::from(4004)));
}

#[tokio::test]
async fn concurrent_changes_arrive_in_commit_order() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let (mut watcher, _) = connect(address, &ana, Value::Null).await;
    // Stays within the burst of the message rate limit.
    for round in 0..8 {
        let message = say(&server, &ana, &format!("round {round}")).await;
        assert_eq!(next(&mut watcher).await["type"], "messageCreated");
        assert_eq!(next(&mut watcher).await["type"], "readStateUpdated");
        let path = format!("/messages/{}/reactions/%F0%9F%91%8D", message["id"]);
        tokio::join!(
            server.act(&ana, Method::PUT, &path, Value::Null),
            server.act(&bia, Method::PUT, &path, Value::Null),
        );
        next(&mut watcher).await;
        let last = next(&mut watcher).await;
        let reactors = last["message"]["reactions"][0]["memberIds"]
            .as_array()
            .unwrap()
            .len();
        assert_eq!(reactors, 2, "the newest event shows both reactions");
    }
}

/// The next event's `type`, and its value at `pointer` (a JSON pointer).
async fn event(socket: &mut Socket, pointer: &str) -> (Value, Value) {
    let frame = next(socket).await;
    (
        frame["type"].clone(),
        frame.pointer(pointer).cloned().unwrap_or_default(),
    )
}

/// Channel changes reach every member's app, so clients update without
/// reloading (realtime.md §1).
#[tokio::test]
async fn channel_changes_reach_every_member() {
    let server = Server::new();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let member = server.new_member().create().await;
    let (mut watcher, _) = connect(address, &member, Value::Null).await;

    let channel = server.new_channel(&admin).create().await;
    let created = event(&mut watcher, "/channel/id").await;
    assert_eq!(created, (json!("channelCreated"), json!(channel.id)));

    let path = format!("/channels/{}", channel.id);
    let rename = json!({ "name": "renamed", "position": 7 });
    server.act(&admin, Method::PATCH, &path, rename).await;
    let updated = next(&mut watcher).await;
    assert_eq!(updated["type"], "channelUpdated");
    assert_eq!(updated["channel"]["name"], "renamed");
    assert_eq!(updated["channel"]["position"], 7);

    server.act(&admin, Method::DELETE, &path, Value::Null).await;
    let deleted = event(&mut watcher, "/channelId").await;
    assert_eq!(deleted, (json!("channelDeleted"), json!(channel.id)));
}

/// A role change reaches the member it changes, whose app then shows the
/// controls the new role allows.
#[tokio::test]
async fn role_changes_reach_the_member_changed() {
    let server = Server::new();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let member = server.new_member().create().await;
    let (mut watcher, _) = connect(address, &member, Value::Null).await;

    let path = format!("/members/{}", member.id);
    let role = json!({ "role": "moderator" });
    server.act(&admin, Method::PATCH, &path, role).await;
    let frame = next(&mut watcher).await;
    assert_eq!(frame["type"], "memberUpdated");
    assert_eq!(frame["member"]["id"], member.id);
    assert_eq!(frame["member"]["role"], "moderator");
}
