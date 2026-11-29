//! New members (ADR 0023): someone who joins through an invitation that needs
//! approval sees only the welcome channel, over HTTP and realtime, until a
//! moderator approves them. Every endpoint enforces it; the client is not
//! trusted.

use axum::http::{Method, StatusCode};
use partycast_protocol::Role;
use serde_json::{Value, json};

mod common;

use common::{Client, Server, error, expected};

/// Channel 2 is `welcome` on a new server, and channel 1 `general`.
const WELCOME: u64 = 2;
const GENERAL: u64 = 1;

fn not_found() -> (StatusCode, String) {
    expected(StatusCode::NOT_FOUND, "not_found")
}

async fn channel_ids(server: &Server, client: &Client) -> Vec<u64> {
    let (_, list) = server
        .act(client, Method::GET, "/channels", Value::Null)
        .await;
    let list = list.as_array().unwrap().iter();
    list.map(|channel| channel["id"].as_u64().unwrap())
        .collect()
}

#[tokio::test]
async fn a_new_server_starts_with_a_welcome_channel_at_the_top() {
    let server = Server::new();
    let member = server.new_member().create().await;
    let (_, profile) = server
        .act(&member, Method::GET, "/server", Value::Null)
        .await;
    assert_eq!(profile, json!({ "welcomeChannelId": WELCOME }));
    assert_eq!(channel_ids(&server, &member).await, [WELCOME, GENERAL]);
}

#[tokio::test]
async fn a_new_member_sees_and_uses_only_the_welcome_channel() {
    let server = Server::new();
    let member = server.new_member().create().await;
    let message = server.new_message(&member).channel(GENERAL).create().await;
    let newcomer = server.new_member().role(Role::NewMember).create().await;
    assert_eq!(channel_ids(&server, &newcomer).await, [WELCOME]);
    let (_, reads) = server
        .act(&newcomer, Method::GET, "/read-states", Value::Null)
        .await;
    assert!(
        reads
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["channelId"] == WELCOME),
        "{reads}"
    );
    let sent = server
        .new_message(&newcomer)
        .channel(WELCOME)
        .create()
        .await;
    assert_eq!(sent.channel_id, WELCOME);
    let path = format!("/messages/{}/reactions/%F0%9F%91%8B", sent.id);
    let (status, _) = server.act(&newcomer, Method::PUT, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    for (method, path, body) in hidden_requests(GENERAL, message.id) {
        let response = server.act(&newcomer, method.clone(), &path, body).await;
        assert_eq!(error(response), not_found(), "{method} {path}");
    }
}

/// Every request about channel `channel` or its message `message`.
fn hidden_requests(channel: u64, message: u64) -> Vec<(Method, String, Value)> {
    let text = json!({ "content": "hello" });
    vec![
        (
            Method::GET,
            format!("/channels/{channel}/messages"),
            Value::Null,
        ),
        (
            Method::POST,
            format!("/channels/{channel}/messages"),
            text.clone(),
        ),
        (
            Method::PUT,
            format!("/channels/{channel}/read"),
            json!({ "messageId": message }),
        ),
        (Method::PATCH, format!("/messages/{message}"), text),
        (Method::DELETE, format!("/messages/{message}"), Value::Null),
        (
            Method::PUT,
            format!("/messages/{message}/reactions/%F0%9F%91%8B"),
            Value::Null,
        ),
        (
            Method::DELETE,
            format!("/messages/{message}/reactions/%F0%9F%91%8B"),
            Value::Null,
        ),
        (
            Method::GET,
            format!("/channels/{WELCOME}/messages?around={message}"),
            Value::Null,
        ),
    ]
}

#[tokio::test]
async fn a_new_member_may_not_invite_or_administer() {
    let server = Server::new();
    let newcomer = server.new_member().role(Role::NewMember).create().await;
    let forbidden = expected(StatusCode::FORBIDDEN, "forbidden");
    let invite = json!({ "role": "newMember" });
    let response = server
        .act(&newcomer, Method::POST, "/invitations", invite)
        .await;
    assert_eq!(error(response), forbidden);
    for path in ["/invitations", "/bans", "/audit-log", "/server/version"] {
        let response = server.act(&newcomer, Method::GET, path, Value::Null).await;
        assert_eq!(error(response), forbidden, "{path}");
    }
}

#[tokio::test]
async fn without_a_welcome_channel_a_new_member_sees_no_channel() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let newcomer = server.new_member().role(Role::NewMember).create().await;
    let path = format!("/channels/{WELCOME}");
    let (status, _) = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, profile) = server
        .act(&admin, Method::GET, "/server", Value::Null)
        .await;
    assert_eq!(profile, json!({}));
    assert_eq!(channel_ids(&server, &newcomer).await, Vec::<u64>::new());
}

#[tokio::test]
async fn admins_choose_the_welcome_channel_or_none() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let newcomer = server.new_member().role(Role::NewMember).create().await;
    let general = json!({ "welcomeChannelId": GENERAL });
    let refused = server
        .act(&moderator, Method::PATCH, "/server", general.clone())
        .await;
    assert_eq!(error(refused), expected(StatusCode::FORBIDDEN, "forbidden"));
    let (status, profile) = server.act(&admin, Method::PATCH, "/server", general).await;
    assert_eq!(
        (status, &profile["welcomeChannelId"]),
        (StatusCode::OK, &json!(GENERAL))
    );
    assert_eq!(channel_ids(&server, &newcomer).await, [GENERAL]);
    let none = json!({ "welcomeChannelId": null });
    let (_, profile) = server.act(&admin, Method::PATCH, "/server", none).await;
    assert!(profile.get("welcomeChannelId").is_none(), "{profile}");
    let missing = json!({ "welcomeChannelId": 99 });
    let response = server.act(&admin, Method::PATCH, "/server", missing).await;
    assert_eq!(error(response), not_found());
}
