//! The one place the client core opens a connection (ADR 0008). Every HTTP
//! request and every WebSocket goes through [`Network::open`], which connects
//! only to an origin in the registry, or to one the person asked to inspect
//! before joining it, and refuses every other origin before any packet leaves.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Duration;

use partycast_identity::Origin;
use rustls::pki_types::ServerName;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;

use super::http::RequestError;
use super::link::authority;
use super::registry::Registry;

/// Time allowed to open a connection, TLS included. It only ends an attempt
/// that hangs, so it is not driven by the injected clock.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// A byte stream to a server: plain TCP to a loopback host, or TLS.
pub trait Io: AsyncRead + AsyncWrite + Unpin + Send {}

impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}

/// Opens connections, to allowed origins only. Clones share the allowlist.
#[derive(Debug, Clone)]
pub struct Network {
    registry: Arc<Registry>,
    inspecting: Arc<Mutex<HashMap<Origin, usize>>>,
    tls: Arc<OnceLock<Result<Arc<rustls::ClientConfig>, String>>>,
}

/// Allows one origin outside the registry while it lives: a server the
/// person asked to inspect before joining.
#[derive(Debug)]
pub struct Inspection {
    network: Network,
    origin: Origin,
}

impl Drop for Inspection {
    fn drop(&mut self) {
        let mut inspecting = self.network.inspecting();
        if let Some(count) = inspecting.get_mut(&self.origin) {
            *count -= 1;
            if *count == 0 {
                inspecting.remove(&self.origin);
            }
        }
    }
}

impl Network {
    pub fn new(registry: Arc<Registry>) -> Self {
        Self {
            registry,
            inspecting: Arc::default(),
            tls: Arc::default(),
        }
    }

    /// Allows `origin` until the returned guard is dropped.
    pub fn inspect(&self, origin: &Origin) -> Inspection {
        *self.inspecting().entry(origin.clone()).or_default() += 1;
        Inspection {
            network: self.clone(),
            origin: origin.clone(),
        }
    }

    /// Whether a connection to `origin` would be allowed now.
    pub fn allows(&self, origin: &Origin) -> bool {
        self.registry.contains(origin) || self.inspecting().contains_key(origin)
    }

    /// Opens a connection to `origin`: the only function in this crate that
    /// does.
    ///
    /// # Errors
    /// [`RequestError::NotAllowed`] for an origin outside the allowlist, and
    /// otherwise a failure to connect or to complete TLS in time.
    pub async fn open(&self, origin: &Origin) -> Result<Box<dyn Io>, RequestError> {
        if !self.allows(origin) {
            return Err(RequestError::NotAllowed(origin.clone()));
        }
        let endpoint = Endpoint::of(origin);
        let opened = tokio::time::timeout(CONNECT_TIMEOUT, self.connect(&endpoint)).await;
        opened.map_err(|_| RequestError::TimedOut)?
    }

    async fn connect(&self, endpoint: &Endpoint<'_>) -> Result<Box<dyn Io>, RequestError> {
        let tcp = TcpStream::connect((endpoint.host, endpoint.port))
            .await
            .map_err(RequestError::unreachable)?;
        // Small requests and frames: send each at once.
        tcp.set_nodelay(true).map_err(RequestError::unreachable)?;
        if !endpoint.secure {
            return Ok(Box::new(tcp));
        }
        let name = ServerName::try_from(endpoint.host.to_owned())
            .map_err(|error| RequestError::Tls(error.to_string()))?;
        let connector = tokio_rustls::TlsConnector::from(self.tls_config()?);
        let tls = connector
            .connect(name, tcp)
            .await
            .map_err(|error| RequestError::Tls(error.to_string()))?;
        Ok(Box::new(tls))
    }

    /// TLS with ring, trusting the system's CA certificates, built once.
    fn tls_config(&self) -> Result<Arc<rustls::ClientConfig>, RequestError> {
        let config = self.tls.get_or_init(|| {
            tls_config()
                .map(Arc::new)
                .map_err(|error| error.to_string())
        });
        config.clone().map_err(RequestError::Tls)
    }

    fn inspecting(&self) -> std::sync::MutexGuard<'_, HashMap<Origin, usize>> {
        self.inspecting
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

/// A client configuration for HTTP/1.1 over TLS 1.2 or 1.3. Certificates the
/// system store holds but rustls cannot parse are skipped, as browsers do.
fn tls_config() -> Result<rustls::ClientConfig, rustls::Error> {
    let mut roots = rustls::RootCertStore::empty();
    let native = rustls_native_certs::load_native_certs();
    let (_added, _ignored) = roots.add_parsable_certificates(native.certs);
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()?
        .with_root_certificates(roots)
        .with_no_client_auth();
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(config)
}

/// Where an origin's server listens.
#[derive(Debug, PartialEq, Eq)]
struct Endpoint<'a> {
    secure: bool,
    /// The host without IPv6 brackets.
    host: &'a str,
    port: u16,
}

impl<'a> Endpoint<'a> {
    fn of(origin: &'a Origin) -> Self {
        let secure = origin.as_str().starts_with("https://");
        let default = if secure { 443 } else { 80 };
        let authority = authority(origin);
        let (host, port) = match authority.rsplit_once(':') {
            Some((host, port)) if !port.ends_with(']') => (host, port.parse().ok()),
            _ => (authority, None),
        };
        let host = host.trim_start_matches('[').trim_end_matches(']');
        Self {
            secure,
            host,
            port: port.unwrap_or(default),
        }
    }
}

#[cfg(test)]
#[path = "net/tests.rs"]
mod tests;
