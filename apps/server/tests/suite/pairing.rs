//! The pairing relay (`docs/spec/joining.md` §6, ADR 0030): slots, the two
//! sides, their limits, and how a pairing ends.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::http::{Method, StatusCode};
use data_encoding::BASE64URL_NOPAD;
use partycast_protocol::{Role, pairing_close};
use partycast_server::pairing::{Clock, LIFETIME, ManualClock};
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::Error as WsError;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;

use crate::common;

use common::realtime::{Socket, close_code, listen, next, send};
use common::{Client, Server, error, expected};

const KIB: usize = 1024;

/// A server whose relay reads `clock`, served on a loopback port.
async fn relay() -> (Server, Arc<ManualClock>, SocketAddr) {
    let mut server = Server::new();
    let clock = Arc::new(ManualClock::default());
    server.state = (server.state.clone()).with_pairing_clock(Arc::clone(&clock) as Arc<dyn Clock>);
    let address = listen(&server).await;
    (server, clock, address)
}

async fn open_slot(server: &Server, client: &Client) -> String {
    let (status, body) = server
        .act(client, Method::POST, "/pairing", Value::Null)
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["slot"].as_str().unwrap().to_owned()
}

/// Connects to `slot`, or returns the HTTP status that refused the upgrade.
async fn join(address: SocketAddr, slot: &str) -> Result<Socket, StatusCode> {
    let url = format!("ws://{address}/api/v1/pairing/{slot}");
    match tokio_tungstenite::connect_async(url).await {
        Ok((socket, _)) => Ok(socket),
        Err(WsError::Http(response)) => Err(response.status()),
        Err(other) => panic!("{other}"),
    }
}

async fn host(address: SocketAddr, slot: &str, token: &str) -> Socket {
    let mut socket = join(address, slot).await.unwrap();
    send(&mut socket, json!({ "type": "host", "token": token })).await;
    socket
}

async fn guest(address: SocketAddr, slot: &str) -> Socket {
    let mut socket = join(address, slot).await.unwrap();
    send(&mut socket, json!({ "type": "guest" })).await;
    socket
}

async fn data(socket: &mut Socket, bytes: &[u8]) {
    let frame = json!({ "type": "data", "data": BASE64URL_NOPAD.encode(bytes) });
    send(socket, frame).await;
}

async fn received(socket: &mut Socket) -> Vec<u8> {
    let frame = next(socket).await;
    assert_eq!(frame["type"], "data", "{frame}");
    BASE64URL_NOPAD
        .decode(frame["data"].as_str().unwrap().as_bytes())
        .unwrap()
}

async fn closed_with(socket: &mut Socket) -> Option<CloseCode> {
    let code = tokio::time::timeout(Duration::from_secs(2), close_code(socket)).await;
    code.expect("closed within 2 seconds")
}

/// The relay says the pairing ended for `reason`, then closes normally.
async fn ends(socket: &mut Socket, reason: &str) {
    assert_eq!(
        next(socket).await,
        json!({ "type": "end", "reason": reason })
    );
    assert_eq!(closed_with(socket).await, Some(CloseCode::Normal));
}

#[tokio::test]
async fn two_devices_exchange_frames_through_a_slot() {
    let (server, _, address) = relay().await;
    let ana = server.new_member().create().await;
    let (status, opened) = server
        .act(&ana, Method::POST, "/pairing", Value::Null)
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let slot = opened["slot"].as_str().unwrap();
    assert!(
        slot.len() == 8 && slot.parse::<partycast_identity::PairingSlot>().is_ok(),
        "{slot}"
    );
    let lifetime = opened["expiresAt"].as_i64().unwrap() - partycast_server::db::unix_time();
    assert!((599..=600).contains(&lifetime), "{lifetime}");
    let mut laptop = host(address, slot, &ana.token).await;
    let mut phone = guest(address, &slot.to_ascii_lowercase()).await;
    assert_eq!(next(&mut laptop).await, json!({ "type": "peer" }));
    data(&mut phone, b"commit").await;
    assert_eq!(received(&mut laptop).await, b"commit");
    data(&mut laptop, b"offer").await;
    assert_eq!(received(&mut phone).await, b"offer");
}

#[tokio::test]
async fn a_guest_may_arrive_and_speak_before_the_host() {
    let (server, _, address) = relay().await;
    let ana = server.new_member().create().await;
    let slot = open_slot(&server, &ana).await;
    let mut phone = guest(address, &slot).await;
    data(&mut phone, b"early").await;
    let mut laptop = host(address, &slot, &ana.token).await;
    assert_eq!(next(&mut laptop).await["type"], "peer");
    assert_eq!(received(&mut laptop).await, b"early");
}

#[tokio::test]
async fn a_second_guest_or_host_is_turned_away() {
    let (server, _, address) = relay().await;
    let ana = server.new_member_with_device(Role::Member).await;
    let phone = server.link_device(&ana).await;
    let slot = open_slot(&server, &ana.client).await;
    let mut laptop = host(address, &slot, &ana.client.token).await;
    let mut first = guest(address, &slot).await;
    let mut second = guest(address, &slot).await;
    assert_eq!(
        closed_with(&mut second).await,
        Some(CloseCode::from(pairing_close::TAKEN))
    );
    let mut other_host = host(address, &slot, &phone.client.token).await;
    let code = closed_with(&mut other_host).await;
    assert_eq!(code, Some(CloseCode::from(pairing_close::TAKEN)));
    assert_eq!(next(&mut laptop).await["type"], "peer");
    data(&mut first, b"still here").await;
    assert_eq!(received(&mut laptop).await, b"still here");
}

#[tokio::test]
async fn the_host_needs_a_session_of_the_member_who_opened_the_slot() {
    let (server, _, address) = relay().await;
    let ana = server.new_member_with_device(Role::Member).await;
    let bia = server.new_member().create().await;
    let slot = open_slot(&server, &ana.client).await;
    for token in [bia.token.as_str(), "not-a-token"] {
        let mut stranger = host(address, &slot, token).await;
        let code = closed_with(&mut stranger).await;
        assert_eq!(code, Some(CloseCode::from(pairing_close::UNAUTHORIZED)));
    }
    let phone = server.link_device(&ana).await;
    let mut other_device = host(address, &slot, &phone.client.token).await;
    let mut guest = guest(address, &slot).await;
    assert_eq!(next(&mut other_device).await["type"], "peer");
    data(&mut other_device, b"hello").await;
    assert_eq!(received(&mut guest).await, b"hello");
}

#[tokio::test]
async fn the_first_frame_says_which_side() {
    let (server, _, address) = relay().await;
    let ana = server.new_member().create().await;
    let slot = open_slot(&server, &ana).await;
    let mut confused = join(address, &slot).await.unwrap();
    data(&mut confused, b"too soon").await;
    let code = closed_with(&mut confused).await;
    assert_eq!(code, Some(CloseCode::from(pairing_close::PROTOCOL)));
    let mut laptop = host(address, &slot, &ana.token).await;
    let _guest = guest(address, &slot).await;
    assert_eq!(
        next(&mut laptop).await["type"],
        "peer",
        "the slot is still open"
    );
}

#[tokio::test]
async fn when_one_side_leaves_the_other_hears_and_the_slot_closes() {
    let (server, _, address) = relay().await;
    let ana = server.new_member().create().await;
    let slot = open_slot(&server, &ana).await;
    let mut laptop = host(address, &slot, &ana.token).await;
    let mut phone = guest(address, &slot).await;
    assert_eq!(next(&mut laptop).await["type"], "peer");
    phone.close(None).await.unwrap();
    ends(&mut laptop, "peerLeft").await;
    assert_eq!(
        join(address, &slot).await.err(),
        Some(StatusCode::NOT_FOUND)
    );
}

#[tokio::test]
async fn a_slot_ends_ten_minutes_after_it_opened() {
    let (server, clock, address) = relay().await;
    let ana = server.new_member().create().await;
    let slot = open_slot(&server, &ana).await;
    let mut laptop = host(address, &slot, &ana.token).await;
    let mut phone = guest(address, &slot).await;
    assert_eq!(next(&mut laptop).await["type"], "peer");
    clock.advance(LIFETIME);
    server.state.relay().sweep();
    ends(&mut laptop, "expired").await;
    ends(&mut phone, "expired").await;
    assert_eq!(
        join(address, &slot).await.err(),
        Some(StatusCode::NOT_FOUND)
    );
}

#[tokio::test]
async fn opening_another_slot_ends_the_members_first() {
    let (server, _, address) = relay().await;
    let ana = server.new_member().create().await;
    let first = open_slot(&server, &ana).await;
    let mut laptop = host(address, &first, &ana.token).await;
    let _phone = guest(address, &first).await;
    assert_eq!(next(&mut laptop).await["type"], "peer");
    let second = open_slot(&server, &ana).await;
    ends(&mut laptop, "expired").await;
    assert_ne!(first, second);
    assert!(join(address, &second).await.is_ok());
}

/// Opens a slot with a host and a guest that met.
async fn paired(server: &Server, address: SocketAddr) -> (Socket, Socket) {
    let ana = server.new_member().create().await;
    let slot = open_slot(server, &ana).await;
    let mut laptop = host(address, &slot, &ana.token).await;
    let phone = guest(address, &slot).await;
    assert_eq!(next(&mut laptop).await["type"], "peer");
    (laptop, phone)
}

/// Joining §6: what a side sent before it left is forwarded ahead of `end`.
#[tokio::test]
async fn a_frame_sent_just_before_leaving_still_arrives() {
    let (server, _, address) = relay().await;
    let (mut laptop, mut phone) = paired(&server, address).await;
    data(&mut laptop, b"done").await;
    laptop.close(None).await.unwrap();
    assert_eq!(received(&mut phone).await, b"done");
    ends(&mut phone, "peerLeft").await;
}

#[tokio::test]
async fn a_frame_over_256_kib_ends_the_pairing() {
    let (server, _, address) = relay().await;
    let (mut laptop, mut phone) = paired(&server, address).await;
    data(&mut laptop, &vec![1; 256 * KIB]).await;
    assert_eq!(received(&mut phone).await.len(), 256 * KIB);
    data(&mut laptop, &vec![1; 256 * KIB + 1]).await;
    ends(&mut laptop, "tooLarge").await;
    ends(&mut phone, "tooLarge").await;
}

#[tokio::test]
async fn a_65th_frame_in_one_direction_ends_the_pairing() {
    let (server, _, address) = relay().await;
    let (mut laptop, mut phone) = paired(&server, address).await;
    for _ in 0..64 {
        data(&mut phone, b"x").await;
        assert_eq!(received(&mut laptop).await, b"x");
    }
    data(&mut laptop, b"the other way still has room").await;
    assert_eq!(received(&mut phone).await.len(), 28);
    data(&mut phone, b"x").await;
    ends(&mut phone, "tooLarge").await;
    ends(&mut laptop, "tooLarge").await;
}

#[tokio::test]
async fn more_than_2_mib_in_all_ends_the_pairing() {
    let (server, _, address) = relay().await;
    let (mut laptop, mut phone) = paired(&server, address).await;
    for _ in 0..4 {
        data(&mut laptop, &vec![1; 256 * KIB]).await;
        assert_eq!(received(&mut phone).await.len(), 256 * KIB);
        data(&mut phone, &vec![2; 256 * KIB]).await;
        assert_eq!(received(&mut laptop).await.len(), 256 * KIB);
    }
    data(&mut phone, b"x").await;
    ends(&mut phone, "tooLarge").await;
    ends(&mut laptop, "tooLarge").await;
}

#[tokio::test]
async fn unknown_slots_are_not_found_and_guesses_are_limited() {
    let (server, _, address) = relay().await;
    let ana = server.new_member().create().await;
    let slot = open_slot(&server, &ana).await;
    // A burst of 10, then one more every 6 seconds; a slow test run earns a few more.
    let mut guesses = 0;
    while join(address, &format!("{guesses:0>8}")).await.err() == Some(StatusCode::NOT_FOUND) {
        guesses += 1;
        assert!(guesses < 100, "never limited");
    }
    assert!(guesses >= 10, "only {guesses} guesses were answered");
    // The limit holds for a slot that exists too.
    let limited = join(address, &slot).await;
    assert_eq!(limited.err(), Some(StatusCode::TOO_MANY_REQUESTS));
}

#[tokio::test]
async fn opening_a_slot_needs_a_session() {
    let (server, _, _) = relay().await;
    let refused = server
        .call(Method::POST, "/pairing", None, Value::Null)
        .await;
    assert_eq!(
        error(refused),
        expected(StatusCode::UNAUTHORIZED, "unauthorized")
    );
}
