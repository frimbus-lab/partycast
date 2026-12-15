//! Message history, editing, deleting, reactions, mentions and read state.

use axum::http::{Method, StatusCode};
use partycast_protocol::Role;
use rstest::rstest;
use serde_json::{Value, json};

use crate::common;

use common::{Client, Server, error, expected};

/// The default channel every new server has.
const GENERAL: &str = "/channels/1/messages";

async fn send(server: &Server, client: &Client, content: &str) -> Value {
    let body = json!({ "content": content });
    let (status, message) = server.act(client, Method::POST, GENERAL, body).await;
    assert_eq!(status, StatusCode::CREATED, "{message}");
    message
}

async fn get(server: &Server, client: &Client, path: &str) -> Value {
    let (status, body) = server.act(client, Method::GET, path, Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

fn ids(messages: &Value) -> Vec<u64> {
    let list = messages.as_array().unwrap();
    list.iter().map(|m| m["id"].as_u64().unwrap()).collect()
}

#[tokio::test]
async fn history_pages_backwards_and_forwards() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let mut sent = Vec::new();
    for _ in 0..5 {
        sent.push(server.new_message(&ana).create().await.id);
    }
    let newest = get(&server, &ana, &format!("{GENERAL}?limit=2")).await;
    assert_eq!(ids(&newest), sent[3..]);
    let before = get(
        &server,
        &ana,
        &format!("{GENERAL}?limit=2&before={}", sent[3]),
    )
    .await;
    assert_eq!(ids(&before), sent[1..3]);
    let after = get(&server, &ana, &format!("{GENERAL}?after={}", sent[2])).await;
    assert_eq!(ids(&after), sent[3..]);
}

#[tokio::test]
async fn history_around_a_message_centres_on_it() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let mut sent = Vec::new();
    for _ in 0..6 {
        sent.push(server.new_message(&ana).create().await.id);
    }
    let around = |id: u64, limit: u32| format!("{GENERAL}?around={id}&limit={limit}");
    let middle = get(&server, &ana, &around(sent[3], 4)).await;
    assert_eq!(
        ids(&middle),
        sent[1..5],
        "two older, the message, one newer"
    );
    let newest = get(&server, &ana, &around(sent[5], 3)).await;
    assert_eq!(ids(&newest), sent[3..], "older ones fill the page");
    let default_page = get(&server, &ana, &format!("{GENERAL}?around={}", sent[0])).await;
    assert_eq!(ids(&default_page), sent);
}

#[tokio::test]
async fn history_around_a_message_elsewhere_is_not_found() {
    let server = Server::new();
    let owner = server.new_member().role(Role::Owner).create().await;
    let other = server.new_channel(&owner).create().await;
    let elsewhere = server.new_message(&owner).channel(other.id).create().await;
    let deleted = server.new_message(&owner).create().await;
    let path = format!("/messages/{}", deleted.id);
    server.act(&owner, Method::DELETE, &path, Value::Null).await;
    for id in [elsewhere.id, deleted.id, 999] {
        let path = format!("{GENERAL}?around={id}");
        let missing = server.act(&owner, Method::GET, &path, Value::Null).await;
        assert_eq!(
            error(missing),
            expected(StatusCode::NOT_FOUND, "not_found"),
            "{id}"
        );
    }
}

#[rstest]
#[case::both_directions("?before=9&after=1")]
#[case::around_and_before("?around=5&before=9")]
#[case::around_and_after("?around=5&after=1")]
#[case::empty_page("?limit=0")]
#[case::page_too_large("?limit=101")]
#[case::not_a_number("?before=x")]
#[tokio::test]
async fn history_rejects_bad_queries(#[case] query: &str) {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let path = format!("{GENERAL}{query}");
    let response = server.act(&ana, Method::GET, &path, Value::Null).await;
    assert_eq!(
        error(response),
        expected(StatusCode::BAD_REQUEST, "bad_request")
    );
}

#[tokio::test]
async fn history_of_a_missing_channel_is_not_found() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let path = "/channels/99/messages";
    let missing = server.act(&ana, Method::GET, path, Value::Null).await;
    assert_eq!(error(missing), expected(StatusCode::NOT_FOUND, "not_found"));
}

#[tokio::test]
async fn only_authors_edit() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let bia = server.new_member().create().await;
    let message = server.new_message(&ana).create().await;
    let path = format!("/messages/{}", message.id);
    let fix = json!({ "content": "second draft" });

    let denied = server.act(&bia, Method::PATCH, &path, fix.clone()).await;
    assert_eq!(error(denied), expected(StatusCode::FORBIDDEN, "forbidden"));
    let (status, edited) = server.act(&ana, Method::PATCH, &path, fix).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(edited["content"], "second draft");
    assert!(edited["editedAt"].is_u64());
}

#[tokio::test]
async fn authors_and_moderators_delete() {
    let server = Server::new();
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let moderator = server.member(Role::Moderator, 3, "Mod").await;
    let message = send(&server, &ana, "spam").await;
    let path = format!("/messages/{}", message["id"]);
    let body = json!({ "content": "please stop", "replyTo": message["id"] });
    let (_, reply) = server.act(&bia, Method::POST, GENERAL, body).await;

    let denied = server.act(&bia, Method::DELETE, &path, Value::Null).await;
    assert_eq!(error(denied), expected(StatusCode::FORBIDDEN, "forbidden"));
    let (status, _) = server
        .act(&moderator, Method::DELETE, &path, Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let history = get(&server, &bia, GENERAL).await;
    assert_eq!(ids(&history), [reply["id"].as_u64().unwrap()]);
    assert_eq!(
        history[0]["replyTo"], message["id"],
        "replies outlive their target"
    );
    let late = json!({ "content": "?", "replyTo": message["id"] });
    let refused = server.act(&bia, Method::POST, GENERAL, late).await;
    assert_eq!(
        error(refused),
        expected(StatusCode::BAD_REQUEST, "bad_request")
    );
}

#[tokio::test]
async fn reactions_are_per_member_and_idempotent() {
    let server = Server::new();
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let message = send(&server, &ana, "gg").await;
    let path = format!("/messages/{}/reactions/%F0%9F%8E%89", message["id"]);
    for client in [&ana, &bia, &bia] {
        let (status, _) = server.act(client, Method::PUT, &path, Value::Null).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    server.act(&ana, Method::DELETE, &path, Value::Null).await;
    let history = get(&server, &ana, GENERAL).await;
    let expected_reactions = json!([{ "emoji": "🎉", "memberIds": [bia.id] }]);
    assert_eq!(history[0]["reactions"], expected_reactions);

    // Whitespace, plain text, and a text-default symbol without U+FE0F are not emoji.
    for emoji in ["a%20b", "lol", "%C2%A9"] {
        let path = format!("/messages/{}/reactions/{emoji}", message["id"]);
        let invalid = server.act(&ana, Method::PUT, &path, Value::Null).await;
        assert_eq!(
            error(invalid),
            expected(StatusCode::BAD_REQUEST, "bad_request"),
            "{emoji}"
        );
    }
    let copyright = format!("/messages/{}/reactions/%C2%A9%EF%B8%8F", message["id"]);
    let (status, _) = server.act(&ana, Method::PUT, &copyright, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn mentions_count_until_read() {
    let server = Server::new();
    let ana = server.member(Role::Member, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let older = send(&server, &ana, "hello").await;
    let message = send(
        &server,
        &ana,
        &format!("<@{}> look; <@999> is nobody", bia.id),
    )
    .await;
    assert_eq!(message["mentions"], json!([bia.id]));
    let unread = get(&server, &bia, "/read-states").await;
    assert_eq!(general(&unread), json!({ "channelId": 1, "mentions": 1 }));

    let read = json!({ "messageId": message["id"] });
    let (status, _) = server
        .act(&bia, Method::PUT, "/channels/1/read", read)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let stale = json!({ "messageId": older["id"] });
    server
        .act(&bia, Method::PUT, "/channels/1/read", stale)
        .await;
    let caught_up = get(&server, &bia, "/read-states").await;
    let expected_state = json!({ "channelId": 1, "lastReadId": message["id"], "mentions": 0 });
    assert_eq!(
        general(&caught_up),
        expected_state,
        "read state never moves backwards"
    );
}

#[tokio::test]
async fn marking_read_up_to_message_zero_is_a_bad_request() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let response = server
        .act(
            &ana,
            Method::PUT,
            "/channels/1/read",
            json!({ "messageId": 0 }),
        )
        .await;
    assert_eq!(
        error(response),
        expected(StatusCode::BAD_REQUEST, "bad_request")
    );
}

#[tokio::test]
async fn sending_marks_ones_own_message_read() {
    let server = Server::new();
    let ana = server.member(Role::Member, 1, "Ana").await;
    let message = send(&server, &ana, "hi").await;
    let ahead = json!({ "messageId": 999 });
    server
        .act(&ana, Method::PUT, "/channels/1/read", ahead)
        .await;
    let states = get(&server, &ana, "/read-states").await;
    assert_eq!(
        general(&states)["lastReadId"],
        message["id"],
        "never past the newest message"
    );
}

#[rstest]
#[case::blank(" \n ".to_owned())]
#[case::oversized("a".repeat(4001))]
#[tokio::test]
async fn blank_or_oversized_messages_are_refused(#[case] content: String) {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let body = json!({ "content": content });
    let response = server.act(&ana, Method::POST, GENERAL, body).await;
    assert_eq!(
        error(response),
        expected(StatusCode::BAD_REQUEST, "invalid_message")
    );
}

#[tokio::test]
async fn ids_of_deleted_messages_are_never_reused() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let first = server.new_message(&ana).create().await;
    let path = format!("/messages/{}", first.id);
    server.act(&ana, Method::DELETE, &path, Value::Null).await;
    let second = server.new_message(&ana).create().await;
    assert!(second.id > first.id);
}

#[tokio::test]
async fn a_message_holds_at_most_twenty_kinds_of_reaction() {
    let server = Server::new();
    let ana = server.member(Role::Member, 1, "Ana").await;
    let message = send(&server, &ana, "vote").await;
    // Twenty different faces, from U+1F600, percent-encoded.
    let react = |n: u8| {
        format!(
            "/messages/{}/reactions/%F0%9F%98%{:02X}",
            message["id"],
            0x80 + n
        )
    };
    for n in 0..20 {
        let (status, _) = server.act(&ana, Method::PUT, &react(n), Value::Null).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let over = server.act(&ana, Method::PUT, &react(20), Value::Null).await;
    assert_eq!(
        error(over),
        expected(StatusCode::CONFLICT, "reaction_limit")
    );
    let (status, _) = server.act(&ana, Method::PUT, &react(0), Value::Null).await;
    assert_eq!(
        status,
        StatusCode::NO_CONTENT,
        "existing kinds can still be added"
    );
}

#[tokio::test]
async fn reading_an_empty_channel_records_nothing() {
    let server = Server::new();
    let ana = server.member(Role::Member, 1, "Ana").await;
    let read = json!({ "messageId": 5 });
    let (status, _) = server
        .act(&ana, Method::PUT, "/channels/1/read", read)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let recorded = get(&server, &ana, "/read-states").await;
    assert_eq!(general(&recorded), json!({ "channelId": 1, "mentions": 0 }));
}

/// The read state of `general`, channel 1, among `states`.
fn general(states: &Value) -> Value {
    let mut states = states.as_array().unwrap().iter();
    states
        .find(|state| state["channelId"] == 1)
        .cloned()
        .unwrap_or_default()
}
