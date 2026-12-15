use std::time::Duration;

use partycast_client_core::servers::SignInError;
use partycast_protocol::Role;

use crate::harness::{Device, TestServer, nickname, within};

#[tokio::test]
async fn joining_by_invitation_signs_in_and_pins_the_server() {
    let server = TestServer::start().await;
    let device = Device::new();
    let invitation = server.invitation().await;
    let name = nickname();

    let joined = within("joining", device.servers.join(&invitation, &name))
        .await
        .unwrap();

    assert_eq!(joined.member().nickname, name);
    assert!(!joined.awaiting_approval());
    let pinned = device.servers.registry().get(&server.origin).unwrap();
    assert_eq!(pinned.fingerprint, *invitation.fingerprint());
    assert_eq!(pinned.name, joined.name());
    let api = joined.api();
    let me = within("reading the member", api.me()).await.unwrap();
    assert_eq!(me.id, joined.member().id);
    let members = within("listing members", api.members()).await.unwrap();
    assert!(members.iter().any(|member| member.id == me.id));
    let channels = within("listing channels", api.channels()).await.unwrap();
    assert_ne!(channels.len(), 0);
}

#[tokio::test]
async fn a_second_sign_in_on_a_new_connection_reuses_the_membership() {
    let server = TestServer::start().await;
    let device = Device::new();
    let invitation = server.invitation().await;
    let joined = device.join(&invitation).await;

    let restarted = device.restarted();
    let again = within(
        "signing in again",
        restarted.servers.sign_in(&server.origin),
    )
    .await
    .unwrap();

    assert_eq!(again.member(), joined.member());
    let members = within("listing members", again.api().members())
        .await
        .unwrap();
    assert_eq!(members.len(), 1);
}

#[tokio::test]
async fn an_invitation_for_new_members_joins_them_awaiting_approval() {
    let server = TestServer::start().await;
    let device = Device::new();
    let invitation = server.invite(Role::NewMember, None, None).await;

    let joined = device.join(&invitation).await;

    assert!(joined.awaiting_approval());
}

#[tokio::test]
async fn an_expired_invitation_is_refused_with_its_error() {
    let server = TestServer::start().await;
    let device = Device::new();
    let invitation = server.invite(Role::Member, None, Some(1)).await;

    let refused = within("joining", device.servers.join(&invitation, &nickname())).await;

    assert!(
        matches!(refused, Err(SignInError::InvitationInvalid)),
        "{refused:?}"
    );
    assert_eq!(device.servers.registry().servers(), []);
}

#[tokio::test]
async fn a_used_invitation_is_refused_with_its_error() {
    let server = TestServer::start().await;
    let invitation = server.invite(Role::Member, Some(1), None).await;
    let first = Device::new();
    first.join(&invitation).await;

    let second = Device::new();
    let refused = within("joining", second.servers.join(&invitation, &nickname())).await;

    assert!(
        matches!(refused, Err(SignInError::InvitationInvalid)),
        "{refused:?}"
    );
}

#[tokio::test]
async fn a_taken_nickname_is_refused_with_its_error() {
    let server = TestServer::start().await;
    let invitation = server.invitation().await;
    let name = nickname();
    within("joining", Device::new().servers.join(&invitation, &name))
        .await
        .unwrap();

    let refused = within("joining", Device::new().servers.join(&invitation, &name)).await;

    assert!(
        matches!(refused, Err(SignInError::NicknameTaken)),
        "{refused:?}"
    );
}

/// The proxy counts connections, one per request: a call on a current
/// session makes one, and a call after signing in again makes four
/// (discovery, challenge, session, the call).
#[tokio::test]
async fn a_session_past_its_expiry_is_renewed_by_signing_in_again() {
    let server = TestServer::start().await;
    let device = Device::new();
    let invitation = server.invitation().await;
    let joined = device.join(&invitation).await;
    let api = joined.api();

    let before = server.accepted();
    within("a call", api.me()).await.unwrap();
    assert_eq!(server.accepted() - before, 1);

    device.clock.advance(Duration::from_hours(25));
    let before = server.accepted();
    within("a call after the session lapsed", api.me())
        .await
        .unwrap();
    assert_eq!(server.accepted() - before, 4);
}
