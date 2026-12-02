//! What `setup` and `doctor` share: where a host install keeps things, the
//! host's network as seen from inside, its firewall, and the side effects
//! they may have, behind traits so that the logic is tested with fakes.

pub mod dns;
#[cfg(test)]
pub mod fake;
pub mod firewall;
pub mod host;
pub mod nat;
pub mod network;
pub mod probe;
pub mod stun;
#[cfg(test)]
pub mod test_support;

/// The service account `install.sh` creates and the service runs as.
pub const USER: &str = "partycast";
/// The systemd service's name.
pub const SERVICE: &str = "partycast-server";
/// The configuration file `setup` writes, read by default when no
/// `--config` or `PARTYCAST_CONFIG` is given.
pub const CONFIG_FILE: &str = "/etc/partycast/partycast.toml";
/// The data directory `install.sh` creates.
pub const DATA_DIR: &str = "/var/lib/partycast";
/// The backup passphrase `setup` generates.
pub const PASSPHRASE_FILE: &str = "/etc/partycast/backup-passphrase";
/// The systemd unit `setup` writes.
pub const UNIT_FILE: &str = "/etc/systemd/system/partycast-server.service";
/// Where `install.sh` puts `livekit-server`.
pub const LIVEKIT_BINARY: &str = "/usr/local/bin/livekit-server";
