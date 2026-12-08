//! Approving new members (ADR 0024): invitations that need approval, the
//! moderators who approve, and the realtime stream a new member gets, which
//! starts over when what they may see changes.

use std::net::SocketAddr;

use axum::http::{Method, StatusCode};
use partycast_protocol::{Role, close};
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;

use crate::common;

use common::realtime::{close_code, connect, listen, next, next_event};
use common::{Client, Server, error, expected};

const WELCOME: u64 = 2;
const GENERAL: u64 = 1;

async fn invite(server: &Server, client: &Client, role: &str) -> (StatusCode, Value) {
    let body = json!({ "role": role });
    server.act(client, Method::POST, "/invitations", body).await
}

async fn approve(server: &Server, client: &Client, member: &Client) -> (StatusCode, Value) {
    let path = format!("/members/{}", member.id);
    server
        .act(client, Method::PATCH, &path, json!({ "role": "member" }))
        .await
}

#[tokio::test]
async fn members_invite_only_with_approval_and_moderators_choose() {
    let server = Server::new();
    let member = server.new_member().create().await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let (status, created) = invite(&server, &member, "newMember").await;
    assert_eq!(
        (status, &created["invitation"]["role"]),
        (StatusCode::CREATED, &json!("newMember"))
    );
    // A client that predates approval asks for `member`: a member gets approval anyway.
    let (_, created) = invite(&server, &member, "member").await;
    assert_eq!(created["invitation"]["role"], "newMember");
    let (_, created) = invite(&server, &moderator, "member").await;
    assert_eq!(created["invitation"]["role"], "member");
    let (_, created) = invite(&server, &moderator, "newMember").await;
    assert_eq!(created["invitation"]["role"], "newMember");
}

#[tokio::test]
async fn moderators_approve_new_members_but_members_cannot() {
    let server = Server::new();
    let member = server.new_member().create().await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let newcomer = server.new_member().role(Role::NewMember).create().await;
    let refused = approve(&server, &member, &newcomer).await;
    assert_eq!(error(refused), expected(StatusCode::FORBIDDEN, "forbidden"));
    let promote = json!({ "role": "moderator" });
    let path = format!("/members/{}", newcomer.id);
    let refused = server.act(&moderator, Method::PATCH, &path, promote).await;
    assert_eq!(error(refused), expected(StatusCode::FORBIDDEN, "forbidden"));
    let (status, approved) = approve(&server, &moderator, &newcomer).await;
    assert_eq!(
        (status, &approved["role"]),
        (StatusCode::OK, &json!("member"))
    );
    // A second moderator approving at the same time succeeds and changes nothing.
    let (status, again) = approve(&server, &moderator, &newcomer).await;
    assert_eq!((status, again), (StatusCode::OK, approved));
    let (_, channels) = server
        .act(&newcomer, Method::GET, "/channels", Value::Null)
        .await;
    assert_eq!(channels.as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn a_new_members_stream_carries_only_the_welcome_channel_and_no_voice() {
    let server = Server::new();
    let address = listen(&server).await;
    let member = server.new_member().create().await;
    let newcomer = server.new_member().role(Role::NewMember).create().await;
    let (mut socket, ready) = connect(address, &newcomer, Value::Null).await;
    assert!(ready.get("voice").is_none(), "{ready}");
    server.new_message(&member).channel(GENERAL).create().await;
    let welcome = server.new_message(&member).channel(WELCOME).create().await;
    let frame = next_event(&mut socket).await;
    assert_eq!(
        (&frame["type"], &frame["message"]["id"]),
        (&json!("messageCreated"), &json!(welcome.id))
    );
}

#[tokio::test]
async fn approval_closes_the_stream_and_it_does_not_resume() {
    let server = Server::new();
    let address = listen(&server).await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let newcomer = server.new_member().role(Role::NewMember).create().await;
    let (mut socket, ready) = connect(address, &newcomer, Value::Null).await;
    approve(&server, &moderator, &newcomer).await;
    let updated = next_event(&mut socket).await;
    assert_eq!(
        (&updated["type"], &updated["member"]["role"]),
        (&json!("memberUpdated"), &json!("member"))
    );
    let code = Some(CloseCode::from(close::ACCESS_CHANGED));
    assert_eq!(close_code(&mut socket).await, code);
    // Not even from the approval itself, the newest event the client processed.
    let seen = json!({ "epoch": ready["cursor"]["epoch"], "seq": updated["seq"] });
    let (_, again) = connect(address, &newcomer, seen).await;
    assert_eq!(
        again["resumed"], false,
        "the member refetches what they now see"
    );
}

#[tokio::test]
async fn a_new_welcome_channel_restarts_new_members_streams_only() {
    let server = Server::new();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let newcomer = server.new_member().role(Role::NewMember).create().await;
    let (mut newcomer_socket, _) = connect(address, &newcomer, Value::Null).await;
    let (mut admin_socket, _) = connect(address, &admin, Value::Null).await;
    let change = json!({ "welcomeChannelId": GENERAL });
    server.act(&admin, Method::PATCH, "/server", change).await;
    assert_eq!(
        next_event(&mut newcomer_socket).await["type"],
        "serverUpdated"
    );
    let code = Some(CloseCode::from(close::ACCESS_CHANGED));
    assert_eq!(close_code(&mut newcomer_socket).await, code);
    assert_eq!(next_event(&mut admin_socket).await["type"], "serverUpdated");
    // The admin's stream goes on: the newcomer going offline is its next frame.
    assert_eq!(next(&mut admin_socket).await["type"], "presence");
}

/// A connection opened while its member is approved either starts as a
/// member or is closed by the approval; it never stays a new member's stream
/// for a member.
#[tokio::test]
async fn a_connection_opening_during_approval_never_keeps_the_old_access() {
    for _ in 0..10 {
        let server = Server::new();
        let address = listen(&server).await;
        let moderator = server.new_member().role(Role::Moderator).create().await;
        let newcomer = server.new_member().role(Role::NewMember).create().await;
        let opening = tokio::spawn(open_as(address, newcomer.token.clone()));
        let (status, _) = approve(&server, &moderator, &newcomer).await;
        assert_eq!(status, StatusCode::OK);
        let (role, code) = opening.await.unwrap();
        let closed = code == Some(CloseCode::from(close::ACCESS_CHANGED));
        assert!(role == "member" || closed, "{role} stayed open: {code:?}");
    }
}

/// Connects with `token`, and returns the role `ready` gives and, for a new
/// member, the close code their stream then ends with.
async fn open_as(address: SocketAddr, token: String) -> (Value, Option<CloseCode>) {
    let client = Client {
        id: 0,
        token,
        nickname: String::new(),
    };
    let (mut socket, ready) = connect(address, &client, Value::Null).await;
    let role = ready["member"]["role"].clone();
    if role != "newMember" {
        return (role, None);
    }
    while next_event(&mut socket).await["type"] != "memberUpdated" {}
    (role, close_code(&mut socket).await)
}

/// A member made a new member no longer vouches for anyone: the invitations
/// they made are revoked, each recorded as the admin's.
#[tokio::test]
async fn making_someone_a_new_member_revokes_their_invitations() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let (_, made) = invite(&server, &moderator, "member").await;
    let path = format!("/members/{}", moderator.id);
    let demote = json!({ "role": "newMember" });
    let (status, _) = server.act(&admin, Method::PATCH, &path, demote).await;
    assert_eq!(status, StatusCode::OK);
    let (_, usable) = server
        .act(&admin, Method::GET, "/invitations", Value::Null)
        .await;
    assert_eq!(usable, json!([]));
    let (_, log) = server
        .act(&admin, Method::GET, "/audit-log", Value::Null)
        .await;
    let revoked = &log[0];
    assert_eq!(
        (
            &revoked["action"],
            &revoked["actorId"],
            &revoked["targetId"]
        ),
        (
            &json!("invitationRevoked"),
            &json!(admin.id),
            &made["invitation"]["id"]
        )
    );
}
