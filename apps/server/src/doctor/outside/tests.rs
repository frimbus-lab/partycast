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
async fn probing(https: u16, media: MediaPorts, roots: rustls::RootCertStore) -> Report {
    let endpoints = Endpoints { https, media };
    tokio::task::spawn_blocking(move || {
        probe_at("https://chat.example.com/", &Loopback, endpoints, roots)
    })
    .await
    .unwrap()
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
    let media = MediaPorts {
        rtc_tcp: rtc.local_addr().unwrap().port(),
        rtc_udp: 1,
        turn_udp: turn.port(),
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
    let closed = MediaPorts {
        rtc_tcp: 1,
        rtc_udp: 1,
        turn_udp: 1,
    };
    let (https, roots) = serve_discovery(vec![MediaFeature::Voice]).await;
    let report = probing(https, closed, roots).await;
    assert!(report.failed());
    assert!(report.text().contains("allow 1/tcp"), "{}", report.text());
    let (https, roots) = serve_discovery(vec![]).await;
    let report = probing(https, closed, roots).await;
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
        probe_at(
            "chat.example.com",
            &Loopback,
            Endpoints {
                https,
                ..Endpoints::default()
            },
            untrusted,
        )
    })
    .await
    .unwrap();
    assert_eq!(
        statuses(&report).last().unwrap(),
        &("https".to_owned(), Status::Fail)
    );
    let report = probe("chat.example.com", &Nowhere);
    assert_eq!(statuses(&report), [("dns".to_owned(), Status::Fail)]);
}

#[test]
fn a_page_that_is_not_partycast_fails() {
    assert_eq!(super::server(None).status, Status::Fail);
    assert!(!offers_voice(None));
}
