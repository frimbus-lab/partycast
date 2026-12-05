//! Live checks of a running server from this machine: its health endpoint
//! and the certificate its HTTPS listener serves.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use rustls::pki_types::ServerName;

use super::stun;
use crate::tls::x509::{self, Validity};

/// Checks that need a running server; tests use a fake.
pub trait Probes {
    /// Whether `/healthz` answers on the plain listener.
    fn healthy(&self, listen: SocketAddr) -> bool;
    /// The validity of the certificate served at `address` for `host`,
    /// verified against the system's CA certificates.
    ///
    /// # Errors
    /// Fails if nothing answers, the handshake fails or the certificate is
    /// not trusted for `host`.
    fn certificate(&self, address: SocketAddr, host: &str) -> anyhow::Result<Validity>;
    /// Waits before trying again.
    fn pause(&self, duration: Duration);
}

/// The real checks.
#[derive(Debug, Clone, Copy, Default)]
pub struct RealProbes;

impl Probes for RealProbes {
    fn healthy(&self, listen: SocketAddr) -> bool {
        crate::health::check(crate::health::probe_address(listen)).is_ok()
    }

    fn certificate(&self, address: SocketAddr, host: &str) -> anyhow::Result<Validity> {
        served_certificate(address, host)
    }

    fn pause(&self, duration: Duration) {
        std::thread::sleep(duration);
    }
}

/// An answer over HTTPS: the certificate's validity, the status code and
/// the body, up to 64 KiB.
#[derive(Debug, Clone)]
pub struct Answer {
    pub validity: Validity,
    pub status: u16,
    pub body: Vec<u8>,
}

/// Connects to `address` with `host` as the server name, completes a
/// verified TLS handshake, and reads the leaf certificate's validity.
///
/// # Errors
/// As [`Probes::certificate`].
pub fn served_certificate(address: SocketAddr, host: &str) -> anyhow::Result<Validity> {
    https_get(address, host, "/healthz").map(|answer| answer.validity)
}

/// `GET path` from `host` at `address` over verified TLS.
///
/// # Errors
/// Fails if nothing answers, the certificate is not trusted for `host`, or
/// the answer is not HTTP.
pub fn https_get(address: SocketAddr, host: &str, path: &str) -> anyhow::Result<Answer> {
    https_get_trusting(address, host, path, native_roots())
}

/// The system's CA certificates.
pub fn native_roots() -> rustls::RootCertStore {
    let mut roots = rustls::RootCertStore::empty();
    roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
    roots
}

/// As [`https_get`], trusting `roots`.
///
/// # Errors
/// As [`https_get`].
pub fn https_get_trusting(
    address: SocketAddr,
    host: &str,
    path: &str,
    roots: rustls::RootCertStore,
) -> anyhow::Result<Answer> {
    let name = ServerName::try_from(host.to_owned())?;
    let mut connection = rustls::ClientConnection::new(client_config(roots)?, name)?;
    let mut tcp = connect(address)?;
    let mut tls = rustls::Stream::new(&mut connection, &mut tcp);
    let request = format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    tls.write_all(request.as_bytes())
        .with_context(|| format!("no trusted certificate for {host} on {address}"))?;
    let mut answer = Vec::new();
    let _ = tls.take(64 * 1024).read_to_end(&mut answer);
    let leaf = connection
        .peer_certificates()
        .and_then(|chain| chain.first())
        .context("the server sent no certificate")?;
    let validity = x509::validity(leaf).context("the certificate cannot be read")?;
    let (status, body) = split_answer(&answer).context("the answer is not HTTP")?;
    Ok(Answer {
        validity,
        status,
        body,
    })
}

/// Asks a TURN server for its STUN Binding answer over verified TLS, as
/// LiveKit's `turn.tls_port` serves it, and returns the address it saw.
///
/// # Errors
/// Fails if nothing answers, the certificate is not trusted for `host`, or
/// no STUN answer comes back.
pub fn turn_over_tls(
    address: SocketAddr,
    host: &str,
    roots: rustls::RootCertStore,
) -> anyhow::Result<SocketAddr> {
    let name = ServerName::try_from(host.to_owned())?;
    let mut connection = rustls::ClientConnection::new(client_config(roots)?, name)?;
    let mut tcp = connect(address)?;
    let mut tls = rustls::Stream::new(&mut connection, &mut tcp);
    stun::ask_stream(&mut tls)
}

/// A TCP connection to `address` with five-second timeouts.
fn connect(address: SocketAddr) -> anyhow::Result<TcpStream> {
    let timeout = Duration::from_secs(5);
    let tcp = TcpStream::connect_timeout(&address, timeout)
        .with_context(|| format!("nothing answers on {address}"))?;
    tcp.set_read_timeout(Some(timeout))?;
    tcp.set_write_timeout(Some(timeout))?;
    Ok(tcp)
}

fn client_config(roots: rustls::RootCertStore) -> anyhow::Result<Arc<rustls::ClientConfig>> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(Arc::new(config))
}

/// The status code and body of an HTTP/1.1 answer; a chunked body is
/// returned as sent.
fn split_answer(answer: &[u8]) -> Option<(u16, Vec<u8>)> {
    let end = answer.windows(4).position(|window| window == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&answer[..end]).ok()?;
    let status = head.split_whitespace().nth(1)?.parse().ok()?;
    Some((status, answer[end + 4..].to_vec()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_an_answer() {
        let (status, body) =
            split_answer(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok").unwrap();
        assert_eq!((status, body.as_slice()), (200, b"ok".as_slice()));
        assert!(split_answer(b"HTTP/1.1 200 OK\r\n").is_none());
        assert!(split_answer(b"garbage\r\n\r\n").is_none());
    }
}
