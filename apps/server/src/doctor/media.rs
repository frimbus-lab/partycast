//! Checks of LiveKit and its media ports. A port can be open in the
//! firewall and still not work, so these talk to LiveKit itself: its HTTP
//! endpoint, and its TURN server, which answers STUN on the media path.

use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, UdpSocket};
use std::time::Duration;

use super::report::Finding;
use crate::config::{LiveKitConfig, ManagedLiveKit};
use crate::hosting::firewall::{self, Firewall, MediaPorts};
use crate::hosting::host::Host;
use crate::hosting::stun;

/// The LiveKit version `install.sh` installs and the media tests run
/// against (`mise.toml`).
pub const TESTED_LIVEKIT: &str = "1.13.11";

/// LiveKit's version and whether it answers.
pub fn livekit(config: &LiveKitConfig, host: &dyn Host) -> Finding {
    const CHECK: &str = "livekit";
    match config {
        LiveKitConfig::External(external) => match http_ok(&external.url) {
            Ok(()) => Finding::pass(
                CHECK,
                format!("the external LiveKit at {} answers", external.url),
            ),
            Err(error) => Finding::fail(
                CHECK,
                format!(
                    "the external LiveKit at {} does not answer: {error}",
                    external.url
                ),
                "start it, or correct livekit.url",
            ),
        },
        LiveKitConfig::Managed(managed) => managed_livekit(managed, host),
    }
}

fn managed_livekit(managed: &ManagedLiveKit, host: &dyn Host) -> Finding {
    const CHECK: &str = "livekit";
    let binary = managed.binary.to_string_lossy();
    let Some(version) = livekit_version(host, &binary) else {
        let fix = "install it with install.sh, or set livekit.binary";
        return Finding::fail(CHECK, format!("cannot run {binary}"), fix);
    };
    let url = format!("http://127.0.0.1:{}/", managed.signaling_port);
    if let Err(error) = http_ok(&url) {
        let message = format!("livekit-server {version} does not answer on {url}: {error}");
        let fix = "is the server running? `journalctl -u partycast-server` shows why LiveKit stops";
        return Finding::fail(CHECK, message, fix);
    }
    if version != TESTED_LIVEKIT {
        let message = format!(
            "livekit-server {version} answers; this release is tested with {TESTED_LIVEKIT}"
        );
        return Finding::warn(
            CHECK,
            message,
            "re-run install.sh to install the tested version",
        );
    }
    Finding::pass(CHECK, format!("livekit-server {version} answers"))
}

/// The last word `livekit-server --version` prints: its version.
fn livekit_version(host: &dyn Host, binary: &str) -> Option<String> {
    host.run(binary, &["--version"])
        .ok()
        .filter(|ran| ran.success)
        .and_then(|ran| ran.stdout.split_whitespace().last().map(str::to_owned))
}

/// `GET url` answers 200, over plain HTTP.
fn http_ok(url: &str) -> anyhow::Result<()> {
    let uri: hyper::Uri = url.parse()?;
    let host = uri.host().ok_or_else(|| anyhow::anyhow!("no host"))?;
    let port = uri.port_u16().unwrap_or(80);
    let address = std::net::ToSocketAddrs::to_socket_addrs(&(host, port))?
        .next()
        .ok_or_else(|| anyhow::anyhow!("{host} does not resolve"))?;
    crate::health::get(address, uri.path())
}

/// The media ports from this machine: LiveKit holds each one, its TURN
/// server answers STUN on loopback, and, when the public address is known,
/// on that address too.
pub fn ports(ports: MediaPorts, public: Option<IpAddr>) -> Vec<Finding> {
    let mut findings = vec![held(ports)];
    let loopback = SocketAddr::from((Ipv4Addr::LOCALHOST, ports.turn_udp));
    findings.push(match turn_answers(loopback) {
        Ok(()) => Finding::pass("turn", format!("LiveKit's TURN answers STUN on {loopback}")),
        Err(error) => Finding::fail(
            "turn",
            format!("LiveKit's TURN does not answer on {loopback}: {error}"),
            "check that voice is on and LiveKit is running",
        ),
    });
    if let Some(public) = public {
        let address = SocketAddr::new(public, ports.turn_udp);
        findings.push(match turn_answers(address) {
            Ok(()) => Finding::pass("media-path", format!("TURN answers at the public address {address}, as seen from this machine")),
            Err(_) => Finding::warn("media-path", format!("TURN does not answer at {address} from this machine; many networks cannot loop back to their own public address, so this proves nothing on its own"), format!("from another computer, run `partycast-server probe <hostname>`; it checks {} from outside", ports.turn_udp)),
        });
    }
    findings
}

/// Whether something holds each media port: TCP accepts on loopback, and a
/// UDP port cannot be bound because LiveKit has it.
fn held(ports: MediaPorts) -> Finding {
    let mut free = Vec::new();
    if TcpStream::connect_timeout(
        &SocketAddr::from((Ipv4Addr::LOCALHOST, ports.rtc_tcp)),
        Duration::from_secs(2),
    )
    .is_err()
    {
        free.push(format!("{}/tcp", ports.rtc_tcp));
    }
    for port in [ports.rtc_udp, ports.turn_udp] {
        if UdpSocket::bind((Ipv4Addr::UNSPECIFIED, port)).is_ok() {
            free.push(format!("{port}/udp"));
        }
    }
    if free.is_empty() {
        Finding::pass(
            "media-ports",
            format!(
                "LiveKit listens on {}/tcp, {}/udp and {}/udp",
                ports.rtc_tcp, ports.rtc_udp, ports.turn_udp
            ),
        )
    } else {
        Finding::fail(
            "media-ports",
            format!("nothing listens on {}", free.join(", ")),
            "start the server with voice on; its log says why LiveKit stops",
        )
    }
}

/// Sends a STUN Binding request to a TURN server and waits for its answer.
///
/// # Errors
/// Fails if nothing answers in time.
pub fn turn_answers(address: SocketAddr) -> anyhow::Result<()> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))?;
    stun::ask(&socket, &address.to_string()).map(drop)
}

/// The firewall's rules against the ones the server needs. Reading them
/// needs root.
pub fn firewall_rules(host: &dyn Host, rules: &[firewall::Rule]) -> Finding {
    const CHECK: &str = "firewall";
    if !host.is_root() {
        return Finding::skip(CHECK, "reading the firewall's rules needs root");
    }
    let detected = firewall::detect(host);
    let listing = match detected {
        Firewall::Ufw { active: false } => {
            return Finding::pass(CHECK, "ufw is inactive, so it blocks nothing");
        }
        Firewall::Unmanaged => {
            return Finding::pass(
                CHECK,
                "no ufw or firewalld; your provider's firewall must allow the ports",
            );
        }
        Firewall::Ufw { active: true } => host.run("ufw", &["status"]),
        Firewall::Firewalld => host.run("firewall-cmd", &["--list-ports"]),
    };
    let listing = listing.map_or_else(|_| String::new(), |ran| ran.stdout);
    let missing = firewall::missing(detected, &listing, rules);
    if missing.is_empty() {
        return Finding::pass(CHECK, "the firewall allows every port the server needs");
    }
    let names: Vec<String> = missing.iter().map(ToString::to_string).collect();
    Finding::fail(
        CHECK,
        format!("the firewall does not allow {}", names.join(", ")),
        "run `partycast-server setup --only firewall`",
    )
}

#[cfg(test)]
mod tests;
