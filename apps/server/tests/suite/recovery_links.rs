//! Recovery links (`docs/spec/chat.md` §12, `docs/spec/joining.md` §5, ADR
//! 0034): who may make one, what redeeming it does, and its landing page.

use std::time::Duration;

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use partycast_protocol::{Role, close};
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;

use crate::common;

use common::devices::{Linked, signed_in};
use common::realtime::{close_code, connect, listen, next_event};
use common::{Client, ORIGIN, Response, Server, error, expected};

/// `admin` creates a recovery link for `member` with `body`.
async fn create(server: &Server, admin: &Client, member: u64, body: Value) -> Response {
    let path = format!("/members/{member}/recovery-links");
    server.act(admin, Method::POST, &path, body).await
}

/// The code of a recovery link `admin` creates for `member`, checking its
/// links' forms.
async fn link(server: &Server, admin: &Client, member: u64, body: Value) -> (u64, String) {
    let (status, created) = create(server, admin, member, body).await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let web = created["link"].as_str().unwrap();
    let (code, fingerprint) = web
        .strip_prefix(&format!("{ORIGIN}/r/"))
        .and_then(|rest| rest.split_once('#'))
        .unwrap();
    assert_eq!(fingerprint, server.state.fingerprint());
    let app = format!("partycast://localhost:8480/r/{code}#{fingerprint}");
    assert_eq!(created["appLink"], app.as_str());
    (created["id"].as_u64().unwrap(), code.to_owned())
}

/// A member with two devices, and a recovery link an admin made for them.
struct Lost {
    admin: Client,
    ana: Linked,
    phone: Linked,
    link_id: u64,
    code: String,
}

async fn lost(server: &Server) -> Lost {
    let admin = server.new_member().role(Role::Admin).create().await;
    let ana = server.new_member_with_device(Role::Moderator).await;
    let phone = server.link_device(&ana).await;
    let (link_id, code) = link(server, &admin, ana.client.id, json!({})).await;
    Lost {
        admin,
        ana,
        phone,
        link_id,
        code,
    }
}

#[tokio::test]
async fn a_recovery_link_restores_the_member_and_signs_out_their_devices() {
    let server = Server::new();
    let address = listen(&server).await;
    let Lost {
        ana, phone, code, ..
    } = lost(&server).await;
    let (mut on_phone, _) = connect(address, &phone.client, Value::Null).await;
    let back = signed_in(server.enroll(&server.new_device(), &code).await, "Ana");
    assert_eq!(back.id, ana.client.id);
    let event = next_event(&mut on_phone).await;
    assert_eq!(event["devices"].as_array().unwrap().len(), 1, "{event}");
    let closed = tokio::time::timeout(Duration::from_secs(2), close_code(&mut on_phone)).await;
    assert_eq!(
        closed.unwrap(),
        Some(CloseCode::from(close::DEVICE_REVOKED))
    );
    for old in [&ana, &phone] {
        let refused = old.device.sign_in(&server, Value::Null).await;
        assert_eq!(
            error(refused),
            expected(StatusCode::FORBIDDEN, "device_revoked")
        );
    }
    let devices = server.devices(&back).await;
    assert_eq!(devices.len(), 1);
    assert_eq!(
        devices[0].enrolled_via,
        partycast_protocol::EnrolledVia::RecoveryLink
    );
    assert_eq!(devices[0].added_by, None);
}

#[tokio::test]
async fn a_recovery_is_in_the_audit_log_without_its_code() {
    let server = Server::new();
    let lost = lost(&server).await;
    signed_in(server.enroll(&server.new_device(), &lost.code).await, "Ana");
    let log = server.audit_log(&lost.admin).await;
    let actions: Vec<_> = log
        .iter()
        .take(5)
        .map(|entry| entry["action"].clone())
        .collect();
    let expected_actions = json!([
        "deviceRevoked",
        "deviceRevoked",
        "memberRecovered",
        "deviceAdded",
        "recoveryLinkCreated"
    ]);
    assert_eq!(Value::from(actions), expected_actions);
    assert_eq!(
        (&log[2]["detail"], &log[3]["detail"]),
        (&json!("link"), &json!("recoveryLink"))
    );
    assert_eq!(log[0]["actorId"], lost.ana.client.id);
    assert_eq!(log[4]["actorId"], lost.admin.id);
    assert_eq!(log[4]["detail"], lost.link_id.to_string());
    assert!(
        !log.iter()
            .any(|entry| entry.to_string().contains(&lost.code))
    );
}

#[tokio::test]
async fn a_link_that_keeps_devices_leaves_them_signed_in() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let ana = server.new_member_with_device(Role::Member).await;
    let body = json!({ "signOutDevices": false, "expiresIn": 3600 });
    let (_, code) = link(&server, &admin, ana.client.id, body).await;
    signed_in(server.enroll(&server.new_device(), &code).await, "Ana");
    assert_eq!(server.devices(&ana.client).await.len(), 2);
    let (status, _) = ana.device.sign_in(&server, Value::Null).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn a_new_link_revokes_the_members_earlier_one() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let ana = server.new_member().create().await;
    let (first_id, first) = link(&server, &admin, ana.id, json!({})).await;
    let (second_id, second) = link(&server, &admin, ana.id, json!({})).await;
    let (status, listed) = server
        .act(&admin, Method::GET, "/recovery-links", Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed.as_array().unwrap().len(), 1, "{listed}");
    assert_eq!(listed[0]["id"], second_id);
    assert_eq!(listed[0]["memberId"], ana.id);
    assert_eq!(listed[0]["createdBy"], admin.id);
    assert_eq!(listed[0]["signOutDevices"], true);
    let refused = server.enroll(&server.new_device(), &first).await;
    assert_eq!(
        error(refused),
        expected(StatusCode::FORBIDDEN, "invitation_invalid")
    );
    let log = server.audit_log(&admin).await;
    assert_eq!(log[1]["action"], "recoveryLinkRevoked");
    assert_eq!(
        (&log[1]["targetId"], &log[1]["detail"]),
        (&json!(ana.id), &json!(first_id.to_string()))
    );
    signed_in(
        server.enroll(&server.new_device(), &second).await,
        &ana.nickname,
    );
}

/// One member of each role, two owners and two admins.
struct Roster {
    owner: Client,
    other_owner: Client,
    admin: Client,
    other_admin: Client,
    moderator: Client,
    member: Client,
}

async fn roster(server: &Server) -> Roster {
    let with = |role| server.new_member().role(role).create();
    Roster {
        owner: with(Role::Owner).await,
        other_owner: with(Role::Owner).await,
        admin: with(Role::Admin).await,
        other_admin: with(Role::Admin).await,
        moderator: with(Role::Moderator).await,
        member: with(Role::Member).await,
    }
}

#[tokio::test]
async fn admins_recover_members_below_them_and_owners_anyone_else() {
    let server = Server::new();
    let Roster {
        owner,
        other_owner,
        admin,
        moderator,
        ..
    } = roster(&server).await;
    for (actor, target) in [
        (&admin, &moderator),
        (&owner, &other_owner),
        (&owner, &admin),
    ] {
        let (status, body) = create(&server, actor, target.id, json!({})).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let missing = create(&server, &owner, 999, json!({})).await;
    assert_eq!(error(missing), expected(StatusCode::NOT_FOUND, "not_found"));
}

#[tokio::test]
async fn nobody_else_recovers_anyone() {
    let server = Server::new();
    let roster = roster(&server).await;
    let forbidden = expected(StatusCode::FORBIDDEN, "forbidden");
    for (actor, target) in [
        (&roster.moderator, &roster.member),
        (&roster.admin, &roster.other_admin),
        (&roster.admin, &roster.owner),
        (&roster.owner, &roster.owner),
        (&roster.member, &roster.moderator),
    ] {
        let refused = create(&server, actor, target.id, json!({})).await;
        assert_eq!(
            error(refused),
            forbidden,
            "{} for {}",
            actor.nickname,
            target.nickname
        );
    }
    let listing = (server.act(
        &roster.moderator,
        Method::GET,
        "/recovery-links",
        Value::Null,
    ))
    .await;
    assert_eq!(error(listing), forbidden);
}

#[tokio::test]
async fn revoking_a_link_follows_the_same_rules() {
    let server = Server::new();
    let owner = server.new_member().role(Role::Owner).create().await;
    let other_owner = server.new_member().role(Role::Owner).create().await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let (owners_link, _) = link(&server, &owner, other_owner.id, json!({})).await;
    let path = format!("/recovery-links/{owners_link}");
    let refused = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(error(refused), expected(StatusCode::FORBIDDEN, "forbidden"));
    let member = server.new_member().create().await;
    let (id, code) = link(&server, &admin, member.id, json!({})).await;
    let path = format!("/recovery-links/{id}");
    let (status, _) = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let again = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(error(again), expected(StatusCode::NOT_FOUND, "not_found"));
    let refused = server.enroll(&server.new_device(), &code).await;
    assert_eq!(
        error(refused),
        expected(StatusCode::FORBIDDEN, "invitation_invalid")
    );
    assert_eq!(
        server.audit_log(&admin).await[0]["action"],
        "recoveryLinkRevoked"
    );
}

#[tokio::test]
async fn a_link_lasts_a_minute_to_a_week() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let member = server.new_member().create().await;
    for seconds in [59, 7 * 24 * 60 * 60 + 1] {
        let refused = create(&server, &admin, member.id, json!({ "expiresIn": seconds })).await;
        assert_eq!(
            error(refused),
            expected(StatusCode::BAD_REQUEST, "bad_request")
        );
    }
    let (status, created) = create(&server, &admin, member.id, json!({})).await;
    assert_eq!(status, StatusCode::CREATED);
    let lifetime = created["expiresAt"].as_i64().unwrap() - partycast_server::db::unix_time();
    assert!(
        (24 * 3600 - 1..=24 * 3600).contains(&lifetime),
        "{lifetime}"
    );
}

/// The host's command line recovers a lone owner, with no admin to ask.
#[tokio::test]
async fn the_host_creates_a_link_for_a_lone_owner() {
    let server = Server::new();
    let owner: Linked = server.new_member_with_device(Role::Owner).await;
    let config = common::config(server.dir.path());
    let host = partycast_server::HostRecoveryLink {
        member_id: owner.client.id,
        lifetime: 3600,
        sign_out_devices: true,
    };
    let web = partycast_server::recovery_link(&config, host)
        .await
        .unwrap();
    let code = web.split_once("/r/").unwrap().1.split_once('#').unwrap().0;
    let back = signed_in(server.enroll(&server.new_device(), code).await, "owner");
    assert_eq!(back.id, owner.client.id);
    let log = server.audit_log(&back).await;
    let created = log
        .iter()
        .find(|entry| entry["action"] == "recoveryLinkCreated")
        .unwrap();
    assert!(
        created.get("actorId").is_none(),
        "the host acted: {created}"
    );
}

#[tokio::test]
async fn the_host_cannot_recover_a_member_who_does_not_exist() {
    let server = Server::new();
    let config = common::config(server.dir.path());
    let host = partycast_server::HostRecoveryLink {
        member_id: 999,
        lifetime: 3600,
        sign_out_devices: true,
    };
    assert!(
        partycast_server::recovery_link(&config, host)
            .await
            .is_err()
    );
}

async fn page(server: &Server, path: &str) -> (StatusCode, Vec<u8>) {
    let request = Request::get(path).body(Body::empty()).unwrap();
    let (status, _, body) = server.call_bytes(request).await;
    (status, body)
}

#[tokio::test]
async fn every_well_formed_code_gets_the_same_landing_page() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let member = server.new_member().create().await;
    let (_, code) = link(&server, &admin, member.id, json!({})).await;
    let (status, valid) = page(&server, &format!("/r/{code}")).await;
    assert_eq!(status, StatusCode::OK);
    let text = String::from_utf8(valid.clone()).unwrap();
    assert!(text.contains("Recover your membership of"), "{text:.200}");
    signed_in(
        server.enroll(&server.new_device(), &code).await,
        &member.nickname,
    );
    for other in [code.as_str(), &code.to_ascii_uppercase(), &"a".repeat(26)] {
        assert_eq!(
            page(&server, &format!("/r/{other}")).await,
            (StatusCode::OK, valid.clone())
        );
    }
    for malformed in [
        "/r/",
        "/r/abc",
        "/r/a1aaaaaaaaaaaaaaaaaaaaaaaa",
        &format!("/r/{code}/x"),
    ] {
        assert_eq!(
            page(&server, malformed).await.0,
            StatusCode::NOT_FOUND,
            "{malformed}"
        );
    }
}
