//! Rate limits and the audit log over HTTP.

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use partycast_protocol::Role;
use partycast_server::db::Database;
use partycast_server::{http, keys};
use serde_json::{Value, json};
use tower::ServiceExt;

mod common;

use common::{Client, Server, error, expected};

#[tokio::test]
async fn sending_too_fast_is_rate_limited() {
    let server = Server::new();
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let body = json!({ "content": "spam" });
    for _ in 0..10 {
        let (status, _) = server
            .act(&ana, Method::POST, "/channels/1/messages", body.clone())
            .await;
        assert_eq!(status, StatusCode::CREATED);
    }
    let limited = server
        .act(&ana, Method::POST, "/channels/1/messages", body.clone())
        .await;
    assert_eq!(
        error(limited),
        expected(StatusCode::TOO_MANY_REQUESTS, "rate_limited")
    );
    let (status, _) = server
        .act(&bia, Method::POST, "/channels/1/messages", body)
        .await;
    assert_eq!(status, StatusCode::CREATED, "limits are per member");
}

/// A challenge request from `address`, as a reverse proxy would forward it.
async fn challenge_from(state: &http::AppState, address: &str) -> (StatusCode, Option<String>) {
    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/challenge")
        .header("content-type", "application/json")
        .header("x-real-ip", address)
        .body(Body::from(
            json!({ "clientNonce": "A".repeat(43) }).to_string(),
        ))
        .unwrap();
    let response = http::router(state.clone()).oneshot(request).await.unwrap();
    let retry = response.headers().get("retry-after");
    let retry = retry.map(|value| value.to_str().unwrap().to_owned());
    (response.status(), retry)
}

#[tokio::test]
async fn sign_in_is_limited_per_proxied_client_address() {
    let dir = tempfile::tempdir().unwrap();
    let mut config = common::config(dir.path());
    config.client_ip_header = Some("X-Real-IP".into());
    let key = keys::load_or_create(dir.path()).unwrap();
    let state = http::AppState::new(&config, key, Database::open(dir.path()).unwrap(), None);
    for _ in 0..20 {
        assert_eq!(
            challenge_from(&state, "203.0.113.7").await.0,
            StatusCode::OK
        );
    }
    let limited = challenge_from(&state, "203.0.113.7").await;
    assert_eq!(
        limited,
        (StatusCode::TOO_MANY_REQUESTS, Some("3".to_owned()))
    );
    assert_eq!(
        challenge_from(&state, "198.51.100.2").await.0,
        StatusCode::OK
    );
}

/// A promotion, a new channel and a moderator's deletion, by three members.
async fn moderate(server: &Server) -> (Client, Client) {
    let admin = server.member(Role::Admin, 1, "Ana").await;
    let member = server.member(Role::Member, 2, "Bia").await;
    let moderator = server.member(Role::Moderator, 3, "Mod").await;
    let path = format!("/members/{}", member.id);
    let promote = json!({ "role": "moderator" });
    server.act(&admin, Method::PATCH, &path, promote).await;
    let games = json!({ "name": "games", "kind": "text" });
    server.act(&admin, Method::POST, "/channels", games).await;
    let spam = json!({ "content": "spam" });
    let (_, message) = server
        .act(&member, Method::POST, "/channels/1/messages", spam)
        .await;
    let path = format!("/messages/{}", message["id"]);
    server
        .act(&moderator, Method::DELETE, &path, Value::Null)
        .await;
    (admin, member)
}

#[tokio::test]
async fn admins_read_who_changed_what() {
    let server = Server::new();
    let (admin, member) = moderate(&server).await;
    let (status, log) = server
        .act(&admin, Method::GET, "/audit-log", Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK);
    let entries = log.as_array().unwrap();
    let actions: Vec<&str> = entries
        .iter()
        .map(|e| e["action"].as_str().unwrap())
        .collect();
    let newest = [
        "messageDeleted",
        "channelCreated",
        "roleChanged",
        "memberJoined",
    ];
    assert_eq!(actions[..4], newest);
    assert_eq!(
        log[0]["detail"],
        member.id.to_string(),
        "the deleted message's author"
    );
    assert_eq!(log[2]["targetId"], member.id);
    assert_eq!(log[2]["detail"], "moderator");
    let denied = server
        .act(&member, Method::GET, "/audit-log", Value::Null)
        .await;
    assert_eq!(error(denied), expected(StatusCode::FORBIDDEN, "forbidden"));
}

#[tokio::test]
async fn deleting_ones_own_message_is_not_audited() {
    let server = Server::new();
    let admin = server.member(Role::Admin, 1, "Ana").await;
    let body = json!({ "content": "typo" });
    let (_, message) = server
        .act(&admin, Method::POST, "/channels/1/messages", body)
        .await;
    server
        .act(
            &admin,
            Method::DELETE,
            &format!("/messages/{}", message["id"]),
            Value::Null,
        )
        .await;
    let (_, log) = server
        .act(&admin, Method::GET, "/audit-log?limit=1", Value::Null)
        .await;
    assert_eq!(log[0]["action"], "memberJoined");
}
