//! A member's devices against `docs/spec/chat.md` §11 and identity §12: the
//! list, renaming with a step-up proof, and every way a proof is refused.

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use partycast_identity::StepUp;
use partycast_protocol::{EnrolledVia, Role};
use serde_json::{Value, json};

mod common;

use common::devices::{Linked, signed_in};
use common::realtime::{connect, listen, next_event};
use common::{Client, ORIGIN, Server, error, expected, join};

fn today() -> u64 {
    let now = partycast_server::db::unix_time().unsigned_abs();
    now - now % (24 * 60 * 60)
}

#[tokio::test]
async fn a_join_names_the_device_and_the_list_marks_the_current_one() {
    let server = Server::new();
    let code = server.invite(Role::Member, Some(1), None).await;
    let device = server.new_device();
    let mut request = device
        .session_request(&server, ORIGIN, join(&code, "Ana"))
        .await;
    request["label"] = json!("  Laptop ");
    let (status, session) = server.post("/auth/session", request).await;
    let client = signed_in((status, session), "Ana");
    let ana = Linked { device, client };
    let phone = server.link_device(&ana).await;
    let ana = ana.client;
    let (status, listed) = server
        .act(&ana, Method::GET, "/me/devices", Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(listed[0].get("publicKey").is_none(), "{listed}");
    let devices = server.devices(&ana).await;
    assert_eq!(devices.len(), 2);
    let (laptop, linked) = (&devices[0], &devices[1]);
    assert_eq!(laptop.label.as_deref(), Some("Laptop"));
    assert_eq!(laptop.enrolled_via, EnrolledVia::Join);
    assert_eq!(laptop.last_seen_at, Some(today()), "whole days");
    assert_eq!((laptop.current, linked.current), (true, false));
    assert_eq!(linked.enrolled_via, EnrolledVia::Device);
    let theirs = server.devices(&phone.client).await;
    assert_eq!((theirs[0].current, theirs[1].current), (false, true));
}

#[tokio::test]
async fn a_label_breaking_the_nickname_rules_is_refused() {
    let server = Server::new();
    let code = server.invite(Role::Member, Some(1), None).await;
    let device = server.new_device();
    let mut request = device
        .session_request(&server, ORIGIN, join(&code, "Ana"))
        .await;
    request["label"] = json!("x".repeat(33));
    let refused = server.post("/auth/session", request).await;
    assert_eq!(
        error(refused),
        expected(StatusCode::BAD_REQUEST, "bad_request")
    );
}

#[tokio::test]
async fn renaming_signs_the_label_as_sent_and_tells_the_members_connections() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let phone_id = server.key_id(&phone.client).await;
    let (mut on_phone, _) = connect(address, &phone.client, Value::Null).await;
    let label = " Phone ";
    let step_up = StepUp::rename_device(phone_id, label).unwrap();
    let proof = server.proof(&ana.device, &step_up).await;
    let path = format!("/me/devices/{phone_id}");
    let body = json!({ "label": label });
    let (status, device) = server
        .act_with_proof(&ana.client, (Method::PATCH, &path), body, &proof)
        .await;
    assert_eq!(status, StatusCode::OK, "{device}");
    assert_eq!(
        (&device["label"], &device["current"]),
        (&json!("Phone"), &json!(false))
    );
    let updated = next_event(&mut on_phone).await;
    assert_eq!(updated["type"], "devicesUpdated");
    let current: Vec<_> = (updated["devices"].as_array().unwrap().iter())
        .map(|device| (device["id"].clone(), device["current"].clone()))
        .collect();
    assert!(
        current.contains(&(json!(phone_id), json!(true))),
        "{updated}"
    );
}

/// `client` revokes device `key_id` with `proof`, and gets refused.
async fn assert_refused(server: &Server, client: &Client, key_id: u64, proof: &str) {
    let path = format!("/me/devices/{key_id}");
    let response = server
        .act_with_proof(client, (Method::DELETE, &path), Value::Null, proof)
        .await;
    let refused = expected(StatusCode::UNAUTHORIZED, "authentication_failed");
    assert_eq!(error(response), refused, "{proof:?}");
}

/// Identity §12: the server rebuilds the message from its own values, the
/// route's action and the request's subject, and checks it with the
/// session's key; every failure is the same.
#[tokio::test]
async fn a_proof_is_refused_unless_for_this_action_subject_origin_and_session() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let tablet = server.link_device(&ana).await;
    let (phone_id, tablet_id) = (
        server.key_id(&phone.client).await,
        server.key_id(&tablet.client).await,
    );
    let revoke = |id| StepUp::revoke_device(id).unwrap();
    let rename = StepUp::rename_device(phone_id, "Phone").unwrap();
    let elsewhere = "https://elsewhere.example";
    let refusals = [
        server.proof(&ana.device, &rename).await,
        server.proof(&ana.device, &revoke(tablet_id)).await,
        server.proof(&phone.device, &revoke(phone_id)).await,
        server
            .proof_for(&ana.device, &revoke(phone_id), elsewhere)
            .await,
        String::new(),
        "not a proof".to_owned(),
    ];
    for proof in refusals {
        assert_refused(&server, &ana.client, phone_id, &proof).await;
    }
    assert_eq!(server.devices(&ana.client).await.len(), 3);
}

/// Identity §12: a proof's challenge is taken once, whatever follows.
#[tokio::test]
async fn a_used_proof_is_refused() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let phone_id = server.key_id(&phone.client).await;
    let step_up = StepUp::revoke_device(phone_id).unwrap();
    let proof = server.proof(&ana.device, &step_up).await;
    let path = format!("/me/devices/{phone_id}");
    let used = server
        .act_with_proof(&ana.client, (Method::DELETE, &path), Value::Null, &proof)
        .await;
    assert_eq!(used.0, StatusCode::NO_CONTENT, "{}", used.1);
    server.link_device(&ana).await;
    assert_refused(&server, &ana.client, phone_id, &proof).await;
    let missing = server.proof(&ana.device, &step_up).await;
    let gone = server
        .act_with_proof(&ana.client, (Method::DELETE, &path), Value::Null, &missing)
        .await;
    assert_eq!(error(gone), expected(StatusCode::NOT_FOUND, "not_found"));
}

#[tokio::test]
async fn a_device_of_another_member_is_not_found() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    server.link_device(&ana).await;
    let bia = server.new_member_with_device(Role::Member).await;
    let theirs = server.key_id(&bia.client).await;
    let response = server.revoke(&ana, theirs).await;
    assert_eq!(
        error(response),
        expected(StatusCode::NOT_FOUND, "not_found")
    );
    let step_up = StepUp::rename_device(theirs, "Mine").unwrap();
    let proof = server.proof(&ana.device, &step_up).await;
    let path = format!("/me/devices/{theirs}");
    let body = json!({ "label": "Mine" });
    let renamed = server
        .act_with_proof(&ana.client, (Method::PATCH, &path), body, &proof)
        .await;
    assert_eq!(error(renamed), expected(StatusCode::NOT_FOUND, "not_found"));
}

/// Discovery: `identity.features` lists what the server offers, and
/// nothing a later release adds: no `recovery` until the phrase is served.
#[tokio::test]
async fn discovery_announces_the_device_features() {
    let server = Server::new();
    let request = Request::get("/.well-known/partycast")
        .body(Body::empty())
        .unwrap();
    let (status, _, body) = server.call_bytes(request).await;
    assert_eq!(status, StatusCode::OK);
    let discovery: Value = serde_json::from_slice(&body).unwrap();
    let features = json!(["devices", "pairing", "inbox", "recoveryLinks"]);
    assert_eq!(discovery["identity"], json!({ "features": features }));
}
