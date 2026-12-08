//! Reply mentions and silent messages (`docs/spec/chat.md` §3).

use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::common;

use common::{Client, Server};

/// Unread mentions of `client` in the default channel.
async fn unread_mentions(server: &Server, client: &Client) -> u64 {
    let (code, states) = server
        .act(client, Method::GET, "/read-states", Value::Null)
        .await;
    assert_eq!(code, StatusCode::OK, "{states}");
    let mut states = states.as_array().unwrap().iter();
    let general = states.find(|state| state["channelId"] == 1).unwrap();
    general["mentions"].as_u64().unwrap()
}

#[tokio::test]
async fn replies_mention_the_replied_author_only_when_asked() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let bia = server.new_member().create().await;
    let question = server.new_message(&ana).content("anyone?").create().await;
    let reply = |content: &str| {
        server
            .new_message(&bia)
            .content(content)
            .reply_to(question.id)
    };
    let none: [u64; 0] = [];
    assert_eq!(
        reply("me").create().await.mentions,
        none,
        "absent means false"
    );
    assert_eq!(
        reply("me").mention_replied(false).create().await.mentions,
        none
    );
    assert_eq!(unread_mentions(&server, &ana).await, 0);

    let pinged = reply("me").mention_replied(true).create().await;
    assert_eq!(pinged.mentions, [ana.id]);
    let content = format!("<@{}> me too", ana.id);
    let named = reply(&content).mention_replied(true).create().await;
    assert_eq!(named.mentions, [ana.id], "once");
    assert_eq!(unread_mentions(&server, &ana).await, 2);
}

#[tokio::test]
async fn replying_to_oneself_mentions_nobody() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let question = server.new_message(&ana).create().await;
    let none: [u64; 0] = [];
    let own = server.new_message(&ana).content("me").reply_to(question.id);
    assert_eq!(
        own.mention_replied(true).create().await.mentions,
        none,
        "not oneself"
    );
}

#[tokio::test]
async fn silent_messages_are_flagged_and_still_counted() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let bia = server.new_member().create().await;
    let content = format!("<@{}> sleep well", ana.id);
    let silent = server.new_message(&bia).content(&content).silent(true);
    let silent = silent.create().await;
    assert!(silent.silent);
    assert_eq!(
        unread_mentions(&server, &ana).await,
        1,
        "mentions still count"
    );
    let loud = server.new_message(&bia).silent(false).create().await;
    let (_, history) = server
        .act(&ana, Method::GET, "/channels/1/messages", Value::Null)
        .await;
    assert_eq!(history[0]["silent"], true);
    assert!(
        history[1].get("silent").is_none(),
        "absent when false: {}",
        history[1]
    );
    assert_eq!(history[1]["id"], loud.id);

    let path = format!("/messages/{}", silent.id);
    let fix = json!({ "content": "sleep well" });
    let (status, edited) = server.act(&bia, Method::PATCH, &path, fix).await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["silent"], true, "edits keep the flag");
    assert_eq!(unread_mentions(&server, &ana).await, 0);
}

#[tokio::test]
async fn edits_keep_the_reply_mention() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let bia = server.new_member().create().await;
    let question = server.new_message(&ana).create().await;
    let content = format!("<@{}> yes", bia.id);
    let answer = server
        .new_message(&bia)
        .content(&content)
        .reply_to(question.id)
        .mention_replied(true);
    let answer = answer.create().await;
    let mut both = vec![ana.id, bia.id];
    both.sort_unstable();
    assert_eq!(answer.mentions, both);
    let path = format!("/messages/{}", answer.id);
    let (_, edited) = server
        .act(&bia, Method::PATCH, &path, json!({ "content": "no" }))
        .await;
    assert_eq!(
        edited["mentions"],
        json!([ana.id]),
        "the content's mention goes"
    );
}
