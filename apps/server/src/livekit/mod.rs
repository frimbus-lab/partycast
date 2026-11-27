//! The LiveKit media server: either run by `partycast-server` or external.

pub mod auth;
pub mod jwt;
pub mod models;
pub mod rooms;

use std::fmt::Write as _;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::Path;

use tokio::process::Command;
use tokio::task::JoinHandle;

use crate::config::{ExternalLiveKit, LiveKitConfig, ManagedLiveKit, Secret};
use crate::keys;
use crate::supervisor::{Backoff, supervise};

/// API key `partycast-server` uses with a LiveKit server it manages.
const MANAGED_API_KEY: &str = "partycast";

/// Path LiveKit posts webhooks to on this server.
pub const WEBHOOK_PATH: &str = "/livekit/webhook";

/// How to reach LiveKit from this server.
#[derive(Debug, Clone)]
pub struct LiveKit {
    /// Base URL of LiveKit's HTTP and signaling endpoint, e.g. `http://127.0.0.1:7880`.
    pub url: String,
    /// This server's key: it signs access tokens and API calls.
    pub api: Credentials,
    /// The key LiveKit signs webhooks with.
    pub webhook: Credentials,
}

/// A LiveKit API key and its secret.
#[derive(Debug, Clone)]
pub struct Credentials {
    pub key: String,
    pub secret: Secret,
}

/// Resolves the LiveKit endpoint, starting a supervised `livekit-server` in
/// managed mode, which posts webhooks to this server at `listen`. Abort the
/// returned task to stop it.
///
/// # Errors
/// Fails if the managed API secret cannot be read or created.
pub fn start(
    config: &LiveKitConfig,
    data_dir: &Path,
    listen: SocketAddr,
) -> anyhow::Result<(LiveKit, Option<JoinHandle<()>>)> {
    match config {
        LiveKitConfig::External(external) => Ok((external_livekit(external), None)),
        LiveKitConfig::Managed(managed) => {
            let (livekit, task) = start_managed(managed, data_dir, listen)?;
            Ok((livekit, Some(task)))
        }
    }
}

/// Starts a supervised `livekit-server` that posts webhooks to `listen`.
fn start_managed(
    managed: &ManagedLiveKit,
    data_dir: &Path,
    listen: SocketAddr,
) -> anyhow::Result<(LiveKit, JoinHandle<()>)> {
    let api = Credentials {
        key: MANAGED_API_KEY.to_owned(),
        secret: Secret::new(keys::livekit_secret(data_dir)?),
    };
    let livekit = LiveKit {
        url: format!("http://127.0.0.1:{}", managed.signaling_port),
        webhook: api.clone(),
        api,
    };
    let body = managed_config(managed, &livekit, &webhook_url(listen));
    let binary = managed.binary.clone();
    let command = move || {
        let mut command = Command::new(&binary);
        // An environment variable rather than a file or argument keeps the
        // API secret off disk and out of process listings.
        command.env("LIVEKIT_CONFIG", &body);
        // The child needs no backup passphrase.
        command
            .env_remove(crate::archive::PASSPHRASE_ENV)
            .env_remove(crate::archive::PASSPHRASE_FILE_ENV);
        command
    };
    let task = supervise("livekit-server", command, Backoff::default());
    Ok((livekit, task))
}

/// An external LiveKit. Its webhooks are signed with this server's own key
/// unless the host names a separate webhook key.
fn external_livekit(external: &ExternalLiveKit) -> LiveKit {
    let api = Credentials {
        key: external.api_key.clone(),
        secret: external.api_secret.clone(),
    };
    let webhook = match (&external.webhook_api_key, &external.webhook_api_secret) {
        (Some(key), Some(secret)) => Credentials {
            key: key.clone(),
            secret: secret.clone(),
        },
        _ => api.clone(),
    };
    LiveKit {
        url: external.url.trim_end_matches('/').to_owned(),
        api,
        webhook,
    }
}

/// Where a LiveKit on this machine reaches the server listening on `listen`.
fn webhook_url(listen: SocketAddr) -> String {
    let ip = match listen.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => IpAddr::V4(Ipv4Addr::LOCALHOST),
        IpAddr::V6(ip) if ip.is_unspecified() => IpAddr::V6(Ipv6Addr::LOCALHOST),
        ip => ip,
    };
    format!(
        "http://{}{WEBHOOK_PATH}",
        SocketAddr::new(ip, listen.port())
    )
}

/// `livekit-server` configuration: signaling on loopback only, media on the
/// public ports, the embedded TURN relay, and webhooks to this server.
fn managed_config(managed: &ManagedLiveKit, livekit: &LiveKit, webhook_url: &str) -> String {
    let mut yaml = format!(
        "port: {signaling}\nbind_addresses: [\"127.0.0.1\"]\n\
         rtc:\n  tcp_port: {tcp}\n  udp_port: {udp}\n",
        signaling = managed.signaling_port,
        tcp = managed.rtc_tcp_port,
        udp = managed.rtc_udp_port,
    );
    match managed.node_ip {
        Some(ip) => writeln!(yaml, "  node_ip: \"{ip}\""),
        None => writeln!(yaml, "  use_external_ip: true"),
    }
    .expect("writing to a String cannot fail");
    write!(
        yaml,
        "turn:\n  enabled: true\n  udp_port: {turn}\nkeys:\n  {key}: {secret}\n\
         webhook:\n  api_key: {key}\n  urls: [\"{webhook_url}\"]\n",
        turn = managed.turn_udp_port,
        key = livekit.api.key,
        secret = livekit.api.secret.expose(),
    )
    .expect("writing to a String cannot fail");
    yaml
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_config_keeps_signaling_on_loopback() {
        let managed = ManagedLiveKit {
            binary: "livekit-server".into(),
            signaling_port: 7880,
            rtc_tcp_port: 7881,
            rtc_udp_port: 7882,
            turn_udp_port: 3478,
            node_ip: None,
        };
        let api = Credentials {
            key: "partycast".into(),
            secret: Secret::new("s3cret".into()),
        };
        let livekit = LiveKit {
            url: "http://127.0.0.1:7880".into(),
            webhook: api.clone(),
            api,
        };
        let url = webhook_url("0.0.0.0:8480".parse().unwrap());
        let yaml = managed_config(&managed, &livekit, &url);
        assert!(yaml.contains("bind_addresses: [\"127.0.0.1\"]"));
        assert!(yaml.contains("use_external_ip: true"));
        assert!(yaml.contains("udp_port: 3478"));
        assert!(yaml.ends_with(
            "keys:\n  partycast: s3cret\nwebhook:\n  api_key: partycast\n  \
             urls: [\"http://127.0.0.1:8480/livekit/webhook\"]\n"
        ));
    }

    #[test]
    fn webhooks_reach_the_listen_address_or_loopback() {
        let url = |listen: &str| webhook_url(listen.parse().unwrap());
        assert_eq!(url("[::]:1"), "http://[::1]:1/livekit/webhook");
        assert_eq!(url("10.0.0.2:8480"), "http://10.0.0.2:8480/livekit/webhook");
    }

    #[test]
    fn external_webhooks_use_the_api_key_unless_told_otherwise() {
        let mut external = ExternalLiveKit {
            url: "http://livekit:7880/".into(),
            api_key: "server-a".into(),
            api_secret: Secret::new("a".into()),
            webhook_api_key: None,
            webhook_api_secret: None,
        };
        let livekit = external_livekit(&external);
        assert_eq!(
            (livekit.url.as_str(), livekit.webhook.key.as_str()),
            ("http://livekit:7880", "server-a")
        );
        external.webhook_api_key = Some("webhooks".into());
        external.webhook_api_secret = Some(Secret::new("w".into()));
        let livekit = external_livekit(&external);
        assert_eq!(
            (livekit.api.key.as_str(), livekit.webhook.key.as_str()),
            ("server-a", "webhooks")
        );
    }
}
