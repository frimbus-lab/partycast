//! The LiveKit media server: either run by `partycast-server` or external.

use std::fmt::Write as _;
use std::path::Path;

use tokio::process::Command;
use tokio::task::JoinHandle;

use crate::config::{LiveKitConfig, ManagedLiveKit, Secret};
use crate::keys;
use crate::supervisor::{Backoff, supervise};

/// API key `partycast-server` uses with a LiveKit server it manages.
const MANAGED_API_KEY: &str = "partycast";

/// How to reach LiveKit from this server.
#[derive(Debug, Clone)]
pub struct LiveKit {
    /// Base URL of LiveKit's HTTP and signaling endpoint, e.g. `http://127.0.0.1:7880`.
    pub url: String,
    pub api_key: String,
    pub api_secret: Secret,
}

/// Resolves the LiveKit endpoint, starting a supervised `livekit-server` in
/// managed mode. Abort the returned task to stop it.
///
/// # Errors
/// Fails if the managed API secret cannot be read or created.
pub fn start(
    config: &LiveKitConfig,
    data_dir: &Path,
) -> anyhow::Result<(LiveKit, Option<JoinHandle<()>>)> {
    match config {
        LiveKitConfig::External(external) => Ok((
            LiveKit {
                url: external.url.trim_end_matches('/').to_owned(),
                api_key: external.api_key.clone(),
                api_secret: external.api_secret.clone(),
            },
            None,
        )),
        LiveKitConfig::Managed(managed) => {
            let livekit = LiveKit {
                url: format!("http://127.0.0.1:{}", managed.signaling_port),
                api_key: MANAGED_API_KEY.to_owned(),
                api_secret: Secret::new(keys::livekit_secret(data_dir)?),
            };
            let body = managed_config(managed, &livekit);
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
            Ok((livekit, Some(task)))
        }
    }
}

/// `livekit-server` configuration: signaling on loopback only, media on the
/// public ports, and the embedded TURN relay.
fn managed_config(managed: &ManagedLiveKit, livekit: &LiveKit) -> String {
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
        "turn:\n  enabled: true\n  udp_port: {turn}\nkeys:\n  {key}: {secret}\n",
        turn = managed.turn_udp_port,
        key = livekit.api_key,
        secret = livekit.api_secret.expose(),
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
        let livekit = LiveKit {
            url: "http://127.0.0.1:7880".into(),
            api_key: "partycast".into(),
            api_secret: Secret::new("s3cret".into()),
        };
        let yaml = managed_config(&managed, &livekit);
        assert!(yaml.contains("bind_addresses: [\"127.0.0.1\"]"));
        assert!(yaml.contains("use_external_ip: true"));
        assert!(yaml.contains("udp_port: 3478"));
        assert!(yaml.ends_with("keys:\n  partycast: s3cret\n"));
    }
}
