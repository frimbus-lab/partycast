//! The recovery phrase (chat.md §14, ADR 0033): which changes take effect at
//! once and which wait seven days, approval by a second device, cancelling,
//! and step-up proofs. Time moves on the server's clock, never by sleeping.

use crate::common;

use axum::http::{Method, StatusCode};
use common::devices::Linked;
use common::recovery::Phrase;
use common::{Server, error, expected};
use partycast_identity::StepUp;
use partycast_protocol::Role;
use serde_json::{Value, json};

const WEEK: u64 = 7 * 24 * 60 * 60;

/// `linked` asks for `phrase` and expects it to wait; returns the reply.
async fn asks_and_waits(server: &Server, linked: &Linked, phrase: &Phrase) -> Value {
    let (status, recovery) = server.set_phrase(linked, phrase).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{recovery}");
    recovery
}

/// A member whose only device set a phrase, which took effect.
async fn member_with_phrase(server: &Server) -> (Linked, Phrase) {
    let member = server.new_member_with_device(Role::Member).await;
    let phrase = server.new_phrase();
    let (status, recovery) = server.set_phrase(&member, &phrase).await;
    assert_eq!(status, StatusCode::OK, "{recovery}");
    (member, phrase)
}

#[tokio::test]
async fn a_members_only_device_sets_a_first_phrase_at_once() {
    let server = Server::new();
    let (ana, _) = member_with_phrase(&server).await;
    let recovery = server.recovery(&ana.client).await;
    assert_eq!(recovery["set"], true, "{recovery}");
    assert_eq!(recovery["createdBy"], server.key_id(&ana.client).await);
    assert!(recovery["createdAt"].is_u64());
    assert_eq!(recovery.get("pending"), None, "nothing waits");
}

#[tokio::test]
async fn a_first_phrase_with_a_second_device_waits_seven_days() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let laptop = server.link_device(&ana).await;
    let phrase = server.new_phrase();
    let asked = asks_and_waits(&server, &ana, &phrase).await;
    let pending = &asked["pending"];
    assert_eq!(
        (asked["set"].clone(), pending["action"].clone()),
        (json!(false), json!("set"))
    );
    assert_eq!(pending["requestedBy"], server.key_id(&ana.client).await);
    assert_eq!(
        pending["approvable"], false,
        "the asking key never approves"
    );
    let seen = server.recovery(&laptop.client).await;
    assert_eq!(seen["pending"]["approvable"], false, "both keys are new");
    let effective_at = pending["effectiveAt"].as_u64().unwrap();
    server.advance_days(6);
    assert_eq!(server.recovery(&ana.client).await["set"], false);
    server.advance_days(1);
    let recovery = server.recovery(&laptop.client).await;
    assert_eq!(recovery["set"], true, "{recovery}");
    assert_eq!(recovery["createdAt"], effective_at);
    assert_eq!(recovery.get("pending"), None);
}

#[tokio::test]
async fn a_revoked_device_counts_as_a_second_one_for_seven_days() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let laptop = server.link_device(&ana).await;
    server.advance_days(8);
    let (status, _) = server
        .revoke(&ana, server.key_id(&laptop.client).await)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    asks_and_waits(&server, &ana, &server.new_phrase()).await;
    server.advance_days(7);
    let (status, recovery) = server.set_phrase(&ana, &server.new_phrase()).await;
    assert_eq!(status, StatusCode::ACCEPTED, "a replacement: {recovery}");
}

#[tokio::test]
async fn a_second_device_seven_days_old_approves_a_first_phrase() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let laptop = server.link_device(&ana).await;
    server.advance_days(7);
    let phrase = server.new_phrase();
    asks_and_waits(&server, &ana, &phrase).await;
    assert_eq!(
        server.recovery(&laptop.client).await["pending"]["approvable"],
        true
    );
    let own = server.approve_phrase(&ana, &phrase).await;
    assert_eq!(
        error(own),
        expected(StatusCode::FORBIDDEN, "approval_not_allowed")
    );
    let other = server.approve_phrase(&laptop, &server.new_phrase()).await;
    let refused = expected(StatusCode::UNAUTHORIZED, "authentication_failed");
    assert_eq!(error(other), refused, "the proof names another commitment");
    let (status, recovery) = server.approve_phrase(&laptop, &phrase).await;
    assert_eq!(status, StatusCode::OK, "{recovery}");
    assert_eq!(recovery["set"], true);
    assert_eq!(recovery["createdBy"], server.key_id(&ana.client).await);
}

#[tokio::test]
async fn a_device_younger_than_seven_days_cannot_approve() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    server.advance_days(8);
    let thief = server.link_device(&ana).await;
    let phrase = server.new_phrase();
    asks_and_waits(&server, &thief, &phrase).await;
    let refused = expected(StatusCode::FORBIDDEN, "approval_not_allowed");
    assert_eq!(error(server.approve_phrase(&ana, &phrase).await), refused);
    let replacement = server.new_phrase();
    asks_and_waits(&server, &ana, &replacement).await;
    let young = server.approve_phrase(&thief, &replacement).await;
    assert_eq!(error(young), refused, "the approving key is new");
}

#[tokio::test]
async fn a_replacement_waits_cannot_be_approved_and_any_device_cancels_it() {
    let server = Server::new();
    let (ana, _) = member_with_phrase(&server).await;
    let laptop = server.link_device(&ana).await;
    server.advance_days(8);
    let phrase = server.new_phrase();
    let asked = asks_and_waits(&server, &ana, &phrase).await;
    assert_eq!(asked["pending"]["action"], "replace");
    assert_eq!(asked["set"], true, "the old phrase stays until then");
    let approval = server.approve_phrase(&laptop, &phrase).await;
    let refused = expected(StatusCode::FORBIDDEN, "approval_not_allowed");
    assert_eq!(error(approval), refused, "the phrase outranks devices");
    let path = "/me/recovery/pending";
    let (status, _) = server
        .act(&laptop.client, Method::DELETE, path, Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(server.recovery(&ana.client).await.get("pending"), None);
    let again = server
        .act(&laptop.client, Method::DELETE, path, Value::Null)
        .await;
    assert_eq!(error(again), expected(StatusCode::NOT_FOUND, "not_found"));
}

#[tokio::test]
async fn a_new_request_replaces_the_pending_one_and_takes_effect_after_its_wait() {
    let server = Server::new();
    let (ana, _) = member_with_phrase(&server).await;
    let first = asks_and_waits(&server, &ana, &server.new_phrase()).await;
    server.advance_days(3);
    let (status, removal) = server.remove_phrase(&ana).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{removal}");
    let pending = &removal["pending"];
    assert_eq!(pending["action"], "remove");
    let delay = pending["effectiveAt"].as_u64().unwrap()
        - first["pending"]["effectiveAt"].as_u64().unwrap();
    assert!(delay >= 3 * 24 * 60 * 60, "the wait starts again");
    server.advance_days(7);
    let recovery = server.recovery(&ana.client).await;
    assert_eq!(recovery, json!({ "set": false }));
    let none = server.remove_phrase(&ana).await;
    assert_eq!(error(none), expected(StatusCode::NOT_FOUND, "not_found"));
}

#[tokio::test]
async fn revoking_the_device_that_asked_cancels_its_change() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let thief = server.link_device(&ana).await;
    asks_and_waits(&server, &thief, &server.new_phrase()).await;
    let (status, _) = server
        .revoke(&ana, server.key_id(&thief.client).await)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    server.advance_days(8);
    assert_eq!(server.recovery(&ana.client).await, json!({ "set": false }));
}

/// What is in effect stays in effect: a change whose wait ended took
/// effect then, even if nothing wrote it before the key that asked was
/// revoked.
#[tokio::test]
async fn a_change_whose_wait_ended_survives_revoking_the_device_that_asked() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let laptop = server.link_device(&ana).await;
    asks_and_waits(&server, &laptop, &server.new_phrase()).await;
    server.advance_days(7);
    let (status, _) = server
        .revoke(&ana, server.key_id(&laptop.client).await)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let recovery = server.recovery(&ana.client).await;
    assert_eq!(recovery["set"], true, "{recovery}");
}

#[tokio::test]
async fn a_session_token_alone_changes_nothing() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let laptop = server.link_device(&ana).await;
    let phrase = server.new_phrase();
    let commitment = phrase.commitment(&server);
    let body = json!({ "commitment": commitment.as_str() });
    let refused = expected(StatusCode::UNAUTHORIZED, "authentication_failed");
    let bare = server
        .act(&ana.client, Method::PUT, "/me/recovery", body.clone())
        .await;
    assert_eq!(error(bare), refused, "no proof");
    let step_up = StepUp::recovery(Some(&commitment));
    let by_laptop = server.proof(&laptop.device, &step_up).await;
    let route = (Method::PUT, "/me/recovery");
    let other_key = server
        .act_with_proof(&ana.client, route.clone(), body.clone(), &by_laptop)
        .await;
    assert_eq!(error(other_key), refused, "another key's proof");
    let elsewhere = server
        .proof_for(&ana.device, &step_up, "https://elsewhere.example")
        .await;
    let foreign = server
        .act_with_proof(&ana.client, route, body, &elsewhere)
        .await;
    assert_eq!(error(foreign), refused, "another server's proof");
    assert_eq!(server.recovery(&ana.client).await, json!({ "set": false }));
}

#[tokio::test]
async fn removing_and_approving_need_a_proof_too() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let laptop = server.link_device(&ana).await;
    server.advance_days(7);
    asks_and_waits(&server, &ana, &server.new_phrase()).await;
    let refused = expected(StatusCode::UNAUTHORIZED, "authentication_failed");
    let delete = server
        .act(&ana.client, Method::DELETE, "/me/recovery", Value::Null)
        .await;
    assert_eq!(error(delete), refused);
    let path = "/me/recovery/pending/approval";
    let unproven = server
        .act(&laptop.client, Method::POST, path, Value::Null)
        .await;
    assert_eq!(error(unproven), refused);
    assert_eq!(server.recovery(&ana.client).await["set"], false);
}

#[tokio::test]
async fn one_phrase_recovers_one_membership() {
    let server = Server::new();
    let (_, phrase) = member_with_phrase(&server).await;
    let bia = server.new_member_with_device(Role::Member).await;
    let taken = server.set_phrase(&bia, &phrase).await;
    assert_eq!(error(taken), expected(StatusCode::CONFLICT, "key_in_use"));
}

#[tokio::test]
async fn the_snapshot_is_base64url_of_at_most_64_kib() {
    let server = Server::new();
    let (ana, _) = member_with_phrase(&server).await;
    let path = "/me/recovery/snapshot";
    let put =
        |sealed: String| server.act(&ana.client, Method::PUT, path, json!({ "sealed": sealed }));
    let largest = data_encoding::BASE64URL_NOPAD.encode(&vec![7; 64 * 1024]);
    assert_eq!(put(largest).await.0, StatusCode::NO_CONTENT);
    let too_large = data_encoding::BASE64URL_NOPAD.encode(&vec![7; 64 * 1024 + 1]);
    let bad = expected(StatusCode::BAD_REQUEST, "bad_request");
    assert_eq!(error(put(too_large).await), bad);
    assert_eq!(error(put(String::new()).await), bad);
    assert_eq!(error(put("not base64!".into()).await), bad);
    let recovery = server.recovery(&ana.client).await;
    assert_eq!(recovery.get("snapshot"), None, "only recovering returns it");
}

#[tokio::test]
async fn the_wait_is_seven_days_from_the_request() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    server.link_device(&ana).await;
    let asked = asks_and_waits(&server, &ana, &server.new_phrase()).await;
    let effective_at = asked["pending"]["effectiveAt"].as_u64().unwrap();
    let devices = server.devices(&ana.client).await;
    let added_at = devices
        .iter()
        .find(|device| device.current)
        .unwrap()
        .added_at;
    assert!(
        (WEEK..=WEEK + 60).contains(&(effective_at - added_at)),
        "{asked}"
    );
}
