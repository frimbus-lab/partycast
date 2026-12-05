//! `probe`'s media checks: LiveKit's ports at the media host, as a
//! member's client reaches them from outside.

use std::net::{IpAddr, SocketAddr, TcpStream};
use std::time::Duration;

use super::MediaArgs;
use crate::doctor::media::turn_answers;
use crate::doctor::report::{Finding, Status};
use crate::hosting::probe;

/// Added to the fix of a failed media check made at the server's own
/// address: behind a proxy or CDN that address is the proxy's.
pub(super) const ELSEWHERE: &str = "; if voice uses another hostname than the server's (HTTPS \
     through a proxy or CDN, which cannot carry media, or an external LiveKit), this tested the \
     wrong address: run again with --media-host <that hostname>";

/// TCP to the ICE fallback port, and real STUN answers from LiveKit's
/// TURN server, at `address`, which `name` resolved to.
pub(super) fn check(
    media: &MediaArgs,
    name: &str,
    address: IpAddr,
    roots: &rustls::RootCertStore,
) -> Vec<Finding> {
    let mut findings = vec![tcp_reachable(SocketAddr::new(
        address,
        media.media_tcp_port,
    ))];
    findings.push(media.turn_udp().map_or_else(
        || {
            Finding::skip(
                "turn",
                "TURN over UDP was not checked: only --turn-tls-port was given",
            )
        },
        |port| turn(SocketAddr::new(address, port)),
    ));
    if let Some(port) = media.turn_tls_port {
        findings.push(turn_tls(SocketAddr::new(address, port), name, roots));
    }
    findings.push(Finding::skip(
        "media-udp",
        format!(
            "{}/udp answers only inside a call, so a probe cannot test it; when TURN answers \
             and calls still fail, allow it",
            media.media_udp_port
        ),
    ));
    if media.media_host.is_none() {
        suggest_another_host(&mut findings);
    }
    findings
}

/// Adds [`ELSEWHERE`] to the fix of every failed check.
fn suggest_another_host(findings: &mut [Finding]) {
    for finding in findings {
        if finding.status == Status::Fail
            && let Some(fix) = &mut finding.fix
        {
            fix.push_str(ELSEWHERE);
        }
    }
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

fn turn_tls(address: SocketAddr, name: &str, roots: &rustls::RootCertStore) -> Finding {
    match probe::turn_over_tls(address, name, roots.clone()) {
        Ok(_) => Finding::pass(
            "turn-tls",
            format!("LiveKit's TURN answers over TLS at {address}, trusted for {name}"),
        ),
        Err(error) => Finding::fail(
            "turn-tls",
            format!("no TURN answer over TLS from {address}: {error:#}"),
            format!(
                "allow {}/tcp in every firewall, and give LiveKit's TURN a certificate for {name}",
                address.port()
            ),
        ),
    }
}
