//! `partycast-server probe <hostname>`: checks a server from outside, as
//! members reach it, from any other computer. It needs no configuration and
//! reads nothing but what the server serves to everyone.

use std::net::{IpAddr, SocketAddr, TcpStream};
use std::time::Duration;

use partycast_protocol::{DISCOVERY_PATH, Discovery, MediaFeature};

use super::checks::judge_certificate;
use super::media::turn_answers;
use super::report::{Finding, Report};
use crate::hosting::firewall::MediaPorts;
use crate::hosting::network::Network;
use crate::hosting::probe;

/// Where a server answers: HTTPS, and LiveKit's media ports.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Endpoints {
    pub https: u16,
    pub media: MediaPorts,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            https: 443,
            media: MediaPorts::default(),
        }
    }
}

/// Probes the server at `target`, a hostname or `https://` origin.
pub fn probe(target: &str, network: &dyn Network) -> Report {
    probe_at(target, network, Endpoints::default(), probe::native_roots())
}

/// As [`probe`], at `endpoints`, trusting `roots` for HTTPS.
pub fn probe_at(
    target: &str,
    network: &dyn Network,
    endpoints: Endpoints,
    roots: rustls::RootCertStore,
) -> Report {
    let mut report = Report::new();
    let host = target
        .trim_start_matches("https://")
        .trim_end_matches('/')
        .to_owned();
    let Some(address) = resolve(&mut report, &host, network) else {
        return report;
    };
    let https = SocketAddr::new(address, endpoints.https);
    let Ok(discovery) = discover(&mut report, https, &host, roots) else {
        return report;
    };
    report.add(server(discovery.as_ref()));
    if offers_voice(discovery.as_ref()) {
        for finding in media(address, endpoints.media) {
            report.add(finding);
        }
    } else {
        report.add(Finding::skip("media", "the server offers no voice"));
    }
    report
}

/// The hostname's first IPv4 address.
fn resolve(report: &mut Report, host: &str, network: &dyn Network) -> Option<IpAddr> {
    let found = network
        .resolve(host)
        .ok()
        .and_then(|found| found.into_iter().find(IpAddr::is_ipv4));
    report.add(match found {
        Some(address) => Finding::pass("dns", format!("{host} resolves to {address}")),
        None => Finding::fail(
            "dns",
            format!("{host} has no IPv4 address"),
            "add an A record for it at your DNS provider",
        ),
    });
    found
}

/// The discovery document over HTTPS, with the certificate's verdict;
/// an error when HTTPS fails, and `None` when the answer is not one.
fn discover(
    report: &mut Report,
    address: SocketAddr,
    host: &str,
    roots: rustls::RootCertStore,
) -> Result<Option<Discovery>, ()> {
    match probe::https_get_trusting(address, host, DISCOVERY_PATH, roots) {
        Ok(answer) => {
            report.add(judge_certificate(
                "https",
                Some(answer.validity),
                crate::db::unix_time(),
            ));
            Ok(serde_json::from_slice::<Discovery>(&answer.body).ok())
        }
        Err(error) => {
            report.add(Finding::fail(
                "https",
                format!("{error:#}"),
                "check port 443/tcp in every firewall, and the certificate",
            ));
            Err(())
        }
    }
}

fn offers_voice(discovery: Option<&Discovery>) -> bool {
    discovery
        .and_then(|found| found.media.as_ref())
        .and_then(|media| media.features.as_ref())
        .is_some_and(|features| features.contains(&MediaFeature::Voice))
}

fn server(discovery: Option<&Discovery>) -> Finding {
    match discovery {
        Some(found) => Finding::pass(
            "server",
            format!(
                "PartyCast {} answers for \"{}\"",
                found.server.software_version, found.server.name
            ),
        ),
        None => Finding::fail(
            "server",
            "the HTTPS answer is not a PartyCast server's",
            "check that the proxy forwards to the server",
        ),
    }
}

/// Media from outside: TCP to the ICE fallback port, and a real STUN
/// answer from LiveKit's TURN server.
fn media(address: IpAddr, ports: MediaPorts) -> Vec<Finding> {
    let rtc = Finding::skip(
        "media-udp",
        format!(
            "{}/udp answers only inside a call, so a probe cannot test it; when TURN answers \
             and calls still fail, allow it",
            ports.rtc_udp
        ),
    );
    vec![
        tcp_reachable(SocketAddr::new(address, ports.rtc_tcp)),
        turn(SocketAddr::new(address, ports.turn_udp)),
        rtc,
    ]
}

fn tcp_reachable(address: SocketAddr) -> Finding {
    if TcpStream::connect_timeout(&address, Duration::from_secs(3)).is_ok() {
        Finding::pass("media-tcp", format!("{address} accepts connections"))
    } else {
        let fix = format!("allow {}/tcp in every firewall", address.port());
        Finding::fail(
            "media-tcp",
            format!("{address} does not accept connections"),
            fix,
        )
    }
}

fn turn(address: SocketAddr) -> Finding {
    if turn_answers(address).is_ok() {
        return Finding::pass(
            "turn",
            format!("LiveKit's TURN answers at {address}, so UDP reaches it"),
        );
    }
    let fix = format!(
        "allow {}/udp and the relay range in every firewall",
        address.port()
    );
    Finding::fail("turn", format!("no answer over UDP from {address}"), fix)
}

#[cfg(test)]
mod tests;
