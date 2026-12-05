use std::net::IpAddr;

use super::*;
use crate::doctor::report::Status;
use crate::hosting::nat::Observation;

const DAY: i64 = 86_400;

fn validity(not_after: i64) -> Validity {
    Validity {
        not_before: 0,
        not_after,
    }
}

#[test]
fn certificates_by_time_left() {
    assert_eq!(judge_certificate("c", None, 0).status, Status::Fail);
    assert_eq!(
        judge_certificate("c", Some(validity(DAY)), 2 * DAY).status,
        Status::Fail
    );
    assert_eq!(
        judge_certificate("c", Some(validity(10 * DAY)), 0).status,
        Status::Warn
    );
    let found = judge_certificate("c", Some(validity(90 * DAY)), 0);
    assert_eq!(found.status, Status::Pass);
    assert_eq!(found.message, "valid until 1970-04-01 (90 days)");
}

fn config(extra: &str, data_dir: &std::path::Path) -> Config {
    use figment::providers::{Format, Toml};
    let toml = format!(
        "origin = \"https://chat.example.com\"\nserver_name = \"F\"\ndata_dir = '{}'\n{extra}",
        data_dir.display()
    );
    figment::Figment::from(Toml::string(&toml))
        .extract()
        .unwrap()
}

#[test]
fn a_stored_certificate_is_judged_and_its_listener_checked() {
    let dir = tempfile::tempdir().unwrap();
    let key = rcgen::KeyPair::generate().unwrap();
    let params = rcgen::CertificateParams::new(vec!["chat.example.com".into()]).unwrap();
    let certificate = params.self_signed(&key).unwrap();
    tls::store::Store::new(dir.path())
        .save(&certificate.pem(), &key.serialize_pem())
        .unwrap();
    let found = certificate_checks(&config("[tls]\nlisten = \"127.0.0.1:1\"\n", dir.path()));
    assert_eq!(
        (found[0].status, found[1].status),
        (Status::Pass, Status::Fail),
        "{found:?}"
    );
    let behind_a_proxy = certificate_checks(&config("", dir.path()));
    assert_eq!(behind_a_proxy[0].status, Status::Skip);
}

fn certificate_checks(config: &Config) -> Vec<Finding> {
    certificate(config, crate::db::unix_time())
}

struct Behind;

impl Network for Behind {
    fn observe(&self) -> Option<Observation> {
        Some(Observation {
            local: "192.168.1.5:4000".parse().unwrap(),
            mapped: vec!["203.0.113.5:61000".parse().unwrap()],
        })
    }

    fn resolve(&self, _host: &str) -> anyhow::Result<Vec<IpAddr>> {
        Ok(vec!["203.0.113.5".parse().unwrap()])
    }
}

#[test]
fn a_home_router_warns_and_dns_still_matches() {
    let dir = tempfile::tempdir().unwrap();
    let (found, public) = network(&config("[tls]\n", dir.path()), &Behind);
    assert_eq!(public, Some("203.0.113.5".parse().unwrap()));
    assert_eq!(
        (found[0].status, found[1].status),
        (Status::Warn, Status::Pass),
        "{found:?}"
    );
}

#[test]
fn chat_only_skips_livekit_and_a_bad_section_fails() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::hosting::fake::FakeHost::default();
    let found = media(&config("", dir.path()), &host, None);
    assert_eq!(found[0].status, Status::Skip);
    let mut voice = config("[media]\nvoice = true\n", dir.path());
    assert_eq!(
        media(&voice, &host, None)[0].status,
        Status::Fail,
        "no [livekit]"
    );
    voice.media.voice = false;
    assert_eq!(media(&voice, &host, None)[0].status, Status::Skip);
}

fn finding<'a>(found: &'a [Finding], check: &str) -> &'a Finding {
    found
        .iter()
        .find(|finding| finding.check == check)
        .unwrap_or_else(|| panic!("no {check} in {found:?}"))
}

#[test]
fn an_external_livekit_points_to_probe_with_its_media_host() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::hosting::fake::FakeHost::default();
    let section = format!(
        "[media]\nvoice = true\n[livekit]\nmode = \"external\"\nurl = \"http://127.0.0.1:1\"\n\
         api_key = \"key\"\napi_secret = \"{}\"\n",
        "s".repeat(32)
    );
    let found = media(&config(&section, dir.path()), &host, None);
    let path = finding(&found, "media-path");
    assert_eq!(path.status, Status::Skip);
    assert!(path.message.contains("--media-host"), "{path:?}");
}

#[test]
fn turn_is_checked_at_the_node_ip_livekit_advertises() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::hosting::fake::FakeHost::default();
    let turn = crate::hosting::test_support::stun_responder();
    let section = format!(
        "[media]\nvoice = true\n[livekit]\nmode = \"managed\"\nnode_ip = \"127.0.0.1\"\n\
         turn_udp_port = {}\n",
        turn.port()
    );
    let observed = Some("192.0.2.9".parse().unwrap());
    let found = media(&config(&section, dir.path()), &host, observed);
    let path = finding(&found, "media-path");
    assert_eq!(path.status, Status::Pass, "{path:?}");
    assert!(path.message.contains(&turn.to_string()), "{path:?}");
}

#[tokio::test]
async fn updates_are_skipped_when_off() {
    let dir = tempfile::tempdir().unwrap();
    let off = config("update_check = false\n", dir.path());
    assert_eq!(updates(&off).await.status, Status::Skip);
}
