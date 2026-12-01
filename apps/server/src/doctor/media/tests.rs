use std::net::{IpAddr, Ipv4Addr, TcpListener, UdpSocket};

use super::*;
use crate::config::ExternalLiveKit;
use crate::doctor::report::Status;
use crate::hosting::fake::FakeHost;
use crate::hosting::test_support;

const VERSION_COMMAND: &str = "/usr/local/bin/livekit-server --version";

fn managed(signaling_port: u16) -> LiveKitConfig {
    LiveKitConfig::Managed(ManagedLiveKit {
        binary: "/usr/local/bin/livekit-server".into(),
        signaling_port,
        rtc_tcp_port: 7881,
        rtc_udp_port: 7882,
        turn_udp_port: 3478,
        node_ip: None,
    })
}

#[tokio::test(flavor = "multi_thread")]
async fn a_managed_livekit_answers_with_its_version() {
    let port = test_support::http_ok().await.port();
    let host = FakeHost::default().answer(
        VERSION_COMMAND,
        &format!("livekit-server version {TESTED_LIVEKIT}\n"),
    );
    let found = tokio::task::spawn_blocking(move || livekit(&managed(port), &host))
        .await
        .unwrap();
    assert_eq!(found.status, Status::Pass, "{found:?}");
    let host = FakeHost::default().answer(VERSION_COMMAND, "livekit-server version 1.0.0\n");
    let found = tokio::task::spawn_blocking(move || livekit(&managed(port), &host))
        .await
        .unwrap();
    assert_eq!(found.status, Status::Warn, "an untested version");
}

#[test]
fn a_managed_livekit_that_does_not_run_or_answer_fails() {
    let host = FakeHost::default().fail(VERSION_COMMAND, "not found");
    assert!(livekit(&managed(1), &host).message.contains("cannot run"));
    let host = FakeHost::default().answer(VERSION_COMMAND, "livekit-server version 1.13.11\n");
    assert!(
        livekit(&managed(1), &host)
            .message
            .contains("does not answer")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn an_external_livekit_that_answers_passes() {
    let address = test_support::http_ok().await;
    let external = LiveKitConfig::External(ExternalLiveKit {
        url: format!("http://{address}"),
        api_key: "k".into(),
        api_secret: crate::config::Secret::new("s".repeat(32)),
        webhook_api_key: None,
        webhook_api_secret: None,
    });
    let found = tokio::task::spawn_blocking(move || livekit(&external, &FakeHost::default()))
        .await
        .unwrap();
    assert_eq!(found.status, Status::Pass);
}

#[test]
fn held_ports_and_an_answering_turn_pass() {
    let tcp = TcpListener::bind("127.0.0.1:0").unwrap();
    let rtc_udp = UdpSocket::bind("0.0.0.0:0").unwrap();
    let turn = test_support::stun_responder();
    let held_ports = MediaPorts {
        rtc_tcp: tcp.local_addr().unwrap().port(),
        rtc_udp: rtc_udp.local_addr().unwrap().port(),
        turn_udp: turn.port(),
    };
    let found = ports(held_ports, Some(IpAddr::V4(Ipv4Addr::LOCALHOST)));
    let statuses: Vec<Status> = found.iter().map(|finding| finding.status).collect();
    assert_eq!(
        statuses,
        [Status::Pass, Status::Pass, Status::Pass],
        "{found:?}"
    );
}

#[test]
fn free_ports_and_a_silent_turn_fail() {
    let free = UdpSocket::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let found = ports(
        MediaPorts {
            rtc_tcp: 1,
            rtc_udp: free,
            turn_udp: free,
        },
        Some(IpAddr::V4(Ipv4Addr::LOCALHOST)),
    );
    let statuses: Vec<Status> = found.iter().map(|finding| finding.status).collect();
    assert_eq!(
        statuses,
        [Status::Fail, Status::Fail, Status::Warn],
        "{found:?}"
    );
}

#[test]
fn the_firewall_needs_root_and_every_rule() {
    let rules = firewall::required(true, Some(MediaPorts::default()));
    assert_eq!(
        firewall_rules(&FakeHost::default(), &rules).status,
        Status::Skip
    );
    let inactive = FakeHost::root_with(&["ufw"]).answer("ufw status", "Status: inactive\n");
    assert_eq!(firewall_rules(&inactive, &rules).status, Status::Pass);
    assert_eq!(
        firewall_rules(&FakeHost::root_with(&[]), &rules).status,
        Status::Pass
    );
    let partial = FakeHost::root_with(&["ufw"])
        .answer("ufw status", "Status: active\n443/tcp ALLOW Anywhere\n");
    let found = firewall_rules(&partial, &rules);
    assert_eq!(found.status, Status::Fail);
    assert!(found.message.contains("7882/udp"), "{found:?}");
    let all = "443/tcp 7881/tcp 7882/udp 3478/udp 30000-40000/udp";
    let firewalld = FakeHost::root_with(&["firewall-cmd"])
        .answer("firewall-cmd --state", "running")
        .answer("firewall-cmd --list-ports", all);
    assert_eq!(firewall_rules(&firewalld, &rules).status, Status::Pass);
}
