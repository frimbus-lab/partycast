//! The ports a server needs open (`docs/architecture.md`, Networking), and
//! the commands that open them in the host's firewall.

use std::fmt;

use super::host::Host;

/// A port or a range of ports, with its protocol and why it is needed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rule {
    pub first: u16,
    pub last: u16,
    pub udp: bool,
    pub purpose: &'static str,
}

impl fmt::Display for Rule {
    /// `443/tcp`, or `30000:40000/udp` for a range (ufw's form).
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let protocol = if self.udp { "udp" } else { "tcp" };
        if self.first == self.last {
            write!(f, "{}/{protocol}", self.first)
        } else {
            write!(f, "{}:{}/{protocol}", self.first, self.last)
        }
    }
}

impl Rule {
    const fn tcp(port: u16, purpose: &'static str) -> Self {
        Self {
            first: port,
            last: port,
            udp: false,
            purpose,
        }
    }

    const fn udp(port: u16, purpose: &'static str) -> Self {
        Self {
            first: port,
            last: port,
            udp: true,
            purpose,
        }
    }

    /// firewalld's form: `30000-40000/udp`.
    pub fn firewalld(&self) -> String {
        self.to_string().replace(':', "-")
    }
}

/// LiveKit's TURN relay allocations: its default `relay_range_start` and
/// `relay_range_end`, which the managed configuration keeps.
pub const RELAY_RANGE: (u16, u16) = (30_000, 40_000);

/// The media ports of a LiveKit on this machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MediaPorts {
    pub rtc_tcp: u16,
    pub rtc_udp: u16,
    pub turn_udp: u16,
}

impl Default for MediaPorts {
    fn default() -> Self {
        Self {
            rtc_tcp: 7881,
            rtc_udp: 7882,
            turn_udp: 3478,
        }
    }
}

/// The rules a server needs: 443/tcp when it serves HTTPS itself, and the
/// media ports when it runs LiveKit.
pub fn required(https: bool, media: Option<MediaPorts>) -> Vec<Rule> {
    let mut rules = Vec::new();
    if https {
        rules.push(Rule::tcp(
            443,
            "HTTPS, the realtime connection and voice signaling",
        ));
    }
    if let Some(media) = media {
        rules.push(Rule::tcp(
            media.rtc_tcp,
            "voice and video over TCP, when UDP is blocked",
        ));
        rules.push(Rule::udp(media.rtc_udp, "voice and video"));
        rules.push(Rule::udp(
            media.turn_udp,
            "the TURN relay for restrictive networks",
        ));
        rules.push(Rule {
            first: RELAY_RANGE.0,
            last: RELAY_RANGE.1,
            udp: true,
            purpose: "TURN relay allocations",
        });
    }
    rules
}

/// The firewall managing this machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Firewall {
    Ufw {
        active: bool,
    },
    Firewalld,
    /// Neither ufw nor a running firewalld.
    Unmanaged,
}

/// Finds ufw or a running firewalld. Reading ufw's status needs root;
/// without it ufw counts as inactive.
pub fn detect(host: &dyn Host) -> Firewall {
    if host.which("ufw").is_some() {
        let active = host
            .run("ufw", &["status"])
            .is_ok_and(|ran| ran.success && ran.stdout.contains("Status: active"));
        return Firewall::Ufw { active };
    }
    let firewalld = host.which("firewall-cmd").is_some()
        && host
            .run("firewall-cmd", &["--state"])
            .is_ok_and(|ran| ran.success);
    if firewalld {
        Firewall::Firewalld
    } else {
        Firewall::Unmanaged
    }
}

/// The commands that open `rules`. ufw is never enabled here: turning it on
/// without an SSH rule would lock the host out.
pub fn commands(firewall: Firewall, rules: &[Rule]) -> Vec<Vec<String>> {
    let owned = |parts: &[&str]| {
        parts
            .iter()
            .map(|&part| part.to_owned())
            .collect::<Vec<_>>()
    };
    match firewall {
        Firewall::Ufw { .. } => rules
            .iter()
            .map(|rule| {
                let comment = format!("PartyCast: {}", rule.purpose);
                owned(&["ufw", "allow", &rule.to_string(), "comment", &comment])
            })
            .collect(),
        Firewall::Firewalld => {
            let mut commands: Vec<Vec<String>> = rules
                .iter()
                .map(|rule| {
                    owned(&[
                        "firewall-cmd",
                        "--permanent",
                        &format!("--add-port={}", rule.firewalld()),
                    ])
                })
                .collect();
            commands.push(owned(&["firewall-cmd", "--reload"]));
            commands
        }
        Firewall::Unmanaged => Vec::new(),
    }
}

/// The rules `listing` does not allow: `ufw status` or
/// `firewall-cmd --list-ports` output.
pub fn missing(firewall: Firewall, listing: &str, rules: &[Rule]) -> Vec<Rule> {
    let allowed = |rule: &Rule| match firewall {
        Firewall::Ufw { .. } => listing.lines().any(|line| {
            let mut words = line.split_whitespace();
            words.next() == Some(rule.to_string().as_str()) && words.next() == Some("ALLOW")
        }),
        Firewall::Firewalld => listing
            .split_whitespace()
            .any(|port| port == rule.firewalld()),
        Firewall::Unmanaged => true,
    };
    rules
        .iter()
        .filter(|rule| !allowed(rule))
        .copied()
        .collect()
}

#[cfg(test)]
mod tests;
