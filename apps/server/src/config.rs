use std::fmt;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};

use anyhow::Context;
use axum::http::Uri;
use figment::Figment;
use figment::providers::{Env, Format, Toml};
use partycast_identity::Origin;
use partycast_protocol::AccessMode;
use serde::{Deserialize, Deserializer};

pub use crate::attachments::AttachmentsConfig;
pub use crate::backup::BackupConfig;
use crate::client_ip::{AddressSet, ClientIpPolicy};
use crate::media::{MediaConfig, MediaFeatures};
use crate::tls::TlsConfig;

/// Server configuration: an optional TOML file, overridden by `PARTYCAST_*`
/// environment variables (`PARTYCAST_SERVER_NAME` sets `server_name`; `__`
/// separates nested keys).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    /// Address to bind for plain HTTP. Defaults to loopback: expose the
    /// server through `[tls]` or a reverse proxy, never directly.
    #[serde(default = "default_listen")]
    pub listen: SocketAddr,
    /// The address members reach the server at, such as
    /// `https://amigos.example.com`. Sign-in proofs and invitation links are
    /// bound to it, so changing it invalidates every invitation.
    #[serde(deserialize_with = "deserialize_origin")]
    pub origin: Origin,
    /// Holds the server key, the database and, later, files
    /// (`docs/spec/data.md`).
    pub data_dir: PathBuf,
    /// Scheduled backups.
    #[serde(default)]
    pub backup: BackupConfig,
    /// The server's own HTTPS listener, with a certificate from an ACME CA.
    /// Absent: plain HTTP on `listen` only, for a reverse proxy.
    #[serde(default)]
    pub tls: Option<TlsConfig>,
    /// Community name shown to people joining.
    pub server_name: String,
    /// Which media features the server offers. All off by default: chat only.
    #[serde(default)]
    pub media: MediaConfig,
    /// The LiveKit for media. Read, and required, only when a media feature
    /// is on; a chat-only server ignores it.
    #[serde(default)]
    pub livekit: Unparsed,
    /// How new members may join.
    #[serde(default = "default_access")]
    pub access: Vec<AccessMode>,
    /// Header a reverse proxy puts the client's address in, for rate limits:
    /// `X-Forwarded-For`, or a CDN's header such as `CF-Connecting-IP`.
    /// Absent: the connecting address, which behind a proxy is the proxy's,
    /// so everyone would share one limit. See [`crate::client_ip`].
    #[serde(default)]
    pub client_ip_header: Option<String>,
    /// Peers whose forwarding headers are believed: the reverse proxies in
    /// front of this server. Defaults to loopback and private networks.
    #[serde(default = "AddressSet::private")]
    pub trusted_proxies: AddressSet,
    /// For a `client_ip_header` other than `X-Forwarded-For`, which only
    /// some sender can be trusted to write: the addresses that may hand a
    /// request to the trusted proxies with it, such as `cloudflare`. From any
    /// other address the header is ignored. Required for such a header.
    #[serde(default)]
    pub client_ip_header_sources: Option<AddressSet>,
    /// Where the download buttons on invitation landing pages lead, as an
    /// `https://` URL. Absent: the project's GitHub Releases.
    #[serde(default)]
    pub download_url: Option<String>,
    /// Whether to check GitHub Releases for a newer version at start and
    /// daily. The request carries only a `User-Agent` naming this version.
    #[serde(default = "default_update_check")]
    pub update_check: bool,
    /// Limits for files sent with messages (ADR 0025).
    #[serde(default)]
    pub attachments: AttachmentsConfig,
}

/// Where the LiveKit media server comes from. Clients always reach its signaling
/// through this server's `/rtc` path, so a host needs one hostname either way.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum LiveKitConfig {
    /// `partycast-server` runs `livekit-server` itself and restarts it if it exits.
    Managed(ManagedLiveKit),
    /// An existing LiveKit deployment.
    External(ExternalLiveKit),
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManagedLiveKit {
    /// Path or name of the `livekit-server` executable.
    #[serde(default = "default_livekit_binary")]
    pub binary: PathBuf,
    /// LiveKit's HTTP and signaling port. It binds to loopback; clients reach it
    /// through this server.
    #[serde(default = "default_signaling_port")]
    pub signaling_port: u16,
    /// ICE over TCP fallback; must be reachable from the internet.
    #[serde(default = "default_rtc_tcp_port")]
    pub rtc_tcp_port: u16,
    /// WebRTC media; must be reachable from the internet.
    #[serde(default = "default_rtc_udp_port")]
    pub rtc_udp_port: u16,
    /// Embedded TURN relay for restrictive networks; must be reachable from the internet.
    #[serde(default = "default_turn_udp_port")]
    pub turn_udp_port: u16,
    /// Public IP address to advertise for media. Discovered through STUN when absent.
    #[serde(default)]
    pub node_ip: Option<IpAddr>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExternalLiveKit {
    /// Base URL this server proxies signaling to and calls the API on, e.g. `http://livekit:7880`.
    pub url: String,
    /// This server's own key. Give every server that shares one LiveKit its
    /// own key.
    pub api_key: String,
    pub api_secret: Secret,
    /// The key LiveKit signs webhooks with (its `webhook.api_key`), when it
    /// is not `api_key`: LiveKit signs every webhook with one key, so servers
    /// sharing a LiveKit share this one. Set both or neither.
    #[serde(default)]
    pub webhook_api_key: Option<String>,
    #[serde(default)]
    pub webhook_api_secret: Option<Secret>,
}

impl ExternalLiveKit {
    fn validate(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            self.url
                .parse::<Uri>()
                .is_ok_and(|uri| uri.scheme_str() == Some("http")),
            "livekit.url `{}` is not an http:// URL",
            self.url
        );
        anyhow::ensure!(
            self.webhook_api_key.is_some() == self.webhook_api_secret.is_some(),
            "set both livekit.webhook_api_key and livekit.webhook_api_secret, or neither"
        );
        check_key(
            "livekit.api_key",
            "livekit.api_secret",
            &self.api_key,
            &self.api_secret,
        )?;
        if let (Some(key), Some(secret)) = (&self.webhook_api_key, &self.webhook_api_secret) {
            check_key(
                "livekit.webhook_api_key",
                "livekit.webhook_api_secret",
                key,
                secret,
            )?;
        }
        Ok(())
    }
}

/// Shortest LiveKit secret accepted. Anyone holding the webhook secret can
/// post webhooks to the public `/livekit/webhook`, so a short or empty one,
/// such as an unset variable, must stop the server.
pub const MIN_SECRET_BYTES: usize = 32;

/// Why `secret` cannot sign LiveKit tokens, if it cannot. HS256 pads a key
/// with zero bytes, so NUL bytes would count toward the length without
/// making the secret any harder to guess: 31 of them after `a` is the key
/// `a`. A configuration file can write one (`"\u0000"`).
pub fn secret_problem(secret: &str) -> Option<String> {
    if secret.len() < MIN_SECRET_BYTES {
        Some(format!("is shorter than {MIN_SECRET_BYTES} bytes"))
    } else if secret.contains('\0') {
        Some("contains a NUL character".to_owned())
    } else {
        None
    }
}

fn check_key(key_name: &str, secret_name: &str, key: &str, secret: &Secret) -> anyhow::Result<()> {
    anyhow::ensure!(!key.trim().is_empty(), "{key_name} is empty");
    if let Some(problem) = secret_problem(secret.expose()) {
        anyhow::bail!("{secret_name} {problem}");
    }
    Ok(())
}

/// A configuration section kept as written until it is needed, so that a
/// section a server does not use is never checked. Never shown in `Debug`
/// output, since it may hold secrets.
#[derive(Clone, Default, Deserialize)]
#[serde(transparent)]
pub struct Unparsed(Option<figment::value::Value>);

impl Unparsed {
    pub fn is_present(&self) -> bool {
        self.0.is_some()
    }

    fn parse<T: serde::de::DeserializeOwned>(&self) -> anyhow::Result<Option<T>> {
        self.0
            .as_ref()
            .map(figment::value::Value::deserialize)
            .transpose()
            .map_err(anyhow::Error::from)
    }
}

impl fmt::Debug for Unparsed {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(if self.is_present() {
            "Unparsed(<redacted>)"
        } else {
            "None"
        })
    }
}

/// A configuration value that never appears in `Debug` output or logs.
#[derive(Clone, Deserialize)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: String) -> Self {
        Self(value)
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(<redacted>)")
    }
}

fn deserialize_origin<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Origin, D::Error> {
    let text = String::deserialize(deserializer)?;
    text.parse().map_err(|_| {
        serde::de::Error::custom(format!(
            "`{text}` is not an origin like https://amigos.example.com \
             (lowercase, no path or trailing slash; http only for localhost)"
        ))
    })
}

/// An absolute `https` URL with a host. The landing page escapes it.
fn is_download_url(url: &str) -> bool {
    url.parse::<Uri>().is_ok_and(|uri| {
        uri.scheme_str() == Some("https") && uri.host().is_some_and(|host| !host.is_empty())
    })
}

fn default_livekit_binary() -> PathBuf {
    PathBuf::from("livekit-server")
}

const fn default_signaling_port() -> u16 {
    7880
}

const fn default_rtc_tcp_port() -> u16 {
    7881
}

const fn default_rtc_udp_port() -> u16 {
    7882
}

const fn default_turn_udp_port() -> u16 {
    3478
}

fn default_listen() -> SocketAddr {
    SocketAddr::from((Ipv4Addr::LOCALHOST, 8480))
}

const fn default_update_check() -> bool {
    true
}

fn default_access() -> Vec<AccessMode> {
    vec![AccessMode::Invite]
}

/// The part of the configuration the data commands (`export`, `import`,
/// `backup`) need. Other keys are ignored, so `import` runs in a fresh
/// container without the server's `origin` or `server_name`.
#[derive(Debug, Clone, Deserialize)]
pub struct Storage {
    pub data_dir: PathBuf,
    #[serde(default)]
    pub backup: BackupConfig,
}

impl Storage {
    /// Reads `path` (if given), then applies environment overrides.
    ///
    /// # Errors
    /// Fails when the file is unreadable, or `data_dir` or `backup` is
    /// absent or invalid.
    pub fn load(path: Option<&Path>) -> anyhow::Result<Self> {
        sources(path).extract().context("invalid configuration")
    }
}

/// The file at `path`, if given, overridden by `PARTYCAST_*` variables.
fn sources(path: Option<&Path>) -> Figment {
    let mut figment = Figment::new();
    if let Some(path) = path {
        figment = figment.merge(Toml::file_exact(path));
    }
    // `PARTYCAST_CONFIG` names the file itself and is read by the CLI; the
    // backup passphrase is a secret read only where it is needed.
    let env = Env::prefixed("PARTYCAST_").split("__").ignore(&[
        "config",
        "backup_passphrase",
        "backup_passphrase_file",
    ]);
    figment.merge(env)
}

impl Config {
    /// Reads `path` (if given), then applies environment overrides.
    ///
    /// # Errors
    /// Fails when the file is missing or unreadable, a key is unknown, or a
    /// required value (`origin`, `data_dir`, `server_name`) is absent or invalid.
    pub fn load(path: Option<&Path>) -> anyhow::Result<Self> {
        let config: Self = sources(path).extract().context("invalid configuration")?;
        ClientIpPolicy::new(&config)?;
        if let Some(url) = &config.download_url {
            anyhow::ensure!(
                is_download_url(url),
                "download_url `{url}` is not an https:// URL"
            );
        }
        config.livekit()?;
        if let Some(tls) = &config.tls {
            tls.validate(&config.origin)?;
        }
        config.attachments.validate()?;
        anyhow::ensure!(
            !config.access.contains(&AccessMode::Open),
            "access lists `open`, which this server does not offer: anyone could join as a full \
             member with no approval. Use `request`, where people join as new members who wait \
             for approval in the welcome channel"
        );
        Ok(config)
    }

    /// The media features to offer. [`Config::load`] has validated them.
    pub fn features(&self) -> MediaFeatures {
        self.media.features().unwrap_or_default()
    }

    /// The LiveKit to use: `None` for a chat-only server, which reads
    /// nothing of `[livekit]`.
    ///
    /// # Errors
    /// Fails when a media feature is on and `[livekit]` is missing or
    /// invalid, or the media switches contradict each other.
    pub fn livekit(&self) -> anyhow::Result<Option<LiveKitConfig>> {
        if !self.media.features()?.voice {
            return Ok(None);
        }
        let livekit = (self.livekit.parse::<LiveKitConfig>())
            .context("invalid [livekit] section")?
            .context("media.voice is on, which needs a [livekit] section")?;
        if let LiveKitConfig::External(external) = &livekit {
            external.validate()?;
        }
        Ok(Some(livekit))
    }
}

#[cfg(test)]
mod tests;
