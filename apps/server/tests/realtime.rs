//! The realtime WebSocket over a real TCP connection.

use std::net::SocketAddr;
use std::time::Duration;

use axum::http::{Method, StatusCode};
use futures_util::{SinkExt, StreamExt};
use partycast_protocol::Role;
use serde_json::{Value, json};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

mod common;

use common::{Client, Server};

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

async fn listen(server: &Server) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let router = partycast_server::http::router(server.state.clone());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    address
}

async fn open(address: SocketAddr) -> Socket {
    let url = format!("ws://{address}/api/v1/realtime");
    tokio_tungstenite::connect_async(url).await.unwrap().0
}

/// Connects, says hello, and returns the socket with its `ready` frame.
async fn connect(address: SocketAddr, client: &Client, resume: Value) -> (Socket, Value) {
    let mut socket = open(address).await;
    let mut hello = json!({ "type": "hello", "token": client.token });
    if !resume.is_null() {
        hello["resume"] = resume;
    }
    socket.send(Message::text(hello.to_string())).await.unwrap();
    let ready = next(&mut socket).await;
    assert_eq!(ready["type"], "ready", "{ready}");
    (socket, ready)
}

/// The next JSON frame, skipping pings.
async fn next(socket: &mut Socket) -> Value {
    loop {
        let frame = tokio::time::timeout(Duration::from_secs(2), socket.next()).await;
        match frame.expect("a frame within 2 seconds").unwrap().unwrap() {
            Message::Text(text) => return serde_json::from_str(&text).unwrap(),
            Message::Ping(_) | Message::Pong(_) => {}
            other => panic!("unexpected {other:?}"),
        }
    }
}

/// The close code the server ends the connection with.
async fn close_code(socket: &mut Socket) -> Option<CloseCode> {
    match socket.next().await {
        Some(Ok(Message::Close(frame))) => frame.map(|frame| frame.code),
        _ => None,
    }
}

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
