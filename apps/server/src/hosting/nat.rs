//! Whether this machine can be reached from the internet, judged from its
//! own address and what STUN servers saw (`setup` and `doctor`). A machine
//! cannot see its provider's firewall or a router's port forwards from the
//! inside, so the verdicts say what they are based on (roadmap Principle 5,
//! "Degrade honestly").

use std::net::{IpAddr, SocketAddr};

/// What was observed: the local address a socket used, and the addresses
/// public STUN servers saw it come from, one per server that answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Observation {
    pub local: SocketAddr,
    pub mapped: Vec<SocketAddr>,
}

/// How the machine sits on the internet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reachability {
    /// The public address is on this machine itself.
    Public(IpAddr),
    /// A NAT that kept the port: a cloud provider's one-to-one NAT, or a
    /// home router that happens to keep ports. The inside cannot tell which.
    OneToOne { public: IpAddr, local: IpAddr },
    /// The address is shared or ports are rewritten: a home router or the
    /// provider's carrier-grade NAT. Inbound connections do not arrive
    /// unless forwarded.
    Translated { public: IpAddr },
    /// The machine's own address is in 100.64.0.0/10: carrier-grade NAT.
    CarrierGrade { local: IpAddr },
    /// No STUN server answered, so outbound UDP may be blocked.
    Unknown,
}

/// RFC 6598's shared address space, used by carrier-grade NAT.
pub fn is_carrier_grade(ip: IpAddr) -> bool {
    matches!(ip, IpAddr::V4(ip) if ip.octets()[0] == 100 && (ip.octets()[1] & 0xc0) == 64)
}

/// Judges `observation`.
pub fn classify(observation: &Observation) -> Reachability {
    let local = observation.local;
    if is_carrier_grade(local.ip()) {
        return Reachability::CarrierGrade { local: local.ip() };
    }
    let Some(first) = observation.mapped.first() else {
        return Reachability::Unknown;
    };
    if observation
        .mapped
        .iter()
        .any(|mapped| mapped.ip() == local.ip())
    {
        return Reachability::Public(local.ip());
    }
    let consistent = observation.mapped.iter().all(|mapped| mapped == first);
    if consistent && first.port() == local.port() {
        return Reachability::OneToOne {
            public: first.ip(),
            local: local.ip(),
        };
    }
    Reachability::Translated { public: first.ip() }
}

impl Reachability {
    /// The public IPv4 address, when known.
    pub fn public(&self) -> Option<IpAddr> {
        match self {
            Self::Public(ip)
            | Self::OneToOne { public: ip, .. }
            | Self::Translated { public: ip } => Some(*ip),
            Self::CarrierGrade { .. } | Self::Unknown => None,
        }
    }

    /// Whether members can probably reach this machine.
    pub fn is_reachable(&self) -> bool {
        matches!(self, Self::Public(_) | Self::OneToOne { .. })
    }

    /// What this means, in plain language.
    pub fn explain(&self) -> String {
        match self {
            Self::Public(ip) => format!("This machine has the public address {ip} itself."),
            Self::OneToOne { public, local } => format!(
                "This machine has the private address {local}, and the internet sees it as \
                 {public} with ports unchanged. On a cloud VPS that is the provider's \
                 one-to-one NAT, and members can reach it once the provider's firewall allows \
                 the ports below. On a home connection, the router must forward those ports \
                 to {local}."
            ),
            Self::Translated { public } => format!(
                "The internet sees this machine as {public}, but that address is shared or its \
                 ports are rewritten: this machine is behind a home router or your provider's \
                 carrier-grade NAT. Members cannot connect to it unless the router forwards the \
                 ports below to it, and behind carrier-grade NAT nothing can be forwarded. A \
                 small VPS with its own public address is the reliable way to host."
            ),
            Self::CarrierGrade { local } => format!(
                "This machine's address, {local}, is in 100.64.0.0/10: your provider shares one \
                 public address among many customers (carrier-grade NAT). Members cannot \
                 connect to it, and no setting here can change that. Ask your provider for a \
                 public IPv4 address, or host on a small VPS."
            ),
            Self::Unknown => "No public STUN server answered over UDP, so this machine's public \
                 address is unknown, and outbound UDP may be blocked, which voice also needs."
                .to_owned(),
        }
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    fn observe(local: &str, mapped: &[&str]) -> Reachability {
        classify(&Observation {
            local: local.parse().unwrap(),
            mapped: mapped.iter().map(|text| text.parse().unwrap()).collect(),
        })
    }

    #[test]
    fn a_public_address_on_the_machine() {
        let found = observe(
            "203.0.113.5:4000",
            &["203.0.113.5:4000", "203.0.113.5:4000"],
        );
        assert_eq!(found, Reachability::Public("203.0.113.5".parse().unwrap()));
        assert!(found.is_reachable());
    }

    #[test]
    fn a_cloud_nat_keeps_ports() {
        let found = observe("10.0.0.4:4000", &["198.51.100.9:4000", "198.51.100.9:4000"]);
        assert!(matches!(found, Reachability::OneToOne { .. }));
        assert_eq!(found.public(), Some("198.51.100.9".parse().unwrap()));
    }

    #[test]
    fn rewritten_or_inconsistent_ports_are_translated() {
        for mapped in [
            ["198.51.100.9:61000", "198.51.100.9:61000"],
            ["198.51.100.9:4000", "198.51.100.9:4001"],
            ["198.51.100.9:4000", "198.51.100.10:4000"],
        ] {
            let found = observe("192.168.1.20:4000", &mapped);
            assert!(
                matches!(found, Reachability::Translated { .. }),
                "{mapped:?}"
            );
            assert!(!found.is_reachable());
        }
    }

    #[test]
    fn the_shared_address_space_is_carrier_grade() {
        assert!(is_carrier_grade("100.64.0.1".parse().unwrap()));
        assert!(is_carrier_grade("100.127.255.255".parse().unwrap()));
        assert!(!is_carrier_grade("100.128.0.1".parse().unwrap()));
        assert!(!is_carrier_grade("100.63.255.255".parse().unwrap()));
        let found = observe("100.72.1.2:4000", &["198.51.100.9:4000"]);
        assert!(matches!(found, Reachability::CarrierGrade { .. }));
    }

    #[test]
    fn no_answer_is_unknown() {
        assert_eq!(observe("10.0.0.4:4000", &[]), Reachability::Unknown);
    }

    proptest! {
        #[test]
        fn every_verdict_explains_itself(local in any::<std::net::Ipv4Addr>(), port in 1_u16.., mapped in proptest::collection::vec(any::<SocketAddr>(), 0..3)) {
            let found = classify(&Observation { local: SocketAddr::new(local.into(), port), mapped });
            prop_assert!(!found.explain().is_empty());
            prop_assert!(!found.is_reachable() || found.public().is_some());
        }
    }
}
