//! Revoking devices (ADR 0031, `docs/spec/chat.md` §11): by the member and
//! by moderators, what a revoked key can still do, bans, realtime and voice.

use std::time::Duration;

use axum::http::{Method, StatusCode};
use partycast_protocol::{Device, Role, close};
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;

use crate::common;

use common::devices::Linked;
use common::realtime::{Socket, close_code, connect, listen, next_event, open, quiet, send};
use common::voice::{event, tagged};
use common::{Client, Server, credentials, error, expected, join, livekit};

/// The devices a `devicesUpdated` frame lists, as `(id, current)`.
fn listed(frame: &Value) -> Vec<(u64, bool)> {
    assert_eq!(frame["type"], "devicesUpdated", "{frame}");
    (frame["devices"].as_array().unwrap().iter())
        .map(|device| {
            let id = device["id"].as_u64().unwrap();
            (id, device["current"].as_bool().unwrap())
        })
        .collect()
}

/// The close code the server ends `socket` with, after any other frames.
async fn closed_with(socket: &mut Socket) -> Option<CloseCode> {
    tokio::time::timeout(Duration::from_secs(2), close_code(socket))
        .await
        .expect("closed within 2 seconds")
}

#[tokio::test]
async fn revoking_another_device_signs_it_out_at_once() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member_with_device(Role::Owner).await;
    let phone = server.link_device(&ana).await;
    let (ana_id, phone_id) = (
        server.key_id(&ana.client).await,
        server.key_id(&phone.client).await,
    );
    let (mut on_laptop, _) = connect(address, &ana.client, Value::Null).await;
    let (mut on_phone, _) = connect(address, &phone.client, Value::Null).await;
    let (status, body) = server.revoke(&ana, phone_id).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(listed(&next_event(&mut on_laptop).await), [(ana_id, true)]);
    assert_eq!(listed(&next_event(&mut on_phone).await), [(ana_id, false)]);
    let code = closed_with(&mut on_phone).await;
    assert_eq!(code, Some(CloseCode::from(close::DEVICE_REVOKED)));
    let me = server
        .act(&phone.client, Method::GET, "/me", Value::Null)
        .await;
    assert_eq!(error(me), unauthorized());
    let again = phone.device.sign_in(&server, Value::Null).await;
    assert_eq!(error(again), revoked());
}

fn unauthorized() -> (StatusCode, String) {
    expected(StatusCode::UNAUTHORIZED, "unauthorized")
}

fn revoked() -> (StatusCode, String) {
    expected(StatusCode::FORBIDDEN, "device_revoked")
}

/// Chat §4: who revoked which member's device, never the key.
#[tokio::test]
async fn revoking_is_in_the_audit_log() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Owner).await;
    let phone = server.link_device(&ana).await;
    let phone_id = server.key_id(&phone.client).await;
    server.revoke(&ana, phone_id).await;
    let (_, log) = server
        .act(&ana.client, Method::GET, "/audit-log", Value::Null)
        .await;
    let entry = &log[0];
    let found = (&entry["action"], &entry["actorId"], &entry["targetId"]);
    let id = json!(ana.client.id);
    assert_eq!(found, (&json!("deviceRevoked"), &id, &id));
    assert_eq!(entry["detail"], json!(phone_id.to_string()));
}

/// Draft §0: a client that predates `4009` reconnects with its token, is
/// refused as signed out, and signs in to `device_revoked`.
#[tokio::test]
async fn a_client_that_predates_4009_is_refused_when_it_reconnects() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let phone_id = server.key_id(&phone.client).await;
    server.revoke(&ana, phone_id).await;
    let mut reconnecting = open(address).await;
    let hello = json!({ "type": "hello", "token": phone.client.token });
    send(&mut reconnecting, hello).await;
    let code = closed_with(&mut reconnecting).await;
    assert_eq!(code, Some(CloseCode::from(close::UNAUTHORIZED)));
}

#[tokio::test]
async fn a_member_signs_out_this_device_but_cannot_revoke_their_last() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let own = server.key_id(&ana.client).await;
    let last = server.revoke(&ana, own).await;
    assert_eq!(error(last), expected(StatusCode::CONFLICT, "last_device"));
    let phone = server.link_device(&ana).await;
    let (status, _) = server.revoke(&ana, own).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "signing out this device");
    let me = server
        .act(&ana.client, Method::GET, "/me", Value::Null)
        .await;
    assert_eq!(error(me), unauthorized());
    let left = server.devices(&phone.client).await;
    assert_eq!(
        left.iter().map(|device| device.current).collect::<Vec<_>>(),
        [true]
    );
}

fn devices_path(member: u64) -> String {
    format!("/members/{member}/devices")
}

/// Chat §11: a moderator's list is the member's own, with no device current.
#[tokio::test]
async fn moderators_list_a_members_devices() {
    let server = Server::new();
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let member = server.new_member_with_device(Role::Member).await;
    server.link_device(&member).await;
    let path = devices_path(member.client.id);
    let (status, list) = server
        .act(&moderator, Method::GET, &path, Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    let seen: Vec<Device> = serde_json::from_value(list).unwrap();
    let not_current: Vec<_> = (server.devices(&member.client).await.into_iter())
        .map(|device| Device {
            current: false,
            ..device
        })
        .collect();
    assert_eq!(seen, not_current, "the moderator's session is none of them");
}

/// Chat §1: the rank rules of kicking, and never on oneself.
#[tokio::test]
async fn moderators_act_on_devices_under_the_rank_rules() {
    let server = Server::new();
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let admin = server.new_member_with_device(Role::Admin).await;
    let member = server.new_member_with_device(Role::Member).await;
    let key = server.key_id(&member.client).await;
    let forbidden = StatusCode::FORBIDDEN;
    let refusals = [
        (&moderator, admin.client.id, forbidden),
        (&moderator, moderator.id, forbidden),
        (&member.client, moderator.id, forbidden),
        (&moderator, 9999, StatusCode::NOT_FOUND),
    ];
    for (actor, target, status) in refusals {
        let path = devices_path(target);
        let listing = server.act(actor, Method::GET, &path, Value::Null).await;
        assert_eq!(listing.0, status, "{path}");
        let device = format!("{path}/{key}");
        let revoking = server
            .act(actor, Method::DELETE, &device, Value::Null)
            .await;
        assert_eq!(revoking.0, status, "{device}");
    }
}

/// Chat §11: a device that is not the member's is not found.
#[tokio::test]
async fn a_device_of_another_member_is_not_found_to_moderators() {
    let server = Server::new();
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let member = server.new_member_with_device(Role::Member).await;
    let other = server.new_member_with_device(Role::Member).await;
    let theirs = server.key_id(&other.client).await;
    let elsewhere = format!("{}/{theirs}", devices_path(member.client.id));
    let mismatched = server
        .act(&moderator, Method::DELETE, &elsewhere, Value::Null)
        .await;
    assert_eq!(
        error(mismatched),
        expected(StatusCode::NOT_FOUND, "not_found")
    );
}

/// ADR 0031: a moderator may remove a member's last key; the member stays.
#[tokio::test]
async fn a_moderator_may_revoke_a_members_last_key() {
    let server = Server::new();
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let member = server.new_member_with_device(Role::Member).await;
    let key = server.key_id(&member.client).await;
    let last = format!("{}/{key}", devices_path(member.client.id));
    let (status, _) = server
        .act(&moderator, Method::DELETE, &last, Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let back = member.device.sign_in(&server, Value::Null).await;
    assert_eq!(error(back), revoked());
    let (_, members) = server
        .act(&moderator, Method::GET, "/members", Value::Null)
        .await;
    let ids: Vec<_> = members
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["id"].clone())
        .collect();
    assert!(ids.contains(&json!(member.client.id)), "still a member");
}

#[tokio::test]
async fn a_revoked_key_joins_again_only_as_a_new_member() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    server
        .revoke(&ana, server.key_id(&phone.client).await)
        .await;
    let code = server.invite(Role::Member, Some(1), None).await;
    let nickname = format!("{}-again", ana.client.id);
    let (status, session) = phone.device.sign_in(&server, join(&code, &nickname)).await;
    assert_eq!(status, StatusCode::OK, "{session}");
    assert_ne!(session["member"]["id"], json!(ana.client.id));
}

/// ADR 0031 amends ADR 0022: a ban names the member's revoked keys too.
#[tokio::test]
async fn a_ban_covers_the_members_revoked_keys() {
    let server = Server::new();
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    server
        .revoke(&ana, server.key_id(&phone.client).await)
        .await;
    let body = json!({ "memberId": ana.client.id });
    let (status, ban) = server.act(&moderator, Method::POST, "/bans", body).await;
    assert_eq!(status, StatusCode::CREATED, "{ban}");
    let code = server.invite(Role::Member, None, None).await;
    for device in [&ana.device, &phone.device] {
        let nickname = server.generate(partycast_protocol::arbitrary::nickname());
        let refused = device.sign_in(&server, join(&code, &nickname)).await;
        assert_eq!(error(refused), expected(StatusCode::FORBIDDEN, "banned"));
    }
}

/// A server whose LiveKit is unreachable, so webhooks are the test's to send.
fn voice_server() -> Server {
    Server::with_media(Some(&livekit("http://127.0.0.1:9".into(), "server")))
}

async fn hook(server: &Server, event: &Value) {
    let status = server.webhook(&credentials("server"), event).await;
    assert_eq!(status, StatusCode::OK);
}

/// `client` joins voice channel `channel_id` through a webhook.
async fn join_voice(server: &Server, client: &Client, channel_id: u64, id: &str) {
    hook(server, &server.joined(client, channel_id, id).await).await;
}

/// Voice §2: revoking removes the member from voice, and the token a revoked
/// key holds joins nobody; another device's token still does.
#[tokio::test]
async fn revocation_ends_voice_and_the_revoked_keys_token_is_useless() {
    let server = voice_server();
    let address = listen(&server).await;
    let ana = server.new_member_with_device(Role::Admin).await;
    let phone: Linked = server.link_device(&ana).await;
    let channel = server.new_channel(&ana.client).voice().create().await;
    let (mut watcher, _) = connect(address, &ana.client, Value::Null).await;
    let stolen = server.key_tag(&phone.client, channel.id).await;
    join_voice(&server, &phone.client, channel.id, "EV_1").await;
    assert_eq!(next_event(&mut watcher).await["type"], "voiceJoined");
    server
        .revoke(&ana, server.key_id(&phone.client).await)
        .await;
    assert_eq!(next_event(&mut watcher).await["type"], "devicesUpdated");
    assert_eq!(next_event(&mut watcher).await["type"], "voiceLeft");
    let (room, who) = (server.room(channel.id), ana.client.id.to_string());
    let rejoin = event("EV_2", "participant_joined", &room, &who, "PA_2");
    hook(&server, &tagged(rejoin, &stolen)).await;
    quiet(&mut watcher, Duration::from_millis(300)).await;
    join_voice(&server, &ana.client, channel.id, "EV_3").await;
    assert_eq!(next_event(&mut watcher).await["type"], "voiceJoined");
}

/// ADR 0034: a recovery link that signs out the member's devices takes the
/// member out of voice, as revoking them one by one would.
#[tokio::test]
async fn a_recovery_link_that_signs_out_devices_ends_voice() {
    let server = voice_server();
    let address = listen(&server).await;
    let admin = server.new_member_with_device(Role::Admin).await;
    let ana = server.new_member_with_device(Role::Member).await;
    let channel = server.new_channel(&admin.client).voice().create().await;
    let (mut watcher, _) = connect(address, &admin.client, Value::Null).await;
    join_voice(&server, &ana.client, channel.id, "EV_1").await;
    assert_eq!(next_event(&mut watcher).await["type"], "voiceJoined");
    let path = format!("/members/{}/recovery-links", ana.client.id);
    let (status, link) = server
        .act(&admin.client, Method::POST, &path, json!({}))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{link}");
    let code = link["link"].as_str().unwrap().split_once("/r/").unwrap().1;
    let code = code.split_once('#').unwrap().0;
    let (status, session) = server.enroll(&server.new_device(), code).await;
    assert_eq!(status, StatusCode::OK, "{session}");
    assert_eq!(next_event(&mut watcher).await["type"], "voiceLeft");
}
