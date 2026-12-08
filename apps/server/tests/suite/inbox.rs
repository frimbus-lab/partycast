//! Sibling messages (`docs/spec/chat.md` §13, ADR 0032): sealed messages
//! between two keys of one member, delivered only to the recipient key.

use std::time::Duration;

use axum::http::{Method, StatusCode};
use data_encoding::BASE64URL_NOPAD;
use partycast_protocol::Role;
use serde_json::{Value, json};

use crate::common;

use common::devices::Linked;
use common::realtime::{connect, listen, next_event, quiet};
use common::{Response, Server, error, expected};

const KIB: usize = 1024;

async fn post(server: &Server, from: &Linked, to_key: u64, sealed: &[u8]) -> Response {
    let body = json!({ "toKey": to_key, "sealed": BASE64URL_NOPAD.encode(sealed) });
    server
        .act(&from.client, Method::POST, "/me/inbox", body)
        .await
}

async fn inbox(server: &Server, of: &Linked) -> Vec<Value> {
    let (status, body) = server
        .act(&of.client, Method::GET, "/me/inbox", Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body.as_array().unwrap().clone()
}

fn not_found() -> (StatusCode, String) {
    expected(StatusCode::NOT_FOUND, "not_found")
}

#[tokio::test]
async fn a_message_reaches_only_the_recipient_keys_connections() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let tablet = server.link_device(&ana).await;
    let laptop_id = server.key_id(&ana.client).await;
    let phone_id = server.key_id(&phone.client).await;
    let (mut on_phone, _) = connect(address, &phone.client, Value::Null).await;
    let (mut on_tablet, _) = connect(address, &tablet.client, Value::Null).await;
    let (status, posted) = post(&server, &ana, phone_id, b"sealed bytes").await;
    assert_eq!(status, StatusCode::CREATED, "{posted}");
    let event = next_event(&mut on_phone).await;
    assert_eq!(event["type"], "inbox", "{event}");
    let message = &event["message"];
    assert_eq!(
        (&message["id"], &message["fromKey"]),
        (&posted["id"], &json!(laptop_id))
    );
    assert_eq!(message["sealed"], BASE64URL_NOPAD.encode(b"sealed bytes"));
    quiet(&mut on_tablet, Duration::from_millis(300)).await;
    assert_eq!(inbox(&server, &phone).await, std::slice::from_ref(message));
}

#[tokio::test]
async fn only_the_recipient_key_lists_and_deletes_a_message() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let tablet = server.link_device(&ana).await;
    let phone_id = server.key_id(&phone.client).await;
    let (_, posted) = post(&server, &ana, phone_id, b"sealed bytes").await;
    assert_eq!(inbox(&server, &ana).await.len(), 0);
    assert_eq!(inbox(&server, &tablet).await.len(), 0);
    let path = format!("/me/inbox/{}", posted["id"]);
    let theirs = server
        .act(&tablet.client, Method::DELETE, &path, Value::Null)
        .await;
    assert_eq!(error(theirs), not_found());
    let (status, _) = server
        .act(&phone.client, Method::DELETE, &path, Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(inbox(&server, &phone).await.len(), 0);
    let again = server
        .act(&phone.client, Method::DELETE, &path, Value::Null)
        .await;
    assert_eq!(error(again), not_found());
}

#[tokio::test]
async fn messages_go_only_to_another_current_key_of_the_member() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let bia = server.new_member_with_device(Role::Member).await;
    let own = server.key_id(&ana.client).await;
    let bias = server.key_id(&bia.client).await;
    let phone_id = server.key_id(&phone.client).await;
    server.revoke(&ana, phone_id).await;
    for to_key in [own, bias, phone_id, 9999] {
        assert_eq!(
            error(post(&server, &ana, to_key, b"x").await),
            not_found(),
            "{to_key}"
        );
    }
}

#[tokio::test]
async fn revoking_the_recipient_deletes_what_waits_for_it() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let phone_id = server.key_id(&phone.client).await;
    let (status, _) = post(&server, &ana, phone_id, b"for the phone").await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = post(
        &server,
        &phone,
        server.key_id(&ana.client).await,
        b"from it",
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    server.revoke(&ana, phone_id).await;
    assert!(
        inbox(&server, &ana).await.is_empty(),
        "what it sent goes too"
    );
}

#[tokio::test]
async fn sealed_messages_are_base64url_of_at_most_64_kib() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let phone_id = server.key_id(&phone.client).await;
    let (status, _) = post(&server, &ana, phone_id, &vec![7; 64 * KIB]).await;
    assert_eq!(status, StatusCode::CREATED);
    let too_large = post(&server, &ana, phone_id, &vec![7; 64 * KIB + 1]).await;
    let bad_request = expected(StatusCode::BAD_REQUEST, "bad_request");
    assert_eq!(error(too_large), bad_request);
    for sealed in ["", "not base64!", "YQ=="] {
        let body = json!({ "toKey": phone_id, "sealed": sealed });
        let refused = server
            .act(&ana.client, Method::POST, "/me/inbox", body)
            .await;
        assert_eq!(error(refused), bad_request, "{sealed}");
    }
}

#[tokio::test]
async fn a_member_posts_sixty_messages_a_minute() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let ids = (
        server.key_id(&ana.client).await,
        server.key_id(&phone.client).await,
    );
    // A burst of 60, then one more a second; a slow test run earns a few more.
    let mut posted = 0;
    let limited = loop {
        // From each device in turn: the limit is the member's, not a key's.
        let (from, to) = [(&ana, ids.1), (&phone, ids.0)][posted % 2];
        let answer = post(&server, from, to, b"x").await;
        if answer.0 != StatusCode::CREATED {
            break answer;
        }
        posted += 1;
        assert!(posted < 150, "never limited");
    };
    assert!(
        posted >= 60,
        "the burst is 60, but only {posted} were posted"
    );
    assert_eq!(
        error(limited),
        expected(StatusCode::TOO_MANY_REQUESTS, "rate_limited")
    );
    let waiting = inbox(&server, &ana).await.len() + inbox(&server, &phone).await.len();
    assert_eq!(waiting, posted);
}
