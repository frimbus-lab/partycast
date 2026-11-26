use std::fmt;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};

use anyhow::Context;
use axum::http::{HeaderName, Uri};
use figment::Figment;
use figment::providers::{Env, Format, Toml};
use partycast_identity::Origin;
use partycast_protocol::AccessMode;
use serde::{Deserialize, Deserializer};

/// Server configuration: an optional TOML file, overridden by `PARTYCAST_*`
/// environment variables (`PARTYCAST_SERVER_NAME` sets `server_name`; `__`
/// separates nested keys).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    /// Address to bind. Defaults to loopback: expose the server through the
    /// built-in TLS listener (later phase) or a reverse proxy, never directly.
    #[serde(default = "default_listen")]
    pub listen: SocketAddr,
    /// The address members reach the server at, such as
    /// `https://amigos.example.com`. Sign-in proofs and invitation links are
    /// bound to it, so changing it invalidates every invitation.
    #[serde(deserialize_with = "deserialize_origin")]
    pub origin: Origin,
    /// Holds the server key and, later, the database and attachments.
    pub data_dir: PathBuf,
    /// Community name shown to people joining.
    pub server_name: String,
    /// Voice, video and screen sharing. Absent means the server offers chat only.
    #[serde(default)]
    pub livekit: Option<LiveKitConfig>,
    /// How new members may join.
    #[serde(default = "default_access")]
    pub access: Vec<AccessMode>,
    /// Header a reverse proxy puts the client's address in, such as
    /// `X-Real-IP` or `CF-Connecting-IP`; for `X-Forwarded-For` the last
    /// address is used. Absent: the connecting address, which behind a proxy
    /// is the proxy's, so rate limits would be shared by everyone. The header
    /// is trusted only from loopback and private addresses, where the proxy
    /// runs; from anywhere else it is ignored.
    #[serde(default)]
    pub client_ip_header: Option<String>,
    /// Where the download buttons on invitation landing pages lead, as an
    /// `https://` URL. Absent: the project's GitHub Releases.
    #[serde(default)]
    pub download_url: Option<String>,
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
    pub api_key: String,
    pub api_secret: Secret,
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

fn default_access() -> Vec<AccessMode> {
    vec![AccessMode::Invite]
}

impl Config {
    /// Reads `path` (if given), then applies environment overrides.
    ///
    /// # Errors
    /// Fails when the file is missing or unreadable, a key is unknown, or a
    /// required value (`origin`, `data_dir`, `server_name`) is absent or invalid.
    pub fn load(path: Option<&Path>) -> anyhow::Result<Self> {
        let mut figment = Figment::new();
        if let Some(path) = path {
            figment = figment.merge(Toml::file_exact(path));
        }
        // `PARTYCAST_CONFIG` names the file itself and is read by the CLI.
        let env = Env::prefixed("PARTYCAST_").split("__").ignore(&["config"]);
        let config: Self = figment
            .merge(env)
            .extract()
            .context("invalid configuration")?;
        if let Some(name) = &config.client_ip_header {
            HeaderName::from_bytes(name.as_bytes())
                .with_context(|| format!("client_ip_header `{name}` is not a header name"))?;
        }
        if let Some(url) = &config.download_url {
            anyhow::ensure!(
                is_download_url(url),
                "download_url `{url}` is not an https:// URL"
            );
        }
        Ok(config)
    }

    /// The parsed `client_ip_header`. [`Config::load`] has validated it.
    pub fn client_ip_header(&self) -> Option<HeaderName> {
        let name = self.client_ip_header.as_ref()?;
        HeaderName::from_bytes(name.as_bytes()).ok()
    }
}

#[cfg(test)]
#[allow(
    clippy::result_large_err,
    reason = "figment::Jail fixes the closure's error type"
)]
mod tests {
    use figment::Jail;

    use super::Config;

    #[test]
    fn environment_overrides_file_and_ignores_the_config_path() {
        Jail::expect_with(|jail| {
            jail.create_file(
                "partycast.toml",
                "origin = \"https://a.example\"\ndata_dir = \"data\"\nserver_name = \"File\"",
            )?;
            jail.set_env("PARTYCAST_CONFIG", "partycast.toml");
            jail.set_env("PARTYCAST_SERVER_NAME", "Env");
            let config =
                Config::load(Some("partycast.toml".as_ref())).map_err(|e| e.to_string())?;
            assert_eq!(config.server_name, "Env");
            Ok(())
        });
    }

    #[test]
    fn livekit_modes_parse_and_secrets_stay_out_of_debug_output() {
        Jail::expect_with(|jail| {
            jail.create_file(
                "partycast.toml",
                "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\n[livekit]\nmode = \"external\"\n\
                 url = \"http://livekit:7880\"\napi_key = \"k\"\napi_secret = \"hunter2\"",
            )?;
            let config =
                Config::load(Some("partycast.toml".as_ref())).map_err(|e| e.to_string())?;
            assert!(matches!(
                config.livekit,
                Some(super::LiveKitConfig::External(_))
            ));
            assert!(!format!("{config:?}").contains("hunter2"));
            jail.set_env("PARTYCAST_LIVEKIT__MODE", "managed");
            let config = Config::load(Some("partycast.toml".as_ref()));
            assert!(
                config.is_err(),
                "external-only keys are rejected in managed mode"
            );
            Ok(())
        });
    }

    #[test]
    fn download_url_must_be_https() {
        Jail::expect_with(|jail| {
            jail.create_file(
                "partycast.toml",
                "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"",
            )?;
            let load = || Config::load(Some("partycast.toml".as_ref()));
            assert_eq!(load().map_err(|e| e.to_string())?.download_url, None);
            jail.set_env("PARTYCAST_DOWNLOAD_URL", "https://example.com/partycast");
            let config = load().map_err(|e| e.to_string())?;
            assert_eq!(
                config.download_url.as_deref(),
                Some("https://example.com/partycast")
            );
            for bad in [
                "http://example.com",
                "javascript:alert(1)",
                "https://",
                "https://a b",
                "https:///no-host",
                "/releases",
                "github.com/frimbus-lab/partycast",
            ] {
                jail.set_env("PARTYCAST_DOWNLOAD_URL", bad);
                assert!(load().is_err(), "{bad}");
            }
            Ok(())
        });
    }

    #[test]
    fn unknown_keys_are_errors() {
        Jail::expect_with(|jail| {
            jail.create_file(
                "partycast.toml",
                "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\nlisten_port = 1",
            )?;
            assert!(Config::load(Some("partycast.toml".as_ref())).is_err());
            Ok(())
        });
    }
}
