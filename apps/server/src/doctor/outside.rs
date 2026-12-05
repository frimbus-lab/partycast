//! `partycast-server probe <hostname>`: checks a server from outside, as
//! members reach it, from any other computer. It needs no configuration and
//! reads nothing but what the server serves to everyone.
//!
//! Members reach the server's HTTPS at its hostname and LiveKit's media
//! wherever LiveKit's ICE candidates point, which the voice token's
//! signaling tells only a member. So the media host is the server's own
//! address unless `--media-host` names another.

mod media;

use std::net::{IpAddr, SocketAddr};

use partycast_protocol::{DISCOVERY_PATH, Discovery, MediaFeature};

use super::checks::judge_certificate;
use super::report::{Finding, Report};
use crate::hosting::network::Network;
use crate::hosting::probe;

/// `probe`'s arguments.
#[derive(Debug, Clone, clap::Args)]
pub struct ProbeArgs {
    /// The server's hostname, such as chat.example.com.
    pub target: String,
    /// Print JSON for scripts instead of text.
    #[arg(long)]
    pub json: bool,
    #[command(flatten)]
    pub media: MediaArgs,
}

/// Where LiveKit's media answers.
#[derive(Debug, Clone, PartialEq, Eq, clap::Args)]
pub struct MediaArgs {
    /// The hostname media goes to when it is not the server's own, such as
    /// a DNS-only name beside a proxied one, or an external LiveKit's
    /// [default: the server's hostname]
    #[arg(long, value_name = "HOSTNAME")]
    pub media_host: Option<String>,
    /// LiveKit's ICE over TCP port (`rtc.tcp_port`).
    #[arg(long, value_name = "PORT", default_value_t = 7881)]
    pub media_tcp_port: u16,
    /// LiveKit's media port over UDP (`rtc.udp_port`). It answers only
    /// inside a call, so it is named but not tested.
    #[arg(long, value_name = "PORT", default_value_t = 7882)]
    pub media_udp_port: u16,
    /// LiveKit's TURN over UDP (`turn.udp_port`) [default: 3478, unless
    /// --turn-tls-port is given alone]
    #[arg(long, value_name = "PORT")]
    pub turn_udp_port: Option<u16>,
    /// LiveKit's TURN over TLS (`turn.tls_port`), such as 5349; checked,
    /// with its certificate, only when given.
    #[arg(long, value_name = "PORT")]
    pub turn_tls_port: Option<u16>,
}

impl Default for MediaArgs {
    fn default() -> Self {
        Self {
            media_host: None,
            media_tcp_port: 7881,
            media_udp_port: 7882,
            turn_udp_port: None,
            turn_tls_port: None,
        }
    }
}

impl MediaArgs {
    /// The TURN over UDP port to check: the one given, or LiveKit's default
    /// unless only TURN over TLS was asked for.
    pub fn turn_udp(&self) -> Option<u16> {
        self.turn_udp_port
            .or(self.turn_tls_port.is_none().then_some(3478))
    }
}

/// Where a server answers: HTTPS, and LiveKit's media.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoints {
    pub https: u16,
    pub media: MediaArgs,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            https: 443,
            media: MediaArgs::default(),
        }
    }
}

/// Probes the server at `target`, a hostname or `https://` origin, with
/// its media where `media` says.
pub fn probe(target: &str, media: &MediaArgs, network: &dyn Network) -> Report {
    let endpoints = Endpoints {
        media: media.clone(),
        ..Endpoints::default()
    };
    probe_at(target, network, &endpoints, &probe::native_roots())
}

/// As [`probe`], at `endpoints`, trusting `roots` for HTTPS and TURN over
/// TLS.
pub fn probe_at(
    target: &str,
    network: &dyn Network,
    endpoints: &Endpoints,
    roots: &rustls::RootCertStore,
) -> Report {
    let mut report = Report::new();
    let host = target
        .trim_start_matches("https://")
        .trim_end_matches('/')
        .to_owned();
    let Some(address) = resolve(&mut report, "dns", &host, network) else {
        return report;
    };
    let https = SocketAddr::new(address, endpoints.https);
    let Ok(discovery) = discover(&mut report, https, &host, roots.clone()) else {
        return report;
    };
    report.add(server(discovery.as_ref()));
    if !offers_voice(discovery.as_ref()) {
        report.add(Finding::skip("media", "the server offers no voice"));
        return report;
    }
    let media = &endpoints.media;
    let found = match &media.media_host {
        Some(name) => {
            resolve(&mut report, "media-dns", name, network).map(|ip| (name.as_str(), ip))
        }
        None => Some((host.as_str(), address)),
    };
    if let Some((name, address)) = found {
        for finding in media::check(media, name, address, roots) {
            report.add(finding);
        }
    }
    report
}

/// The hostname's first IPv4 address.
fn resolve(report: &mut Report, check: &str, host: &str, network: &dyn Network) -> Option<IpAddr> {
    let found = network
        .resolve(host)
        .ok()
        .and_then(|found| found.into_iter().find(IpAddr::is_ipv4));
    report.add(match found {
        Some(address) => Finding::pass(check, format!("{host} resolves to {address}")),
        None => Finding::fail(
            check,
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

#[cfg(test)]
mod tests;
