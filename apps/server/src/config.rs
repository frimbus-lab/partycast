use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};

use anyhow::Context;
use figment::Figment;
use figment::providers::{Env, Format, Toml};
use partycast_protocol::AccessMode;
use serde::Deserialize;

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
    /// Holds the server key and, later, the database and attachments.
    pub data_dir: PathBuf,
    /// Community name shown to people joining.
    pub server_name: String,
    /// Public LiveKit signaling URL advertised to clients, once media is set up.
    #[serde(default)]
    pub livekit_url: Option<String>,
    /// How new members may join.
    #[serde(default = "default_access")]
    pub access: Vec<AccessMode>,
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
    /// required value (`data_dir`, `server_name`) is absent.
    pub fn load(path: Option<&Path>) -> anyhow::Result<Self> {
        let mut figment = Figment::new();
        if let Some(path) = path {
            figment = figment.merge(Toml::file_exact(path));
        }
        // `PARTYCAST_CONFIG` names the file itself and is read by the CLI.
        let env = Env::prefixed("PARTYCAST_").split("__").ignore(&["config"]);
        figment
            .merge(env)
            .extract()
            .context("invalid configuration")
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
                "data_dir = \"data\"\nserver_name = \"File\"",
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
    fn unknown_keys_are_errors() {
        Jail::expect_with(|jail| {
            jail.create_file(
                "partycast.toml",
                "data_dir = \"d\"\nserver_name = \"n\"\nlisten_port = 1",
            )?;
            assert!(Config::load(Some("partycast.toml".as_ref())).is_err());
            Ok(())
        });
    }
}
