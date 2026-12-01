//! The server's own HTTPS listener, with a certificate from Let's Encrypt or
//! another ACME CA (ADR 0026). Configured by `[tls]`; without it the server
//! serves plain HTTP on `listen` only, for a reverse proxy in front.
//!
//! The plain listener keeps running beside the TLS one, on loopback by
//! default, for `healthcheck` and for a managed LiveKit's webhooks.

pub mod acme;
mod client;
pub mod listener;
pub mod store;
pub mod x509;

use std::net::{Ipv6Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::ensure;
use partycast_identity::Origin;
use serde::Deserialize;
use tokio::task::JoinHandle;

pub use listener::TlsListener;

/// `[tls]`: serve HTTPS directly, with a certificate from an ACME CA for
/// the origin's hostname.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TlsConfig {
    /// Where to listen for HTTPS. `[::]:443` by default, which on Linux
    /// also accepts IPv4.
    #[serde(default = "default_listen")]
    pub listen: SocketAddr,
    /// A contact address the CA may write to about the certificate.
    #[serde(default)]
    pub acme_email: Option<String>,
    /// The ACME directory. Let's Encrypt's production directory by default.
    #[serde(default = "default_directory")]
    pub acme_directory: String,
    /// A CA certificate (PEM) to trust for the directory as well as the
    /// system's, for a private ACME CA.
    #[serde(default)]
    pub acme_ca_file: Option<PathBuf>,
}

fn default_listen() -> SocketAddr {
    SocketAddr::from((Ipv6Addr::UNSPECIFIED, 443))
}

fn default_directory() -> String {
    acme::LETS_ENCRYPT.to_owned()
}

impl TlsConfig {
    /// Checks the section against the server's `origin`.
    ///
    /// # Errors
    /// Fails unless the origin is `https://` with a domain name on the
    /// default port, and the directory is an `https://` URL.
    pub fn validate(&self, origin: &Origin) -> anyhow::Result<()> {
        ensure!(
            host(origin).is_some(),
            "[tls] needs an origin like https://chat.example.com: an https:// domain name on \
             port 443, which is what the certificate is for, not `{origin}`"
        );
        ensure!(
            self.acme_directory.starts_with("https://"),
            "tls.acme_directory `{}` is not an https:// URL",
            self.acme_directory
        );
        if let Some(email) = &self.acme_email {
            ensure!(
                email.contains('@') && !email.contains(char::is_whitespace),
                "tls.acme_email `{email}` is not an email address"
            );
        }
        Ok(())
    }
}

/// The hostname a certificate is needed for: the origin's, when it is an
/// `https://` domain name on the default port.
pub fn host(origin: &Origin) -> Option<String> {
    let rest = origin.as_str().strip_prefix("https://")?;
    let valid = !rest.contains(':')
        && rest.contains('.')
        && rest.parse::<std::net::IpAddr>().is_err()
        && rest != "localhost";
    valid.then(|| rest.to_owned())
}

/// The TLS listener and the task keeping its certificate current.
#[derive(Debug)]
pub struct Tls {
    pub listener: TlsListener,
    pub renewal: JoinHandle<()>,
}

/// Binds `config.listen` and starts obtaining or renewing the certificate
/// for `origin`, kept in `data_dir`.
///
/// # Errors
/// Fails if the origin has no hostname or the address cannot be bound.
pub async fn start(config: &TlsConfig, origin: &Origin, data_dir: &Path) -> anyhow::Result<Tls> {
    let host = host(origin).ok_or_else(|| anyhow::anyhow!("[tls] needs an https:// origin"))?;
    let certificates = Arc::new(listener::Certificates::default());
    let server_config = listener::server_config(Arc::clone(&certificates))?;
    let listener = TlsListener::bind(config.listen, server_config).await?;
    let renewal = acme::spawn(acme::Acme {
        host,
        directory: config.acme_directory.clone(),
        email: config.acme_email.clone(),
        ca_file: config.acme_ca_file.clone(),
        store: store::Store::new(data_dir),
        certificates,
    });
    Ok(Tls { listener, renewal })
}

#[cfg(test)]
mod tests;
