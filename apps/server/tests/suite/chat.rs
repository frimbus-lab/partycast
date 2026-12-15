//! Roles, invitations and channels over HTTP.

use axum::http::{Method, StatusCode};
use partycast_protocol::Role;
use serde_json::{Value, json};

use crate::common;

use common::{Client, Server, error, expected};

fn forbidden() -> (StatusCode, String) {
    expected(StatusCode::FORBIDDEN, "forbidden")
}

async fn invite(server: &Server, client: &Client, role: &str) -> common::Response {
    let body = json!({ "role": role, "maxUses": 1, "expiresIn": 3600 });
    server.act(client, Method::POST, "/invitations", body).await
}

#[tokio::test]
async fn members_invite_members_only() {
    let server = Server::new();
    let member = server.member(Role::Member, 1, "Bia").await;
    let (status, created) = invite(&server, &member, "member").await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(
        created["link"]
            .as_str()
            .unwrap()
            .starts_with(common::ORIGIN)
    );
    assert_eq!(
        error(invite(&server, &member, "moderator").await),
        forbidden()
    );
    let (_, members) = server
        .act(&member, Method::GET, "/members", Value::Null)
        .await;
    assert_eq!(members.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn role_changes_stay_below_the_actor() {
    let server = Server::new();
    let admin = server.member(Role::Admin, 1, "Ana").await;
    let member = server.member(Role::Member, 2, "Bia").await;
    let path = format!("/members/{}", member.id);
    let promote = json!({ "role": "moderator" });
    let (status, updated) = server.act(&admin, Method::PATCH, &path, promote).await;
    assert_eq!(
        (status, &updated["role"]),
        (StatusCode::OK, &json!("moderator"))
    );

    let to_admin = json!({ "role": "admin" });
    let denied = server.act(&admin, Method::PATCH, &path, to_admin).await;
    assert_eq!(error(denied), forbidden());
    let own = format!("/members/{}", admin.id);
    let demote = json!({ "role": "member" });
    let denied = server.act(&admin, Method::PATCH, &own, demote).await;
    assert_eq!(error(denied), forbidden());
}

#[tokio::test]
async fn invitations_limits_stay_within_the_documented_range() {
    let server = Server::new();
    let admin = server.member(Role::Admin, 1, "Ana").await;
    let largest = 2_147_483_647_u32;
    for (field, value) in [
        ("maxUses", 0),
        ("expiresIn", 0),
        ("maxUses", largest + 1),
        ("expiresIn", largest + 1),
    ] {
        let body = json!({ "role": "member", field: value });
        let refused = server.act(&admin, Method::POST, "/invitations", body).await;
        assert_eq!(
            error(refused),
            expected(StatusCode::BAD_REQUEST, "bad_request"),
            "{field}"
        );
    }
    let body = json!({ "role": "member", "maxUses": largest, "expiresIn": largest });
    let (status, _) = server.act(&admin, Method::POST, "/invitations", body).await;
    assert_eq!(status, StatusCode::CREATED);
}

#[tokio::test]
async fn admins_list_and_revoke_invitations() {
    let server = Server::new();
    let admin = server.member(Role::Admin, 1, "Ana").await;
    let member = server.member(Role::Member, 2, "Bia").await;
    let (_, created) = invite(&server, &member, "member").await;
    let id = created["invitation"]["id"].as_u64().unwrap();

    let listing = server
        .act(&member, Method::GET, "/invitations", Value::Null)
        .await;
    assert_eq!(error(listing), forbidden());
    let (_, list) = server
        .act(&admin, Method::GET, "/invitations", Value::Null)
        .await;
    assert!(list.as_array().unwrap().iter().any(|i| i["id"] == id));

    let path = format!("/invitations/{id}");
    let (status, _) = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let again = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(error(again), expected(StatusCode::NOT_FOUND, "not_found"));
}

#[tokio::test]
async fn admins_create_channels_after_the_default_one() {
    let server = Server::new();
    let admin = server.member(Role::Admin, 1, "Ana").await;
    let member = server.member(Role::Member, 2, "Bia").await;
    let (_, channels) = server
        .act(&member, Method::GET, "/channels", Value::Null)
        .await;
    let names: Vec<_> = channels
        .as_array()
        .unwrap()
        .iter()
        .map(|c| &c["name"])
        .collect();
    assert_eq!(
        names,
        ["welcome", "general"],
        "a new server has two channels"
    );

    let games = json!({ "name": " games ", "kind": "text" });
    let denied = server
        .act(&member, Method::POST, "/channels", games.clone())
        .await;
    assert_eq!(error(denied), forbidden());
    let (status, channel) = server.act(&admin, Method::POST, "/channels", games).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(
        (&channel["name"], &channel["position"]),
        (&json!("games"), &json!(2))
    );
}

#[tokio::test]
async fn admins_rename_and_delete_channels() {
    let server = Server::new();
    let admin = server.member(Role::Admin, 1, "Ana").await;
    let path = "/channels/1";
    let renamed = server
        .act(&admin, Method::PATCH, path, json!({ "name": "geral" }))
        .await;
    assert_eq!(renamed.1["name"], "geral");
    let blank = server
        .act(&admin, Method::PATCH, path, json!({ "name": " " }))
        .await;
    assert_eq!(
        error(blank),
        expected(StatusCode::BAD_REQUEST, "invalid_channel_name")
    );

    let (status, _) = server.act(&admin, Method::DELETE, path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let gone = server
        .act(&admin, Method::PATCH, path, json!({ "name": "x" }))
        .await;
    assert_eq!(error(gone), expected(StatusCode::NOT_FOUND, "not_found"));
}

#[tokio::test]
async fn only_admins_rename_and_delete_channels() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let path = "/channels/1";
    for role in [Role::Moderator, Role::Member] {
        let actor = server.new_member().role(role).create().await;
        let renamed = server
            .act(&actor, Method::PATCH, path, json!({ "name": "mine" }))
            .await;
        assert_eq!(error(renamed), forbidden(), "a {role:?} renames");
        let deleted = server.act(&actor, Method::DELETE, path, Value::Null).await;
        assert_eq!(error(deleted), forbidden(), "a {role:?} deletes");
    }
    let (_, channels) = server
        .act(&admin, Method::GET, "/channels", Value::Null)
        .await;
    let kept = channels.as_array().unwrap().iter().find(|c| c["id"] == 1);
    assert_eq!(
        kept.map(|c| &c["name"]),
        Some(&json!("general")),
        "the channel is as it was"
    );
}

#[tokio::test]
async fn out_of_range_input_is_a_bad_request() {
    let server = Server::new();
    let admin = server.member(Role::Admin, 1, "Ana").await;
    let bad_request = expected(StatusCode::BAD_REQUEST, "bad_request");
    let unknown_role = json!({ "role": "streamer" });
    let response = server
        .act(&admin, Method::PATCH, "/members/1", unknown_role)
        .await;
    assert_eq!(error(response), bad_request);
    assert_eq!(
        error(invite(&server, &admin, "streamer").await),
        bad_request
    );
    let far = json!({ "position": 70_000 });
    let response = server.act(&admin, Method::PATCH, "/channels/1", far).await;
    assert_eq!(error(response), bad_request);
    let huge = "/channels/18446744073709551615";
    let response = server.act(&admin, Method::DELETE, huge, Value::Null).await;
    assert_eq!(error(response), bad_request);
}

#[tokio::test]
async fn bodies_other_than_plain_objects_are_bad_requests() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let bad_request = expected(StatusCode::BAD_REQUEST, "bad_request");
    for (method, path, body) in [
        (Method::PATCH, "/channels/1", "[null, null]"),
        (Method::POST, "/channels", r#" ["games", "text"]"#),
        (
            Method::POST,
            "/channels/1/messages",
            r#"{"content":"a","content":"b"}"#,
        ),
        (
            Method::POST,
            "/channels/1/messages",
            r#"{"content":"a"} {}"#,
        ),
    ] {
        let token = Some(admin.token.as_str());
        let response = server.call_raw(method, path, token, body.to_owned()).await;
        assert_eq!(error(response), bad_request, "{body}");
    }
    let challenge = server
        .post("/auth/challenge", json!(["A".repeat(43)]))
        .await;
    assert_eq!(error(challenge), bad_request);
}
