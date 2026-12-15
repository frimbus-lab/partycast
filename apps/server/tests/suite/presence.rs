//! Idle presence over the realtime WebSocket (`docs/spec/realtime.md` §4).

use std::time::Duration;

use serde_json::{Value, json};

use crate::common;

use common::Server;
use common::realtime::{Socket, connect, listen, next, quiet, send};

async fn status(socket: &mut Socket, status: &str) {
    send(socket, json!({ "type": "status", "status": status })).await;
}

/// The `presence` frame's member, `online` and `status`.
fn presence(frame: &Value) -> (u64, bool, &str) {
    assert_eq!(frame["type"], "presence", "{frame}");
    let online = frame["online"].as_bool().unwrap();
    (
        frame["memberId"].as_u64().unwrap(),
        online,
        frame["status"].as_str().unwrap(),
    )
}

/// The next frame, which must come sooner than the status throttle allows.
async fn promptly(socket: &mut Socket) -> Value {
    let frame = tokio::time::timeout(Duration::from_millis(1500), next(socket)).await;
    frame.expect("a frame before the throttle interval")
}

#[tokio::test]
async fn idle_members_stay_online_for_clients_that_only_read_online() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member().create().await;
    let bia = server.new_member().create().await;
    let (mut watcher, _) = connect(address, &ana, Value::Null).await;
    let (mut away, _) = connect(address, &bia, Value::Null).await;
    let arrived = next(&mut watcher).await;
    assert_eq!(presence(&arrived), (bia.id, true, "online"));
    status(&mut away, "idle").await;
    let idle = promptly(&mut watcher).await;
    assert_eq!(presence(&idle), (bia.id, true, "idle"));
    away.close(None).await.unwrap();
    let left = next(&mut watcher).await;
    assert_eq!(presence(&left), (bia.id, false, "offline"));
    let seqs = [&arrived, &idle, &left].map(|frame| frame["seq"].as_u64().unwrap());
    assert!(seqs.is_sorted() && seqs[0] < seqs[2], "{seqs:?}");
}

#[tokio::test]
async fn a_member_is_idle_only_when_every_connection_is() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member().create().await;
    let bia = server.new_member().create().await;
    let (mut desk, _) = connect(address, &bia, Value::Null).await;
    let (mut phone, _) = connect(address, &bia, Value::Null).await;
    let (mut watcher, _) = connect(address, &ana, Value::Null).await;
    status(&mut desk, "idle").await;
    quiet(&mut watcher, Duration::from_millis(300)).await;
    status(&mut phone, "idle").await;
    assert_eq!(
        presence(&promptly(&mut watcher).await),
        (bia.id, true, "idle")
    );
    desk.close(None).await.unwrap();
    quiet(&mut watcher, Duration::from_millis(300)).await;
    phone.close(None).await.unwrap();
    assert_eq!(
        presence(&next(&mut watcher).await),
        (bia.id, false, "offline")
    );
}

#[tokio::test]
async fn ready_lists_each_connected_members_status() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member().create().await;
    let bia = server.new_member().create().await;
    let (mut away, _) = connect(address, &bia, Value::Null).await;
    status(&mut away, "idle").await;
    assert_eq!(presence(&promptly(&mut away).await).2, "idle");
    let (_socket, ready) = connect(address, &ana, Value::Null).await;
    let mut expected = [(ana.id, "online"), (bia.id, "idle")];
    expected.sort_unstable();
    let presences = expected.map(|(id, status)| json!({ "memberId": id, "status": status }));
    assert_eq!(ready["presences"], json!(presences));
    assert_eq!(ready["online"], json!(expected.map(|(id, _)| id)));
}

#[tokio::test]
async fn status_changes_are_throttled_and_the_latest_wins() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member().create().await;
    let (mut socket, _) = connect(address, &ana, Value::Null).await;
    for ignored in ["offline", "busy"] {
        status(&mut socket, ignored).await;
    }
    status(&mut socket, "idle").await;
    let idle = promptly(&mut socket).await;
    assert_eq!(
        presence(&idle).2,
        "idle",
        "ignored statuses use no allowance"
    );
    status(&mut socket, "online").await;
    status(&mut socket, "idle").await;
    status(&mut socket, "online").await;
    quiet(&mut socket, Duration::from_millis(1000)).await;
    let online = next(&mut socket).await;
    assert_eq!(presence(&online), (ana.id, true, "online"));
    quiet(&mut socket, Duration::from_millis(300)).await;
}
