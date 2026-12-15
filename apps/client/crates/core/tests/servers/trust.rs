use partycast_client_core::servers::{ConnectionState, JoinedServer, OfflineReason, SignInError};
use partycast_identity::Fingerprint;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::harness::{Device, TestServer, nickname, until, within};

/// A device joined a server, whose host then replaced its key: a new server,
/// with a new fingerprint, now answers at the same origin.
struct Changed {
    server: TestServer,
    device: Device,
    joined: JoinedServer,
    pinned: Fingerprint,
}

async fn changed_server() -> Changed {
    let mut server = TestServer::start().await;
    let device = Device::new();
    let joined = device.join(&server.invitation().await).await;
    let pinned = joined.fingerprint().clone();
    server.replace_key().await;
    Changed {
        server,
        device,
        joined,
        pinned,
    }
}

#[tokio::test]
async fn a_changed_fingerprint_is_refused() {
    let Changed {
        server,
        device,
        pinned,
        ..
    } = changed_server().await;

    let refused = within("signing in", device.servers.sign_in(&server.origin)).await;

    let Err(SignInError::FingerprintChanged {
        pinned: was,
        presented,
    }) = refused
    else {
        panic!("signing in to a changed server gave {refused:?}");
    };
    assert_eq!(was, pinned);
    assert_ne!(presented, pinned);
    let record = device.servers.registry().get(&server.origin).unwrap();
    assert_eq!(record.fingerprint, pinned);
}

/// The old session means nothing to the new server, and signing in again
/// meets the new fingerprint: the connection stops and says why.
#[tokio::test]
async fn a_connection_to_a_changed_server_goes_offline_and_says_why() {
    // The server must outlive the connection: binding it keeps it running.
    let Changed {
        server: _server,
        joined,
        ..
    } = changed_server().await;

    let realtime = joined.connect();

    let state = until(&realtime, "going offline", |state| {
        matches!(state, ConnectionState::Offline(_))
    })
    .await;
    assert!(matches!(
        state,
        ConnectionState::Offline(OfflineReason::SignInRefused(
            SignInError::FingerprintChanged { .. }
        ))
    ));
}

#[tokio::test]
async fn an_invitation_from_a_changed_server_does_not_pin_it_again() {
    let Changed { server, device, .. } = changed_server().await;
    let invitation = server.invitation().await;

    let refused = within("joining", device.servers.join(&invitation, &nickname())).await;

    assert!(
        matches!(refused, Err(SignInError::PinConflict { .. })),
        "{refused:?}"
    );
}

#[tokio::test]
async fn a_server_that_is_not_the_one_the_link_names_is_refused() {
    let server = TestServer::start().await;
    let other = TestServer::start().await;
    let code = server.invitation().await.code().to_owned();
    let fingerprint = other.invitation().await.fingerprint().clone();
    let link = format!("{}/i/{code}#{fingerprint}", server.origin);
    let device = Device::new();

    let refused = within(
        "joining",
        device.servers.join(&link.parse().unwrap(), &nickname()),
    )
    .await;

    assert!(
        matches!(refused, Err(SignInError::FingerprintMismatch { .. })),
        "{refused:?}"
    );
    assert_eq!(device.servers.registry().servers(), []);
}

/// The proxy accepts connections in order, so when a request of the test's
/// own is the first it accepted, the client opened none before it.
#[tokio::test]
async fn a_server_outside_the_registry_is_never_contacted() {
    let joined_server = TestServer::start().await;
    let stranger = TestServer::start().await;
    let device = Device::new();
    let invitation = joined_server.invitation().await;
    device.join(&invitation).await;

    let refused = within("signing in", device.servers.sign_in(&stranger.origin)).await;
    assert!(
        matches!(refused, Err(SignInError::NotJoined(_))),
        "{refused:?}"
    );

    let address = stranger.origin.as_str().trim_start_matches("http://");
    let mut probe = TcpStream::connect(address).await.unwrap();
    let request = format!(
        "GET /.well-known/partycast HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n"
    );
    probe.write_all(request.as_bytes()).await.unwrap();
    let mut answer = Vec::new();
    within("the probe's answer", probe.read_to_end(&mut answer))
        .await
        .unwrap();
    assert!(answer.starts_with(b"HTTP/1.1 200"));
    assert_eq!(stranger.accepted(), 1);
}
