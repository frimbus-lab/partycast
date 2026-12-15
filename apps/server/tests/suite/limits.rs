//! Rate limits and the audit log over HTTP.

use std::net::SocketAddr;
use std::path::Path;

use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::http::{Method, Request, StatusCode};
use partycast_protocol::Role;
use partycast_server::client_ip::AddressSet;
use partycast_server::db::Database;
use partycast_server::{http, keys};
use serde_json::{Value, json};
use tower::ServiceExt;

use crate::common;

use common::{Client, Server, error, expected};

#[tokio::test]
async fn sending_too_fast_is_rate_limited() {
    let server = Server::new();
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let body = json!({ "content": "spam" });
    // A burst of 10, then one more a second; a slow test run earns a few more.
    let mut sent = 0;
    let limited = loop {
        let answer = server
            .act(&ana, Method::POST, "/channels/1/messages", body.clone())
            .await;
        if answer.0 != StatusCode::CREATED {
            break answer;
        }
        sent += 1;
        assert!(sent < 100, "never limited");
    };
    assert!(sent >= 10, "the burst is 10, but only {sent} were sent");
    assert_eq!(
        error(limited),
        expected(StatusCode::TOO_MANY_REQUESTS, "rate_limited")
    );
    let (status, _) = server
        .act(&bia, Method::POST, "/channels/1/messages", body)
        .await;
    assert_eq!(status, StatusCode::CREATED, "limits are per member");
}

/// A challenge request that arrived from `peer` with `headers`.
async fn challenge_from(
    state: &http::AppState,
    peer: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, Option<String>) {
    let mut request = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/challenge")
        .header("content-type", "application/json");
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let mut request = request
        .body(Body::from(
            json!({ "clientNonce": "A".repeat(43) }).to_string(),
        ))
        .unwrap();
    let peer = SocketAddr::new(peer.parse().unwrap(), 40000);
    request.extensions_mut().insert(ConnectInfo(peer));
    let response = http::router(state.clone()).oneshot(request).await.unwrap();
    let retry = response.headers().get("retry-after");
    let retry = retry.map(|value| value.to_str().unwrap().to_owned());
    (response.status(), retry)
}

/// A server that reads the client's address from `header`, believed from
/// `sources` when given.
fn state_reading(dir: &Path, header: &str, sources: Option<AddressSet>) -> http::AppState {
    let mut config = common::config(dir);
    config.client_ip_header = Some(header.into());
    config.client_ip_header_sources = sources;
    let key = keys::load_or_create(dir).unwrap();
    http::AppState::new(&config, key, Database::open(dir).unwrap(), None)
}

/// The reverse proxy on the server's private network.
const PROXY: &str = "10.0.1.5";
/// The sign-in challenges one address may request at once.
const CHALLENGE_BURST: usize = 20;

/// Requests challenges as `client` until one is refused: a burst, then one
/// more every 3 seconds, so a slow test run is let a few more through.
/// Returns how many were, and the refusal's `Retry-After`.
async fn until_limited(state: &http::AppState, client: &[(&str, &str)]) -> (usize, Option<String>) {
    let mut let_through = 0;
    loop {
        let (status, retry_after) = challenge_from(state, PROXY, client).await;
        if status != StatusCode::OK {
            assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
            return (let_through, retry_after);
        }
        let_through += 1;
        assert!(let_through < 200, "never limited");
    }
}

#[tokio::test]
async fn sign_in_is_limited_per_proxied_client_address() {
    let dir = tempfile::tempdir().unwrap();
    let state = state_reading(dir.path(), "X-Forwarded-For", None);
    let client = [("x-forwarded-for", "203.0.113.7")];
    let (let_through, retry_after) = until_limited(&state, &client).await;
    assert!(
        let_through >= CHALLENGE_BURST,
        "only {let_through} were let through"
    );
    // A request comes back every 3 seconds, and the last one came back at
    // most that long ago, so the wait left is 1 to 3 seconds. The exact
    // wait, on a clock the test sets, is limits.rs's to test.
    let seconds: u64 = retry_after.as_deref().unwrap_or_default().parse().unwrap();
    assert!((1..=3).contains(&seconds), "Retry-After: {seconds}");
    let other = [("x-forwarded-for", "2001:db8::2")];
    assert_eq!(
        challenge_from(&state, PROXY, &other).await.0,
        StatusCode::OK
    );
}

/// The `n`th challenge request from someone who reaches the reverse proxy
/// directly, bypassing the CDN, with a new forged address each time. The
/// proxy appends the address it saw to `X-Forwarded-For`.
async fn forged_challenge(state: &http::AppState, n: usize) -> StatusCode {
    let chain = format!("198.51.100.{n}, 203.0.113.9");
    let forged = format!("192.0.2.{n}");
    let headers = [
        ("x-forwarded-for", chain.as_str()),
        ("cf-connecting-ip", &forged),
    ];
    challenge_from(state, PROXY, &headers).await.0
}

#[tokio::test]
async fn a_client_cannot_forge_its_way_past_the_sign_in_limit() {
    let dir = tempfile::tempdir().unwrap();
    let cloudflare = Some(AddressSet::cloudflare());
    let state = state_reading(dir.path(), "CF-Connecting-IP", cloudflare);
    // A burst, then one more every 3 seconds; a slow test run earns a few more.
    let mut forged = 0;
    while forged_challenge(&state, forged).await == StatusCode::OK {
        forged += 1;
        assert!(forged < 200, "never limited");
    }
    assert!(forged >= CHALLENGE_BURST, "only {forged} were let through");
    let direct = [("cf-connecting-ip", "192.0.2.200")];
    assert_eq!(
        challenge_from(&state, "203.0.113.9", &direct).await.0,
        StatusCode::TOO_MANY_REQUESTS
    );
    let through_cloudflare = [
        ("x-forwarded-for", "104.16.0.1"),
        ("cf-connecting-ip", "192.0.2.200"),
    ];
    assert_eq!(
        challenge_from(&state, PROXY, &through_cloudflare).await.0,
        StatusCode::OK
    );
}

/// A promotion, a new channel and a moderator's deletion, by three members.
/// Returns the admin, the promoted member and the channel's name.
async fn moderate(server: &Server) -> (Client, Client, String) {
    let admin = server.new_member().role(Role::Admin).create().await;
    let member = server.new_member().create().await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let path = format!("/members/{}", member.id);
    let promote = json!({ "role": "moderator" });
    server.act(&admin, Method::PATCH, &path, promote).await;
    let channel = server.new_channel(&admin).create().await;
    let message = server.new_message(&member).create().await;
    let path = format!("/messages/{}", message.id);
    server
        .act(&moderator, Method::DELETE, &path, Value::Null)
        .await;
    (admin, member, channel.name)
}

#[tokio::test]
async fn admins_read_who_changed_what() {
    let server = Server::new();
    let (admin, member, channel) = moderate(&server).await;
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
    assert_eq!(log[1]["detail"], channel);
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
    let (status, message) = server
        .act(&admin, Method::POST, "/channels/1/messages", body)
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let path = format!("/messages/{}", message["id"]);
    let (status, _) = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, log) = server
        .act(&admin, Method::GET, "/audit-log?limit=1", Value::Null)
        .await;
    assert_eq!(log[0]["action"], "memberJoined");
}
