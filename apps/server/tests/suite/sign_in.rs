//! Joining and signing in over HTTP, driven the way a client would.

use axum::http::{Method, StatusCode};
use partycast_protocol::Role;
use partycast_server::invitations::NewInvitation;
use partycast_server::keys;
use serde_json::{Value, json};

use crate::common;

use common::{Device, Server, error, expected, join};

#[tokio::test]
async fn an_owner_invitation_admits_exactly_one_member() {
    let server = Server::new();
    let code = server.invite(Role::Owner, Some(1), None).await;
    let owner = Device::new(&server, 1);

    let (status, session) = owner
        .sign_in(&server, join(&code.to_uppercase(), " Ana "))
        .await;
    assert_eq!(status, StatusCode::OK, "{session}");
    assert_eq!(session["member"]["nickname"], "Ana");
    assert_eq!(session["member"]["role"], "owner");
    let token = session["token"].as_str();
    let me = server.call(Method::GET, "/me", token, Value::Null).await;
    assert_eq!(me, (StatusCode::OK, session["member"].clone()));

    let second = Device::new(&server, 2)
        .sign_in(&server, join(&code, "Bia"))
        .await;
    assert_eq!(
        error(second),
        expected(StatusCode::FORBIDDEN, "invitation_invalid")
    );

    let (status, again) = owner.sign_in(&server, Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        again["member"], session["member"],
        "members need no invitation"
    );
}

#[tokio::test]
async fn a_members_join_is_ignored_even_if_invalid() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, None).await;
    let device = Device::new(&server, 1);
    let (status, _) = device.sign_in(&server, join(&code, "Ana")).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = device.sign_in(&server, join("unused", "")).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn a_key_that_is_not_a_member_must_join() {
    let server = Server::new();
    let response = Device::new(&server, 1).sign_in(&server, Value::Null).await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "not_a_member")
    );
}

#[tokio::test]
async fn expired_invitations_are_refused() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, Some(1)).await;
    let response = Device::new(&server, 1)
        .sign_in(&server, join(&code, "Ana"))
        .await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "invitation_invalid")
    );
}

#[tokio::test]
async fn a_failed_join_does_not_spend_the_invitation() {
    let server = Server::new();
    let code = server.invite(Role::Member, Some(1), None).await;
    let device = Device::new(&server, 1);
    let response = device.sign_in(&server, join(&code, "\u{202E}")).await;
    assert_eq!(
        error(response),
        expected(StatusCode::BAD_REQUEST, "invalid_nickname")
    );
    let (status, _) = device.sign_in(&server, join(&code, "Ana")).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn a_signature_for_another_origin_is_rejected() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, None).await;
    let device = Device::new(&server, 1);
    let request = device
        .session_request(&server, "https://relay.example", join(&code, "Ana"))
        .await;
    let response = server.post("/auth/session", request).await;
    assert_eq!(
        error(response),
        expected(StatusCode::UNAUTHORIZED, "authentication_failed")
    );
}

#[tokio::test]
async fn a_challenge_is_answered_only_once() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, None).await;
    let device = Device::new(&server, 1);
    let request = device
        .session_request(&server, common::ORIGIN, join(&code, "Ana"))
        .await;
    let (status, _) = server.post("/auth/session", request.clone()).await;
    assert_eq!(status, StatusCode::OK);
    let replay = server.post("/auth/session", request).await;
    assert_eq!(
        error(replay),
        expected(StatusCode::UNAUTHORIZED, "authentication_failed")
    );
}

#[tokio::test]
async fn signing_out_ends_the_session() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, None).await;
    let (_, session) = Device::new(&server, 1)
        .sign_in(&server, join(&code, "Ana"))
        .await;
    let token = session["token"].as_str();
    let (status, _) = server
        .call(Method::DELETE, "/auth/session", token, Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let me = server.call(Method::GET, "/me", token, Value::Null).await;
    assert_eq!(
        error(me),
        expected(StatusCode::UNAUTHORIZED, "unauthorized")
    );
}

#[tokio::test]
async fn malformed_requests_get_typed_errors() {
    let server = Server::new();
    let bad_request = expected(StatusCode::BAD_REQUEST, "bad_request");
    let short_nonce = server
        .post("/auth/challenge", json!({ "clientNonce": "short" }))
        .await;
    assert_eq!(error(short_nonce), bad_request);
    assert_eq!(
        error(server.post("/auth/challenge", json!({})).await),
        bad_request
    );
    let no_token = server.call(Method::GET, "/me", None, Value::Null).await;
    assert_eq!(
        error(no_token),
        expected(StatusCode::UNAUTHORIZED, "unauthorized")
    );
    let unknown = server
        .call(Method::GET, "/nowhere", None, Value::Null)
        .await;
    assert_eq!(error(unknown), expected(StatusCode::NOT_FOUND, "not_found"));
    let wrong_method = server
        .call(Method::GET, "/auth/session", None, Value::Null)
        .await;
    assert_eq!(
        error(wrong_method),
        expected(StatusCode::METHOD_NOT_ALLOWED, "bad_request")
    );
}

#[tokio::test]
async fn invite_create_never_invents_a_server() {
    let dir = tempfile::tempdir().unwrap();
    let invitation = NewInvitation {
        role: Role::Owner,
        max_uses: Some(1),
        expires_at: None,
    };
    let result = partycast_server::invite(&common::config(dir.path()), invitation).await;
    assert!(result.is_err());
    assert!(!keys::key_path(dir.path()).exists());
    assert!(!dir.path().join("partycast.db").exists());
}
