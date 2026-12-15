//! Recovering with the phrase (joining §7, chat.md §14): the new device is
//! enrolled, other devices signed out unless asked otherwise, and every
//! refusal looks the same, so nobody learns whether a commitment exists.

use crate::common;

use axum::http::{Method, StatusCode};
use common::devices::Linked;
use common::realtime::{Socket, close_code, connect, listen, next_event};
use common::recovery::{Phrase, Recover, recovered, with};
use common::{Client, Response, Server, error, expected};
use partycast_identity::PublicKey;
use partycast_protocol::{EnrolledVia, Role, close};
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;

/// A member whose only device set a phrase, which took effect.
async fn member_with_phrase(server: &Server) -> (Linked, Phrase) {
    let member = server.new_member_with_device(Role::Member).await;
    let phrase = server.new_phrase();
    let (status, recovery) = server.set_phrase(&member, &phrase).await;
    assert_eq!(status, StatusCode::OK, "{recovery}");
    (member, phrase)
}

/// The body of a refused recovery, checked to be `authentication_failed`.
fn refusal((status, body): Response) -> Value {
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    assert_eq!(body["error"], "authentication_failed");
    body
}

/// The refusal of a phrase no member has.
async fn unknown_phrase(server: &Server) -> Value {
    let (device, phrase) = (server.new_device(), server.new_phrase());
    refusal(server.recover(&device, &phrase, json!({})).await)
}

/// `linked` stores `sealed` as its member's snapshot.
async fn put_snapshot(server: &Server, linked: &Linked, sealed: &str) {
    let body = json!({ "sealed": sealed });
    let path = "/me/recovery/snapshot";
    let (status, _) = server.act(&linked.client, Method::PUT, path, body).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn recovering_enrolls_the_new_device_and_signs_out_the_others() {
    let server = Server::new();
    let (ana, phrase) = member_with_phrase(&server).await;
    let laptop = server.link_device(&ana).await;
    let sealed = data_encoding::BASE64URL_NOPAD.encode(b"sealed servers");
    put_snapshot(&server, &laptop, &sealed).await;
    let phone = server.new_device();
    let reply = server
        .recover(&phone, &phrase, json!({ "label": "Phone" }))
        .await;
    let (client, session) = recovered(reply, &ana.client.nickname);
    assert_eq!(client.id, ana.client.id);
    assert_eq!(session["snapshot"].as_str(), Some(&*sealed));
    let devices = server.devices(&client).await;
    assert_eq!(devices.len(), 1, "every other device was signed out");
    assert_eq!(devices[0].enrolled_via, EnrolledVia::RecoveryPhrase);
    assert_eq!(devices[0].label.as_deref(), Some("Phone"));
    let gone = (server.act(&laptop.client, Method::GET, "/me", Value::Null)).await;
    assert_eq!(
        error(gone),
        expected(StatusCode::UNAUTHORIZED, "unauthorized")
    );
}

#[tokio::test]
async fn the_audit_log_records_the_recovery_without_its_secrets() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let (ana, phrase) = member_with_phrase(&server).await;
    let reply = server.recover_new(&phrase, json!({})).await;
    recovered(reply, &ana.client.nickname);
    let log = server.audit_log(&admin).await;
    let has = |action: &str, detail: Value| {
        (log.iter()).any(|entry| entry["action"] == action && entry["detail"] == detail)
    };
    assert!(has("recoverySet", Value::Null));
    assert!(has("memberRecovered", json!("phrase")));
    assert!(has("deviceAdded", json!("recoveryPhrase")));
    assert!(log.iter().any(|entry| entry["action"] == "deviceRevoked"));
    let secrets = [
        phrase.commitment(&server).to_string(),
        PublicKey::of(&phrase.key).to_string(),
    ];
    let text = serde_json::to_string(&log).unwrap();
    assert!(secrets.iter().all(|secret| !text.contains(secret.as_str())));
}

#[tokio::test]
async fn recovering_may_keep_the_other_devices_and_replace_the_phrase() {
    let server = Server::new();
    let (ana, phrase) = member_with_phrase(&server).await;
    let (status, _) = server.remove_phrase(&ana).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let new_phrase = server.new_phrase();
    let commitment = new_phrase.commitment(&server).to_string();
    let extra = json!({ "signOutDevices": false, "newCommitment": commitment });
    let reply = server.recover_new(&phrase, extra).await;
    let (client, session) = recovered(reply, &ana.client.nickname);
    assert_eq!(session.get("snapshot"), None, "no device wrote one");
    let devices = server.devices(&ana.client).await;
    assert_eq!(devices.len(), 2, "both devices remain");
    let recovery = server.recovery(&ana.client).await;
    assert_eq!(recovery.get("pending"), None, "the removal was cancelled");
    assert_eq!(recovery["createdBy"], server.key_id(&client).await);
    refusal(server.recover_new(&phrase, json!({})).await);
    let reply = server.recover_new(&new_phrase, json!({})).await;
    recovered(reply, &ana.client.nickname);
}

#[tokio::test]
async fn wrong_signatures_and_unknown_phrases_are_refused_alike() {
    let server = Server::new();
    let (_, phrase) = member_with_phrase(&server).await;
    let (device, other) = (server.new_device(), server.new_device());
    let unknown = refusal(
        server
            .recover(&device, &server.new_phrase(), json!({}))
            .await,
    );
    let for_other = Recover {
        signed_key: Some(&other),
        ..Recover::default()
    };
    let elsewhere = Recover {
        origin: Some("https://elsewhere.example"),
        ..Recover::default()
    };
    let signed = server
        .recover_request(&device, &phrase, Recover::default())
        .await;
    let swapped = json!({ "recoverySignature": signed["signature"] });
    let requests = [
        server.recover_request(&device, &phrase, for_other).await,
        server.recover_request(&device, &phrase, elsewhere).await,
        with(signed, swapped),
    ];
    for request in requests {
        let body = refusal(server.post("/auth/recover", request).await);
        assert_eq!(body, unknown, "indistinguishable from an unknown phrase");
    }
}

#[tokio::test]
async fn a_removed_phrase_recovers_nothing() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let (ana, phrase) = member_with_phrase(&server).await;
    let removed = remove_phrase_of(&server, &admin, ana.client.id).await;
    assert_eq!(removed.0, StatusCode::NO_CONTENT);
    let unknown = unknown_phrase(&server).await;
    let removed = refusal(server.recover_new(&phrase, json!({})).await);
    assert_eq!(removed, unknown);
}

#[tokio::test]
async fn a_pending_phrase_recovers_nothing_until_it_takes_effect() {
    let server = Server::new();
    let bia = server.new_member_with_device(Role::Member).await;
    server.link_device(&bia).await;
    let pending = server.new_phrase();
    let (status, _) = server.set_phrase(&bia, &pending).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let unknown = unknown_phrase(&server).await;
    let waiting = refusal(server.recover_new(&pending, json!({})).await);
    assert_eq!(waiting, unknown, "a pending commitment proves nothing yet");
    server.advance_days(7);
    let reply = server.recover_new(&pending, json!({})).await;
    recovered(reply, &bia.client.nickname);
}

#[tokio::test]
async fn a_key_of_another_member_or_a_banned_one_is_refused_as_enrolling_refuses_it() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let (_, phrase) = member_with_phrase(&server).await;
    let bia = server.new_member_with_device(Role::Member).await;
    let in_use = server.recover(&bia.device, &phrase, json!({})).await;
    assert_eq!(error(in_use), expected(StatusCode::CONFLICT, "key_in_use"));
    let ban = json!({ "memberId": bia.client.id });
    let (status, body) = server.act(&admin, Method::POST, "/bans", ban).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let banned = server.recover(&bia.device, &phrase, json!({})).await;
    assert_eq!(error(banned), expected(StatusCode::FORBIDDEN, "banned"));
}

/// `actor` removes member `member_id`'s phrase.
async fn remove_phrase_of(server: &Server, actor: &Client, member_id: u64) -> Response {
    let path = format!("/members/{member_id}/recovery");
    server.act(actor, Method::DELETE, &path, Value::Null).await
}

#[tokio::test]
async fn admins_remove_phrases_of_members_below_them_only() {
    let server = Server::new();
    let owner = server.new_member().role(Role::Owner).create().await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let peer = server.new_member().role(Role::Admin).create().await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let (ana, _) = member_with_phrase(&server).await;
    let forbidden = expected(StatusCode::FORBIDDEN, "forbidden");
    let cases = [
        (&moderator, ana.client.id, "a moderator"),
        (&admin, peer.id, "an equal"),
        (&admin, admin.id, "themselves"),
    ];
    for (actor, member, why) in cases {
        let refused = remove_phrase_of(&server, actor, member).await;
        assert_eq!(error(refused), forbidden, "{why}");
    }
    let unknown = remove_phrase_of(&server, &admin, 9_999).await;
    assert_eq!(error(unknown), expected(StatusCode::NOT_FOUND, "not_found"));
    let by_owner = remove_phrase_of(&server, &owner, peer.id).await;
    assert_eq!(by_owner.0, StatusCode::NO_CONTENT, "owners remove anyone's");
    assert_eq!(server.recovery(&ana.client).await["set"], true);
}

#[tokio::test]
async fn a_demoted_admin_removes_nothing_and_removals_are_audited() {
    let server = Server::new();
    let owner = server.new_member().role(Role::Owner).create().await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let (ana, _) = member_with_phrase(&server).await;
    let path = format!("/members/{}", admin.id);
    let demote = server.act(&owner, Method::PATCH, &path, json!({ "role": "member" }));
    assert_eq!(demote.await.0, StatusCode::OK);
    let refused = remove_phrase_of(&server, &admin, ana.client.id).await;
    assert_eq!(error(refused), expected(StatusCode::FORBIDDEN, "forbidden"));
    let removed = remove_phrase_of(&server, &owner, ana.client.id).await;
    assert_eq!(removed.0, StatusCode::NO_CONTENT);
    assert_eq!(server.recovery(&ana.client).await, json!({ "set": false }));
    let log = server.audit_log(&owner).await;
    let entry = (log
        .iter()
        .find(|entry| entry["action"] == "recoveryRemoved"))
    .unwrap();
    assert_eq!(entry["actorId"], owner.id);
    assert_eq!(entry["targetId"], ana.client.id);
}

/// The next frame, a `recoveryUpdated`, and its `pending.approvable`.
async fn approvable(socket: &mut Socket) -> Option<bool> {
    let frame = next_event(socket).await;
    assert_eq!(frame["type"], "recoveryUpdated", "{frame}");
    frame["recovery"]["pending"]["approvable"].as_bool()
}

#[tokio::test]
async fn the_members_devices_hear_of_each_change_at_once() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member_with_device(Role::Member).await;
    let laptop = server.link_device(&ana).await;
    server.advance_days(7);
    let (mut own, _) = connect(address, &ana.client, Value::Null).await;
    let (mut other, _) = connect(address, &laptop.client, Value::Null).await;
    let phrase = server.new_phrase();
    let (asked, _) = server.set_phrase(&ana, &phrase).await;
    assert_eq!(asked, StatusCode::ACCEPTED);
    assert_eq!(approvable(&mut own).await, Some(false), "the asking key");
    let second = approvable(&mut other).await;
    assert_eq!(second, Some(true), "the second device");
    let (approved, _) = server.approve_phrase(&laptop, &phrase).await;
    assert_eq!(approved, StatusCode::OK);
    assert_eq!(approvable(&mut other).await, None, "nothing pends");
    let reply = server.recover_new(&phrase, json!({})).await;
    recovered(reply, &ana.client.nickname);
    assert_eq!(approvable(&mut other).await, None);
    assert_eq!(next_event(&mut other).await["type"], "devicesUpdated");
    let code = CloseCode::from(close::DEVICE_REVOKED);
    assert_eq!(close_code(&mut other).await, Some(code), "signed out");
}
