//! `partycast-server healthcheck`, run as the container image runs it.

use std::net::SocketAddr;
use std::process::Output;
use std::time::{Duration, Instant};

use partycast_server::health;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use crate::common;

/// Runs the binary's `healthcheck` with the server's `listen` set to `listen`.
async fn healthcheck(listen: &str) -> Output {
    let dir = tempfile::tempdir().unwrap();
    tokio::process::Command::new(env!("CARGO_BIN_EXE_partycast-server"))
        .arg("healthcheck")
        .env("PARTYCAST_LISTEN", listen)
        .env("PARTYCAST_ORIGIN", common::ORIGIN)
        .env("PARTYCAST_DATA_DIR", dir.path())
        .env("PARTYCAST_SERVER_NAME", "Health")
        .output()
        .await
        .unwrap()
}

/// A listener that answers every connection with `response`, or never
/// answers when it is `None`.
async fn fake_server(response: Option<&'static [u8]>) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0_u8; 1024];
            let _ = stream.read(&mut request).await;
            match response {
                Some(response) => stream.write_all(response).await.unwrap(),
                None => tokio::time::sleep(Duration::from_secs(10)).await,
            }
        }
    });
    address
}

/// A loopback port with nothing listening on it.
fn closed_port() -> SocketAddr {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
}

#[tokio::test]
async fn exits_zero_when_the_server_is_healthy() {
    let server = common::Server::new();
    let address = common::realtime::listen(&server).await;
    // The image listens on every address and probes loopback.
    let listen = format!("0.0.0.0:{}", address.port());
    let output = healthcheck(&listen).await;
    assert!(output.status.success(), "{output:?}");
}

#[tokio::test]
async fn exits_one_when_nothing_listens() {
    let output = healthcheck(&closed_port().to_string()).await;
    assert_eq!(output.status.code(), Some(1), "{output:?}");
}

#[tokio::test]
async fn another_status_or_protocol_is_unhealthy() {
    let unavailable = fake_server(Some(b"HTTP/1.1 503 Service Unavailable\r\n\r\n")).await;
    let other = fake_server(Some(b"SSH-2.0-OpenSSH_9.6\r\n")).await;
    let closed = fake_server(Some(b"")).await;
    for address in [unavailable, other, closed] {
        let check = tokio::task::spawn_blocking(move || health::check(address));
        assert!(check.await.unwrap().is_err(), "{address}");
    }
}

#[tokio::test]
async fn a_silent_server_fails_within_the_timeout() {
    let address = fake_server(None).await;
    let started = Instant::now();
    let check = tokio::task::spawn_blocking(move || health::check(address));
    assert!(check.await.unwrap().is_err());
    let elapsed = started.elapsed();
    assert!(
        elapsed >= health::TIMEOUT && elapsed < health::TIMEOUT + Duration::from_secs(1),
        "{elapsed:?}"
    );
}

#[test]
fn a_closed_port_fails_at_once() {
    assert!(health::check(closed_port()).is_err());
}
