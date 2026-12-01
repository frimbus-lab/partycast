//! Local stand-ins for what `doctor` and `probe` talk to: a STUN server,
//! an HTTP server and an HTTPS server with its own CA.

use std::net::{SocketAddr, UdpSocket};
use std::sync::Arc;

use super::stun;
use crate::tls::listener::{Certificates, TlsListener, server_config};

/// A STUN server that answers Binding requests with the address they came
/// from, as LiveKit's TURN server does, and like it bound to every
/// interface: Windows lets another socket bind the wildcard address beside
/// one bound to loopback alone. Returns its loopback address.
pub(crate) fn stun_responder() -> SocketAddr {
    let socket = UdpSocket::bind("0.0.0.0:0").unwrap();
    let address = SocketAddr::from(([127, 0, 0, 1], socket.local_addr().unwrap().port()));
    std::thread::spawn(move || {
        let mut buffer = [0_u8; 512];
        while let Ok((read, from)) = socket.recv_from(&mut buffer) {
            if read >= 20 {
                let id: [u8; 12] = buffer[8..20].try_into().unwrap();
                let _ = socket.send_to(&stun::success(id, from), from);
            }
        }
    });
    address
}

/// An HTTP server on loopback that answers every request with `200 OK`.
pub(crate) async fn http_ok() -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let router = axum::Router::new().fallback(|| async { "OK" });
    tokio::spawn(async move { axum::serve(listener, router).await });
    address
}

/// An HTTPS server on loopback serving `router` for `host`, and the CA
/// that trusts it, also as PEM.
pub(crate) async fn https(
    router: axum::Router,
    host: &str,
) -> (SocketAddr, rustls::RootCertStore, String) {
    let key = rcgen::KeyPair::generate().unwrap();
    let params = rcgen::CertificateParams::new(vec![host.to_owned()]).unwrap();
    let certificate = params.self_signed(&key).unwrap();
    let stored =
        crate::tls::store::parse(certificate.pem().as_bytes(), key.serialize_pem().as_bytes())
            .unwrap();
    let certificates = Arc::new(Certificates::default());
    certificates.set_current(stored.key);
    let listener = TlsListener::bind(
        "127.0.0.1:0".parse().unwrap(),
        server_config(certificates).unwrap(),
    )
    .await
    .unwrap();
    let address = axum::serve::Listener::local_addr(&listener).unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await });
    let mut roots = rustls::RootCertStore::empty();
    roots.add(certificate.der().clone()).unwrap();
    (address, roots, certificate.pem())
}
