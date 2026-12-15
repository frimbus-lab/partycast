use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;
use crate::ports::MemoryRegistryStore;

fn network() -> Network {
    let registry = Registry::open(Arc::new(MemoryRegistryStore::default())).unwrap();
    Network::new(Arc::new(registry))
}

#[test]
fn an_endpoint_is_the_host_and_port_of_its_origin() {
    let cases = [
        (
            "https://amigos.example.com",
            true,
            "amigos.example.com",
            443,
        ),
        (
            "https://amigos.example.com:8443",
            true,
            "amigos.example.com",
            8443,
        ),
        ("http://127.0.0.1:8480", false, "127.0.0.1", 8480),
        ("http://localhost", false, "localhost", 80),
        ("http://[::1]", false, "::1", 80),
        ("https://[::1]:9", true, "::1", 9),
    ];
    for (origin, secure, host, port) in cases {
        let origin: Origin = origin.parse().unwrap();
        let endpoint = Endpoint::of(&origin);
        assert_eq!(endpoint, Endpoint { secure, host, port }, "{origin}");
    }
}

/// The listener's first connection is the allowed one, which writes a mark:
/// a refused attempt would have queued an empty connection before it.
#[tokio::test]
async fn a_connection_to_an_origin_outside_the_registry_is_refused_before_it_is_made() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin: Origin = format!("http://{}", listener.local_addr().unwrap())
        .parse()
        .unwrap();
    let network = network();
    let refused = network.open(&origin).await;
    assert!(matches!(refused, Err(RequestError::NotAllowed(o)) if o == origin));

    let inspection = network.inspect(&origin);
    let mut allowed = network.open(&origin).await.unwrap();
    allowed.write_all(b"allowed").await.unwrap();
    let (mut first, _) = tokio::time::timeout(Duration::from_secs(10), listener.accept())
        .await
        .unwrap()
        .unwrap();
    let mut mark = [0_u8; 7];
    first.read_exact(&mut mark).await.unwrap();
    assert_eq!(&mark, b"allowed");

    drop(inspection);
    assert!(!network.allows(&origin));
    assert!(matches!(
        network.open(&origin).await,
        Err(RequestError::NotAllowed(_))
    ));
}

#[test]
fn an_inspection_allows_its_origin_until_every_guard_is_dropped() {
    let network = network();
    let origin: Origin = "https://amigos.example.com".parse().unwrap();
    let first = network.inspect(&origin);
    let second = network.inspect(&origin);
    drop(first);
    assert!(network.allows(&origin));
    drop(second);
    assert!(!network.allows(&origin));
}
