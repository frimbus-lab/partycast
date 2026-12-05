use std::net::{IpAddr, Ipv4Addr};

use axum::Json;
use axum::routing::get;
use partycast_protocol::{MediaInfo, ProtocolRange, ServerInfo};

use super::*;
use crate::doctor::report::Status;
use crate::hosting::nat::Observation;
use crate::hosting::test_support;

/// Resolves every name to loopback.
struct Loopback;

impl Network for Loopback {
    fn observe(&self) -> Option<Observation> {
        None
    }

    fn resolve(&self, _host: &str) -> anyhow::Result<Vec<IpAddr>> {
        Ok(vec![IpAddr::V4(Ipv4Addr::LOCALHOST)])
    }
}

/// Resolves only the server's name, to loopback.
struct OnlyTheServer;

impl Network for OnlyTheServer {
    fn observe(&self) -> Option<Observation> {
        None
    }

    fn resolve(&self, host: &str) -> anyhow::Result<Vec<IpAddr>> {
        anyhow::ensure!(host == "chat.example.com", "{host} does not resolve");
        Ok(vec![IpAddr::V4(Ipv4Addr::LOCALHOST)])
    }
}

struct Nowhere;

impl Network for Nowhere {
    fn observe(&self) -> Option<Observation> {
        None
    }

    fn resolve(&self, host: &str) -> anyhow::Result<Vec<IpAddr>> {
        anyhow::bail!("{host} does not resolve")
    }
}

fn discovery(features: Vec<MediaFeature>) -> Discovery {
    Discovery {
        protocol: ProtocolRange { min: 1, max: 1 },
        server: ServerInfo {
            name: "Friends".into(),
            key: "ed25519:x".into(),
            fingerprint: "pc1-x".into(),
            software_version: "0.3.0".into(),
        },
        media: Some(MediaInfo {
            livekit_url: None,
            features: Some(features),
        }),
        access: vec![],
        identity: None,
    }
}

async fn serve_discovery(features: Vec<MediaFeature>) -> (u16, rustls::RootCertStore) {
    let found = discovery(features);
    let router = axum::Router::new().route(
        DISCOVERY_PATH,
        get(move || std::future::ready(Json(found.clone()))),
    );
    let (address, roots, _) = test_support::https(router, "chat.example.com").await;
    (address.port(), roots)
}

fn statuses(report: &Report) -> Vec<(String, Status)> {
    report
        .findings
        .iter()
        .map(|finding| (finding.check.clone(), finding.status))
        .collect()
}

/// Probes `chat.example.com` on loopback, off the async runtime.
async fn probing(https: u16, media: MediaArgs, roots: rustls::RootCertStore) -> Report {
    probing_with(&Loopback, https, media, roots).await
}

async fn probing_with(
    network: &'static (dyn Network + Sync),
    https: u16,
    media: MediaArgs,
    roots: rustls::RootCertStore,
) -> Report {
    let endpoints = Endpoints { https, media };
    tokio::task::spawn_blocking(move || {
        probe_at("https://chat.example.com/", network, &endpoints, &roots)
    })
    .await
    .unwrap()
}

/// Every media port closed, on loopback.
fn closed() -> MediaArgs {
    MediaArgs {
        media_tcp_port: 1,
        media_udp_port: 1,
        turn_udp_port: Some(1),
        ..MediaArgs::default()
    }
}

fn fixes(report: &Report) -> Vec<&str> {
    report
        .findings
        .iter()
        .filter_map(|finding| finding.fix.as_deref())
        .collect()
}

fn checks(expected: &[(&str, Status)]) -> Vec<(String, Status)> {
    expected
        .iter()
        .map(|(check, status)| ((*check).to_owned(), *status))
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_server_with_voice_reachable_from_outside() {
    let (https, roots) = serve_discovery(vec![MediaFeature::Voice]).await;
    let rtc = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let turn = test_support::stun_responder();
    let media = MediaArgs {
        media_tcp_port: rtc.local_addr().unwrap().port(),
        turn_udp_port: Some(turn.port()),
        ..MediaArgs::default()
    };
    let report = probing(https, media, roots).await;
    let expected = checks(&[
        ("dns", Status::Pass),
        ("https", Status::Pass),
        ("server", Status::Pass),
        ("media-tcp", Status::Pass),
        ("turn", Status::Pass),
        ("media-udp", Status::Skip),
    ]);
    assert_eq!(statuses(&report), expected, "{}", report.text());
}

#[tokio::test(flavor = "multi_thread")]
async fn closed_media_ports_fail_and_chat_only_skips_them() {
    let (https, roots) = serve_discovery(vec![MediaFeature::Voice]).await;
    let report = probing(https, closed(), roots).await;
    assert!(report.failed());
    assert!(report.text().contains("allow 1/tcp"), "{}", report.text());
    let (https, roots) = serve_discovery(vec![]).await;
    let report = probing(https, closed(), roots).await;
    assert!(!report.failed(), "{}", report.text());
    assert_eq!(
        statuses(&report).last().unwrap(),
        &("media".to_owned(), Status::Skip)
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn untrusted_https_and_missing_names_stop_the_probe() {
    let (https, _) = serve_discovery(vec![]).await;
    let untrusted = rustls::RootCertStore::empty();
    let report = tokio::task::spawn_blocking(move || {
        let endpoints = Endpoints {
            https,
            ..Endpoints::default()
        };
        probe_at("chat.example.com", &Loopback, &endpoints, &untrusted)
    })
    .await
    .unwrap();
    assert_eq!(
        statuses(&report).last().unwrap(),
        &("https".to_owned(), Status::Fail)
    );
    let report = probe("chat.example.com", &MediaArgs::default(), &Nowhere);
    assert_eq!(statuses(&report), [("dns".to_owned(), Status::Fail)]);
}

#[test]
fn a_page_that_is_not_partycast_fails() {
    assert_eq!(super::server(None).status, Status::Fail);
    assert!(!offers_voice(None));
}

#[tokio::test(flavor = "multi_thread")]
async fn failing_media_at_the_servers_address_suggests_another_hostname() {
    let (https, roots) = serve_discovery(vec![MediaFeature::Voice]).await;
    let report = probing(https, closed(), roots).await;
    let failed = fixes(&report);
    assert_eq!(failed.len(), 2, "{}", report.text());
    for fix in failed {
        assert!(fix.ends_with(media::ELSEWHERE), "{fix}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_media_host_is_resolved_and_tested_without_the_hint() {
    let (https, roots) = serve_discovery(vec![MediaFeature::Voice]).await;
    let media = MediaArgs {
        media_host: Some("media.example.com".into()),
        ..closed()
    };
    let report = probing(https, media, roots).await;
    let media_dns = &report.findings[3];
    assert_eq!(media_dns.check, "media-dns");
    assert!(media_dns.message.starts_with("media.example.com resolves"));
    assert!(report.failed());
    assert!(
        fixes(&report)
            .iter()
            .all(|fix| !fix.contains("--media-host")),
        "{}",
        report.text()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_media_host_that_does_not_resolve_fails_and_stops() {
    let (https, roots) = serve_discovery(vec![MediaFeature::Voice]).await;
    let media = MediaArgs {
        media_host: Some("media.example.com".into()),
        ..MediaArgs::default()
    };
    let report = probing_with(&OnlyTheServer, https, media, roots).await;
    assert_eq!(
        statuses(&report).last().unwrap(),
        &("media-dns".to_owned(), Status::Fail)
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn turn_over_tls_is_checked_with_its_certificate_for_the_media_host() {
    let (https, mut roots) = serve_discovery(vec![MediaFeature::Voice]).await;
    let (turn, turn_roots) = test_support::turn_tls_responder("media.example.com");
    roots.roots.extend(turn_roots.roots);
    let rtc = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let media = MediaArgs {
        media_host: Some("media.example.com".into()),
        media_tcp_port: rtc.local_addr().unwrap().port(),
        turn_tls_port: Some(turn.port()),
        ..MediaArgs::default()
    };
    let report = probing(https, media.clone(), roots.clone()).await;
    let expected = checks(&[
        ("dns", Status::Pass),
        ("https", Status::Pass),
        ("server", Status::Pass),
        ("media-dns", Status::Pass),
        ("media-tcp", Status::Pass),
        ("turn", Status::Skip),
        ("turn-tls", Status::Pass),
        ("media-udp", Status::Skip),
    ]);
    assert_eq!(statuses(&report), expected, "{}", report.text());
    let (https, roots) = serve_discovery(vec![MediaFeature::Voice]).await;
    let report = probing(https, media, roots).await;
    assert_eq!(
        statuses(&report)[6],
        ("turn-tls".to_owned(), Status::Fail),
        "the TURN certificate is not trusted: {}",
        report.text()
    );
}

#[test]
fn turn_over_udp_is_checked_unless_only_tls_is_asked_for() {
    let only_tls = MediaArgs {
        turn_tls_port: Some(5349),
        ..MediaArgs::default()
    };
    assert_eq!(only_tls.turn_udp(), None);
    assert_eq!(MediaArgs::default().turn_udp(), Some(3478));
    let both = MediaArgs {
        turn_udp_port: Some(3479),
        ..only_tls
    };
    assert_eq!(both.turn_udp(), Some(3479));
}
