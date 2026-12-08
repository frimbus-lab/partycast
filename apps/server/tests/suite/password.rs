//! The server password and `request` (ADR 0035, joining §4): joining with
//! either, the order of the checks, the per-address limits, and setting and
//! removing the password from Server settings and the host's command line.

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use partycast_protocol::{AccessMode, Role, arbitrary};
use partycast_server::password::{Password, host};
use serde_json::{Value, json};

use crate::common;

use common::{Client, Device, Server, error, expected, join, password_join};

const PASSWORD: &str = "correct horse battery";

/// The access modes discovery lists.
async fn announced(server: &Server) -> Vec<String> {
    let request = Request::get("/.well-known/partycast")
        .body(Body::empty())
        .unwrap();
    let (status, _, body) = server.call_bytes(request).await;
    assert_eq!(status, StatusCode::OK);
    let discovery: Value = serde_json::from_slice(&body).unwrap();
    serde_json::from_value(discovery["access"].clone()).unwrap()
}

async fn set_password(server: &Server, admin: &Client, body: Value) -> StatusCode {
    let response = server
        .act(admin, Method::PUT, "/server/password", body)
        .await;
    response.0
}

/// A new device joining with `join`, under a generated nickname unless
/// `join` names one.
async fn join_with(server: &Server, mut join: Value) -> common::Response {
    if join.get("nickname").is_none() {
        join["nickname"] = server.generate(arbitrary::nickname()).into();
    }
    let device = Device::from_seed(
        server,
        server.generate(proptest::prelude::any::<[u8; 32]>()),
    );
    device.sign_in(server, join).await
}

async fn audit_log(server: &Server, admin: &Client) -> Vec<Value> {
    let (_, log) = server
        .act(admin, Method::GET, "/audit-log", Value::Null)
        .await;
    log.as_array().unwrap().clone()
}

#[tokio::test]
async fn the_password_lets_people_join_as_new_members_and_is_announced() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    assert_eq!(announced(&server).await, ["invite"]);
    let body = json!({ "password": PASSWORD });
    assert_eq!(
        set_password(&server, &admin, body).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(announced(&server).await, ["invite", "password"]);

    let (status, session) = join_with(&server, password_join(PASSWORD, "Ana")).await;
    assert_eq!(status, StatusCode::OK, "{session}");
    assert_eq!(session["member"]["role"], "newMember");

    let log = audit_log(&server, &admin).await;
    let set = log.iter().find(|e| e["action"] == "passwordSet").unwrap();
    assert_eq!(set["actorId"], admin.id);
    assert_eq!(set["detail"], "newMember");
    assert!(!Value::Array(log).to_string().contains("horse"));
}

#[tokio::test]
async fn a_wrong_password_is_refused_before_the_nickname_is_checked() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    set_password(&server, &admin, json!({ "password": PASSWORD })).await;
    let taken = password_join("correct horse battery staple", &admin.nickname);
    let refused = expected(StatusCode::FORBIDDEN, "password_incorrect");
    assert_eq!(error(join_with(&server, taken).await), refused);
    let short = password_join("short", "Bia");
    assert_eq!(error(join_with(&server, short).await), refused);
    // Only with the password does the nickname count.
    let taken = password_join(PASSWORD, &admin.nickname);
    let conflict = expected(StatusCode::CONFLICT, "nickname_taken");
    assert_eq!(error(join_with(&server, taken).await), conflict);
    let invalid = password_join(PASSWORD, "\u{200b}");
    let rules = expected(StatusCode::BAD_REQUEST, "invalid_nickname");
    assert_eq!(error(join_with(&server, invalid).await), rules);
}

#[tokio::test]
async fn a_banned_key_is_refused_before_the_password_is_checked() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let device = Device::new(&server, 42);
    let member = server
        .new_member()
        .device(Device::new(&server, 42))
        .create()
        .await;
    let ban = json!({ "memberId": member.id });
    let (status, _) = server.act(&admin, Method::POST, "/bans", ban).await;
    assert_eq!(status, StatusCode::CREATED);
    set_password(&server, &admin, json!({ "password": PASSWORD })).await;
    let response = device
        .sign_in(&server, password_join("wrong password", "Ana"))
        .await;
    assert_eq!(error(response), expected(StatusCode::FORBIDDEN, "banned"));
}

#[tokio::test]
async fn admins_choose_the_role_and_see_whether_a_password_is_set() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let (_, access) = server
        .act(&admin, Method::GET, "/server/access", Value::Null)
        .await;
    assert_eq!(
        access,
        json!({ "password": { "set": false, "role": "newMember" } })
    );
    let body = json!({ "password": PASSWORD, "role": "member" });
    assert_eq!(
        set_password(&server, &admin, body).await,
        StatusCode::NO_CONTENT
    );
    let (_, access) = server
        .act(&admin, Method::GET, "/server/access", Value::Null)
        .await;
    assert_eq!(access["password"]["set"], true);
    assert_eq!(access["password"]["role"], "member");
    assert!(access["password"]["changedAt"].as_u64().is_some());
    let (_, session) = join_with(&server, password_join(PASSWORD, "Ana")).await;
    assert_eq!(session["member"]["role"], "member");
    // Changing the password keeps the role unless it is given.
    let body = json!({ "password": "another long password" });
    set_password(&server, &admin, body).await;
    let (_, session) = join_with(&server, password_join("another long password", "Bia")).await;
    assert_eq!(session["member"]["role"], "member");
}

#[tokio::test]
async fn only_admins_manage_the_password_and_only_with_valid_values() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let forbidden = expected(StatusCode::FORBIDDEN, "forbidden");
    let body = json!({ "password": PASSWORD });
    for (method, path, body) in [
        (Method::GET, "/server/access", Value::Null),
        (Method::PUT, "/server/password", body),
        (Method::DELETE, "/server/password", Value::Null),
    ] {
        let response = server.act(&moderator, method, path, body).await;
        assert_eq!(error(response), forbidden, "{path}");
    }
    let bad = expected(StatusCode::BAD_REQUEST, "bad_request");
    for body in [
        json!({ "password": "seven c" }),
        json!({ "password": "x".repeat(129) }),
        json!({ "password": PASSWORD, "role": "admin" }),
    ] {
        let response = server
            .act(&admin, Method::PUT, "/server/password", body.clone())
            .await;
        assert_eq!(error(response), bad, "{body}");
    }
    // 128 characters after NFC, though longer before it.
    let long = "e\u{301}".repeat(128);
    let body = json!({ "password": long });
    assert_eq!(
        set_password(&server, &admin, body).await,
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn an_invitation_never_needs_the_password() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    set_password(&server, &admin, json!({ "password": PASSWORD })).await;
    let code = server.invite(Role::Member, None, None).await;
    let mut with_wrong_password = join(&code, "Ana");
    with_wrong_password["password"] = "not the password".into();
    let (status, session) = join_with(&server, with_wrong_password).await;
    assert_eq!(status, StatusCode::OK, "{session}");
    assert_eq!(session["member"]["role"], "member");
}

#[tokio::test]
async fn without_an_invitation_password_or_request_a_join_is_refused() {
    let server = Server::new();
    let invalid = expected(StatusCode::FORBIDDEN, "invitation_invalid");
    let alone = json!({ "nickname": "Ana" });
    assert_eq!(error(join_with(&server, alone.clone()).await), invalid);
    // No password is set, so one given cannot be right.
    let guess = password_join(PASSWORD, "Ana");
    assert_eq!(error(join_with(&server, guess).await), invalid);
    let admin = server.new_member().role(Role::Admin).create().await;
    set_password(&server, &admin, json!({ "password": PASSWORD })).await;
    assert_eq!(error(join_with(&server, alone).await), invalid);
}

#[tokio::test]
async fn a_members_join_with_a_wrong_password_is_ignored() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    set_password(&server, &admin, json!({ "password": PASSWORD })).await;
    let device = Device::new(&server, 7);
    let member = server
        .new_member()
        .device(Device::new(&server, 7))
        .create()
        .await;
    let (status, session) = device
        .sign_in(&server, password_join("wrong one!", "X"))
        .await;
    assert_eq!(status, StatusCode::OK, "{session}");
    assert_eq!(session["member"]["id"], member.id);
}

#[tokio::test]
async fn removing_the_password_affects_nobody_who_joined() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    set_password(&server, &admin, json!({ "password": PASSWORD })).await;
    let device = Device::new(&server, 3);
    let (status, _) = device
        .sign_in(&server, password_join(PASSWORD, "Ana"))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = server
        .act(&admin, Method::DELETE, "/server/password", Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(announced(&server).await, ["invite"]);
    let (status, _) = device.sign_in(&server, Value::Null).await;
    assert_eq!(status, StatusCode::OK, "Ana is still a member");
    let refused = join_with(&server, password_join(PASSWORD, "Bia")).await;
    assert_eq!(
        error(refused),
        expected(StatusCode::FORBIDDEN, "invitation_invalid")
    );
    let log = audit_log(&server, &admin).await;
    assert_eq!(log[0]["action"], "passwordRemoved");
    assert_eq!(log[0]["actorId"], admin.id);
}

/// Posts a sign-in with `join` and returns the status, error code and
/// `Retry-After`.
async fn sign_in_with_headers(server: &Server, join: Value) -> (StatusCode, String, Option<u64>) {
    let device = Device::from_seed(
        server,
        server.generate(proptest::prelude::any::<[u8; 32]>()),
    );
    let body = device.session_request(server, common::ORIGIN, join).await;
    let request = Request::post("/api/v1/auth/session")
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let (status, headers, bytes) = server.call_bytes(request).await;
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let retry = headers
        .get("retry-after")
        .map(|v| v.to_str().unwrap().parse().unwrap());
    (
        status,
        body["error"].as_str().unwrap_or_default().to_owned(),
        retry,
    )
}

#[tokio::test]
async fn five_wrong_passwords_make_the_address_wait_even_with_the_right_one() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    set_password(&server, &admin, json!({ "password": PASSWORD })).await;
    for _ in 0..5 {
        let (status, code, _) =
            sign_in_with_headers(&server, password_join("guess-guess", "Ana")).await;
        assert_eq!(
            (status, code.as_str()),
            (StatusCode::FORBIDDEN, "password_incorrect")
        );
    }
    let (status, code, retry) = sign_in_with_headers(&server, password_join(PASSWORD, "Ana")).await;
    assert_eq!(
        (status, code.as_str()),
        (StatusCode::TOO_MANY_REQUESTS, "rate_limited")
    );
    // The first wrong password leaves the window 15 minutes after it.
    let retry = retry.expect("Retry-After");
    assert!((14 * 60..=15 * 60).contains(&retry), "Retry-After: {retry}");
    // Invitations are not limited by wrong passwords.
    let code = server.invite(Role::Member, None, None).await;
    let (status, _, _) = sign_in_with_headers(&server, join(&code, "Bia")).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn request_lets_people_join_as_new_members_under_the_same_limits() {
    let server = Server::with_access(&[AccessMode::Invite, AccessMode::Request]);
    assert_eq!(announced(&server).await, ["invite", "request"]);
    // Distinct nicknames: every attempt counts, so a generated one that
    // collided could not be tried again.
    for nickname in ["Ana", "Bia", "Caio", "Davi", "Edu"] {
        let (status, session) = join_with(&server, json!({ "nickname": nickname })).await;
        assert_eq!(status, StatusCode::OK, "{session}");
        assert_eq!(session["member"]["role"], "newMember");
    }
    let nickname = server.generate(arbitrary::nickname());
    let (status, code, retry) =
        sign_in_with_headers(&server, json!({ "nickname": nickname })).await;
    assert_eq!(
        (status, code.as_str()),
        (StatusCode::TOO_MANY_REQUESTS, "rate_limited")
    );
    assert!(retry.is_some());
}

#[tokio::test]
async fn a_password_listed_in_the_configuration_is_announced_only_once_set() {
    let server = Server::with_access(&[AccessMode::Password]);
    assert_eq!(announced(&server).await, Vec::<String>::new());
    let password = Password::new(PASSWORD).unwrap();
    let role = host::set(server.dir.path(), password, Some(Role::Member)).await;
    assert_eq!(role.unwrap(), Role::Member);
    assert_eq!(announced(&server).await, ["password"]);
    let (_, session) = join_with(&server, password_join(PASSWORD, "Ana")).await;
    assert_eq!(session["member"]["role"], "member");
    assert!(host::remove(server.dir.path()).await.unwrap());
    assert!(
        !host::remove(server.dir.path()).await.unwrap(),
        "nothing left to remove"
    );
    assert_eq!(announced(&server).await, Vec::<String>::new());
}

#[tokio::test]
async fn the_host_sets_the_password_from_the_command_line() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let password = Password::new(PASSWORD).unwrap();
    assert_eq!(
        host::set(server.dir.path(), password, None).await.unwrap(),
        Role::NewMember
    );
    let log = audit_log(&server, &admin).await;
    assert_eq!(log[0]["action"], "passwordSet");
    assert!(log[0].get("actorId").is_none(), "the host acted");
    let missing = tempfile::tempdir().unwrap();
    let password = Password::new(PASSWORD).unwrap();
    assert!(host::set(missing.path(), password, None).await.is_err());
}

#[tokio::test]
async fn an_archive_carries_the_password() {
    let server = Server::new();
    let password = Password::new(PASSWORD).unwrap();
    host::set(server.dir.path(), password, None).await.unwrap();
    let work = tempfile::tempdir().unwrap();
    let file = work.path().join("server.tar.zst.age");
    let passphrase = common::archive::passphrase();
    partycast_server::archive::export(server.dir.path(), &file, &passphrase).unwrap();
    let imported = work.path().join("imported");
    partycast_server::archive::import(&imported, &file, &passphrase, false).unwrap();
    let server = server.moved_to(&imported);
    assert_eq!(announced(&server).await, ["invite", "password"]);
    let (status, _) = join_with(&server, password_join(PASSWORD, "Ana")).await;
    assert_eq!(status, StatusCode::OK);
}
