//! Device invitations and enrolling with them (`docs/spec/joining.md` §5,
//! `docs/spec/chat.md` §11, ADR 0029): one code, one key, the same member.

use axum::http::{Method, StatusCode};
use partycast_identity::StepUp;
use partycast_protocol::{EnrolledVia, Role};
use serde_json::{Value, json};

use crate::common;

use common::devices::signed_in;
use common::realtime::{connect, listen, next_event};
use common::{Client, Server, error, expected, join};

fn invalid() -> (StatusCode, String) {
    expected(StatusCode::FORBIDDEN, "invitation_invalid")
}

fn key_in_use() -> (StatusCode, String) {
    expected(StatusCode::CONFLICT, "key_in_use")
}

#[tokio::test]
async fn a_device_invitation_enrolls_another_key_as_the_same_member() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member_with_device(Role::Admin).await;
    let (mut laptop, _) = connect(address, &ana.client, Value::Null).await;
    let code = server.device_invitation(&ana).await;
    assert_eq!(code.len(), 26, "{code}");
    let phone = server.new_device();
    let mut request = phone
        .session_request(&server, common::ORIGIN, Value::Null)
        .await;
    request["enroll"] = json!({ "code": code.to_ascii_uppercase() });
    request["label"] = json!(" Phone ");
    let (status, session) = server.post("/auth/session", request).await;
    assert_eq!(status, StatusCode::OK, "{session}");
    let member = &session["member"];
    assert_eq!(
        (&member["id"], &member["role"]),
        (&json!(ana.client.id), &json!("admin"))
    );
    assert_eq!(member["nickname"], ana.client.nickname.as_str());
    let event = next_event(&mut laptop).await;
    assert_eq!(event["type"], "devicesUpdated", "{event}");
    let devices = server.devices(&ana.client).await;
    let added = &devices[1];
    assert_eq!(added.label.as_deref(), Some("Phone"));
    assert_eq!(added.enrolled_via, EnrolledVia::Device);
    assert_eq!(added.added_by, Some(devices[0].id));
    let log = server.audit_log(&ana.client).await;
    assert_added(&log[0], ana.client.id);
    assert!(!log.iter().any(|entry| entry.to_string().contains(&code)));
}

/// `entry` records that member `member` enrolled a key with a device
/// invitation.
fn assert_added(entry: &Value, member: u64) {
    let (action, target, detail) = (&entry["action"], &entry["targetId"], &entry["detail"]);
    assert_eq!(
        (action, target, detail),
        (&json!("deviceAdded"), &json!(member), &json!("device"))
    );
}

/// Sign-ins are rate-limited per address, so each test makes few.
#[tokio::test]
async fn unknown_used_expired_and_malformed_codes_are_refused_alike() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let used = server.device_invitation(&ana).await;
    signed_in(server.enroll(&server.new_device(), &used).await, "Ana");
    let unknown = "a".repeat(26);
    let mut answers = Vec::new();
    for code in [used.as_str(), &unknown, "not-a-code", ""] {
        answers.push(server.enroll(&server.new_device(), code).await);
    }
    let expired = server.device_invitation(&ana).await;
    server.expire_codes();
    answers.push(server.enroll(&server.new_device(), &expired).await);
    for answer in &answers {
        assert_eq!(
            answer, &answers[0],
            "the refusal tells nothing about the code"
        );
    }
    assert_eq!(error(answers.swap_remove(0)), invalid());
}

/// Chat §11: a revoked device's unused invitations are revoked with it.
#[tokio::test]
async fn a_revoked_devices_invitation_is_refused_like_an_unknown_one() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let made_by_phone = server.device_invitation(&phone).await;
    server
        .revoke(&ana, server.key_id(&phone.client).await)
        .await;
    let revoked = server.enroll(&server.new_device(), &made_by_phone).await;
    let unknown = server.enroll(&server.new_device(), &"a".repeat(26)).await;
    assert_eq!(revoked, unknown);
    assert_eq!(error(revoked), invalid());
}

#[tokio::test]
async fn a_key_of_another_member_is_refused_without_spending_the_code() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let bia = server.new_member_with_device(Role::Member).await;
    let code = server.device_invitation(&ana).await;
    assert_eq!(error(server.enroll(&bia.device, &code).await), key_in_use());
    let phone = server.new_device();
    let client = signed_in(server.enroll(&phone, &code).await, "Ana");
    assert_eq!(client.id, ana.client.id);
}

#[tokio::test]
async fn a_key_revoked_from_the_member_is_enrolled_again_with_a_new_device_id() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let old_id = server.key_id(&phone.client).await;
    server.revoke(&ana, old_id).await;
    let refused = phone.device.sign_in(&server, Value::Null).await;
    assert_eq!(
        error(refused),
        expected(StatusCode::FORBIDDEN, "device_revoked")
    );
    let code = server.device_invitation(&ana).await;
    let again = signed_in(server.enroll(&phone.device, &code).await, "Ana");
    assert_eq!(again.id, ana.client.id);
    let new_id = server.key_id(&again).await;
    assert!(new_id > old_id, "ids are never handed out again");
    let back = phone.device.sign_in(&server, Value::Null).await;
    assert_eq!(back.0, StatusCode::OK, "{}", back.1);
}

#[tokio::test]
async fn a_key_revoked_from_another_member_is_refused() {
    let server = Server::new();
    let bia = server.new_member_with_device(Role::Member).await;
    let tablet = server.link_device(&bia).await;
    server
        .revoke(&bia, server.key_id(&tablet.client).await)
        .await;
    let ana = server.new_member_with_device(Role::Member).await;
    let code = server.device_invitation(&ana).await;
    assert_eq!(
        error(server.enroll(&tablet.device, &code).await),
        key_in_use()
    );
}

#[tokio::test]
async fn the_members_own_key_signs_in_and_leaves_the_code_unused() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let code = server.device_invitation(&ana).await;
    let again = signed_in(server.enroll(&ana.device, &code).await, "Ana");
    assert_eq!(again.id, ana.client.id);
    assert_eq!(server.devices(&ana.client).await.len(), 1);
    signed_in(server.enroll(&server.new_device(), &code).await, "Ana");
}

#[tokio::test]
async fn a_banned_key_is_refused_before_the_code_is_looked_at() {
    let server = Server::new();
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let bia = server.new_member_with_device(Role::Member).await;
    let body = json!({ "memberId": bia.client.id });
    let (status, ban) = server.act(&moderator, Method::POST, "/bans", body).await;
    assert_eq!(status, StatusCode::CREATED, "{ban}");
    let refused = server.enroll(&bia.device, "unknown").await;
    assert_eq!(error(refused), expected(StatusCode::FORBIDDEN, "banned"));
}

#[tokio::test]
async fn joining_and_enrolling_at_once_is_malformed() {
    let server = Server::new();
    let device = server.new_device();
    let invitation = server.invite(Role::Member, None, None).await;
    let mut request = device
        .session_request(&server, common::ORIGIN, join(&invitation, "Ana"))
        .await;
    request["enroll"] = json!({ "code": "a".repeat(26) });
    let refused = server.post("/auth/session", request).await;
    assert_eq!(
        error(refused),
        expected(StatusCode::BAD_REQUEST, "bad_request")
    );
}

#[tokio::test]
async fn a_device_invitation_needs_a_proof_and_a_lifetime_within_30_days() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    for seconds in [59, 30 * 24 * 60 * 60 + 1] {
        let refused = server
            .create_device_invitation(&ana, json!({ "expiresIn": seconds }))
            .await;
        assert_eq!(
            error(refused),
            expected(StatusCode::BAD_REQUEST, "bad_request")
        );
    }
    let (status, created) = server
        .create_device_invitation(&ana, json!({ "expiresIn": 60 }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let lifetime = created["expiresAt"].as_i64().unwrap() - partycast_server::db::unix_time();
    assert!((59..=60).contains(&lifetime), "{lifetime}");
    let wrong = StepUp::revoke_device(1).unwrap();
    let proof = server.proof(&ana.device, &wrong).await;
    let route = (Method::POST, "/me/device-invitations");
    let refused = server
        .act_with_proof(&ana.client, route, json!({}), &proof)
        .await;
    assert_eq!(
        error(refused),
        expected(StatusCode::UNAUTHORIZED, "authentication_failed")
    );
}

/// The code of a recovery link `admin` makes for member `member`.
async fn recovery_code(server: &Server, admin: &Client, member: u64) -> String {
    let path = format!("/members/{member}/recovery-links");
    let (status, created) = server.act(admin, Method::POST, &path, json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let link = created["link"].as_str().unwrap();
    let (_, tail) = link.rsplit_once("/r/").unwrap();
    tail.split_once('#').unwrap().0.to_owned()
}

async fn set_role(server: &Server, owner: &Client, member: &Client, role: &str) {
    let path = format!("/members/{}", member.id);
    let (status, body) = server
        .act(owner, Method::PATCH, &path, json!({ "role": role }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

/// Chat §12: a recovery link works only while its maker could make it again,
/// so no admin's link reaches a member who became their equal, and a demoted
/// admin keeps no way into the members they made links for.
#[tokio::test]
async fn a_recovery_link_is_refused_once_its_maker_ranks_too_low() {
    let server = Server::new();
    let with = |role| server.new_member().role(role).create();
    let (owner, admin) = (with(Role::Owner).await, with(Role::Admin).await);
    let (risen, ana) = (with(Role::Member).await, with(Role::Member).await);
    let for_risen = recovery_code(&server, &admin, risen.id).await;
    let for_ana = recovery_code(&server, &admin, ana.id).await;
    set_role(&server, &owner, &risen, "admin").await;
    let refused = server.enroll(&server.new_device(), &for_risen).await;
    assert_eq!(error(refused), invalid());
    set_role(&server, &owner, &admin, "member").await;
    let refused = server.enroll(&server.new_device(), &for_ana).await;
    assert_eq!(error(refused), invalid());
    // A refused link is not spent: it works again once its maker may make it.
    set_role(&server, &owner, &admin, "admin").await;
    let back = server.enroll(&server.new_device(), &for_ana).await;
    assert_eq!(signed_in(back, &ana.nickname).id, ana.id);
}

#[tokio::test]
async fn a_recovery_link_is_refused_once_its_maker_was_removed() {
    let server = Server::new();
    let with = |role| server.new_member().role(role).create();
    let (owner, admin) = (with(Role::Owner).await, with(Role::Admin).await);
    let ana = with(Role::Member).await;
    let code = recovery_code(&server, &admin, ana.id).await;
    let path = format!("/members/{}", admin.id);
    let kicked = server.act(&owner, Method::DELETE, &path, Value::Null).await;
    assert_eq!(kicked.0, StatusCode::NO_CONTENT);
    let refused = server.enroll(&server.new_device(), &code).await;
    assert_eq!(error(refused), invalid());
}
