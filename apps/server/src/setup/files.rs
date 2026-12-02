//! The files `setup` writes: the configuration, the systemd unit and the
//! backup passphrase.

use std::fmt::Write as _;

use super::plan::{Plan, Tls};
use crate::hosting;

/// The configuration file for `plan`. It is checked with the server's own
/// loader before it is offered ([`check`]).
pub fn config(plan: &Plan) -> String {
    let mut toml = format!(
        "# Written by `partycast-server setup`. Every key: docs/hosting.md.\n\
         origin = {origin}\n\
         server_name = {name}\n\
         data_dir = {data}\n\
         listen = \"127.0.0.1:8480\"\n",
        origin = quote(&plan.origin()),
        name = quote(&plan.server_name),
        data = quote(hosting::DATA_DIR),
    );
    if let Tls::Proxy { cloudflare } = plan.tls {
        toml.push_str(proxy_keys(cloudflare));
    }
    if plan.backups {
        let _ = write!(
            toml,
            "\n[backup]\npassphrase_file = {}\n",
            quote(hosting::PASSPHRASE_FILE)
        );
    }
    if let Tls::Acme { email } = &plan.tls {
        toml.push_str("\n[tls]\n");
        if let Some(email) = email {
            let _ = writeln!(toml, "acme_email = {}", quote(email));
        }
    }
    if plan.voice {
        toml.push_str(&media_sections(plan));
    }
    toml
}

/// Who may report client addresses: a proxy on this machine, and
/// Cloudflare in front of it when `cloudflare` (ADR 0017).
fn proxy_keys(cloudflare: bool) -> &'static str {
    if cloudflare {
        "trusted_proxies = [\"loopback\"]\nclient_ip_header = \"CF-Connecting-IP\"\n\
         client_ip_header_sources = [\"cloudflare\"]\n"
    } else {
        "trusted_proxies = [\"loopback\"]\nclient_ip_header = \"X-Forwarded-For\"\n"
    }
}

fn media_sections(plan: &Plan) -> String {
    format!(
        "\n[media]\nvoice = true\n\n[livekit]\nmode = \"managed\"\nbinary = {}\n",
        quote(&plan.livekit.to_string_lossy())
    )
}

/// Checks `toml` with the server's own configuration loader.
///
/// # Errors
/// Fails with the loader's error.
pub fn check(toml: &str) -> anyhow::Result<()> {
    use figment::providers::{Format, Toml};
    let config: crate::Config = figment::Figment::from(Toml::string(toml)).extract()?;
    crate::client_ip::ClientIpPolicy::new(&config)?;
    config.livekit()?;
    if let Some(tls) = &config.tls {
        tls.validate(&config.origin)?;
    }
    Ok(())
}

/// A TOML basic string.
pub fn quote(text: &str) -> String {
    let mut quoted = String::from("\"");
    for character in text.chars() {
        match character {
            '"' => quoted.push_str("\\\""),
            '\\' => quoted.push_str("\\\\"),
            '\n' => quoted.push_str("\\n"),
            '\t' => quoted.push_str("\\t"),
            control if control.is_control() => {
                let _ = write!(quoted, "\\u{:04X}", u32::from(control));
            }
            other => quoted.push(other),
        }
    }
    quoted.push('"');
    quoted
}

/// The systemd unit: the service account, no other privilege than
/// binding port 443, and a read-only view of the system except the data
/// directory.
pub fn unit(plan: &Plan) -> String {
    let capability = if plan.serves_https() {
        "CAP_NET_BIND_SERVICE"
    } else {
        ""
    };
    format!(
        "# Written by `partycast-server setup`; docs/hosting.md.\n\
         [Unit]\n\
         Description=PartyCast server\n\
         Documentation=https://github.com/frimbus-lab/partycast/blob/main/docs/hosting.md\n\
         After=network-online.target\n\
         Wants=network-online.target\n\n\
         [Service]\n\
         Type=exec\n\
         User={user}\n\
         Group={user}\n\
         Environment=PARTYCAST_CONFIG={config}\n\
         ExecStart={binary} serve\n\
         ReadWritePaths={data}\n\
         # Only what binding port 443 needs; LiveKit, a child, inherits no more.\n\
         AmbientCapabilities={capability}\n\
         CapabilityBoundingSet={capability}\n\
         {HARDENING}\n\
         [Install]\n\
         WantedBy=multi-user.target\n",
        user = hosting::USER,
        config = hosting::CONFIG_FILE,
        binary = plan.binary.display(),
        data = hosting::DATA_DIR,
    )
}

/// The rest of `[Service]`: restarts, and a sandbox that leaves the server
/// what it uses and nothing else.
const HARDENING: &str = "Restart=on-failure
RestartSec=5
TimeoutStopSec=20
LimitNOFILE=65536
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectClock=true
ProtectHostname=true
ProtectKernelLogs=true
ProtectKernelModules=true
ProtectKernelTunables=true
ProtectControlGroups=true
ProtectProc=invisible
RestrictNamespaces=true
RestrictRealtime=true
RestrictSUIDSGID=true
LockPersonality=true
MemoryDenyWriteExecute=true
RemoveIPC=true
# LiveKit lists network interfaces over netlink.
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
";

/// A new backup passphrase: 160 random bits, in groups of four letters
/// and digits that are easy to copy.
///
/// # Errors
/// Fails if the system has no randomness.
pub fn passphrase() -> anyhow::Result<String> {
    let mut bytes = zeroize::Zeroizing::new([0_u8; 20]);
    getrandom::fill(bytes.as_mut())
        .map_err(|error| anyhow::anyhow!("no system randomness: {error}"))?;
    let encoded = zeroize::Zeroizing::new(data_encoding::BASE32_NOPAD.encode(bytes.as_ref()));
    let groups: Vec<&str> = encoded
        .as_bytes()
        .chunks(4)
        .filter_map(|chunk| std::str::from_utf8(chunk).ok())
        .collect();
    Ok(groups.join("-").to_lowercase())
}

#[cfg(test)]
mod tests;
