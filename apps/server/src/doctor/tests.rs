use std::net::IpAddr;
use std::path::{Path, PathBuf};

use super::*;
use crate::hosting::fake::FakeHost;
use crate::hosting::nat::Observation;
use report::Status;

struct Offline;

impl Network for Offline {
    fn observe(&self) -> Option<crate::hosting::nat::Observation> {
        None
    }

    fn resolve(&self, _host: &str) -> anyhow::Result<Vec<IpAddr>> {
        anyhow::bail!("offline")
    }
}

struct Public;

impl Network for Public {
    fn observe(&self) -> Option<Observation> {
        let seen = "203.0.113.5:5000".parse().unwrap();
        Some(Observation {
            local: seen,
            mapped: vec![seen],
        })
    }

    fn resolve(&self, _host: &str) -> anyhow::Result<Vec<IpAddr>> {
        Ok(vec!["198.51.100.1".parse().unwrap()])
    }
}

fn server(dir: &Path, extra: &str) -> PathBuf {
    let data = dir.join("data");
    crate::db::Database::open(&data).unwrap();
    crate::keys::load_or_create(&data).unwrap();
    let config = dir.join("partycast.toml");
    let toml = format!(
        "origin = \"https://chat.example.com\"\nserver_name = \"Friends\"\ndata_dir = '{}'\n\
         update_check = false\n{extra}",
        data.display()
    );
    std::fs::write(&config, toml).unwrap();
    config
}

fn offline() -> DoctorArgs {
    DoctorArgs {
        offline: true,
        ..DoctorArgs::default()
    }
}

async fn offline_report(config: &Path) -> Report {
    gather(Some(config), &offline(), &FakeHost::default(), &Offline).await
}

fn status(report: &Report, check: &str) -> Status {
    report
        .findings
        .iter()
        .find(|finding| finding.check == check)
        .unwrap_or_else(|| panic!("no {check} in {report:?}"))
        .status
}

#[tokio::test]
async fn a_healthy_chat_server_behind_a_proxy() {
    let dir = tempfile::tempdir().unwrap();
    let config = server(dir.path(), "");
    let args = DoctorArgs {
        offline: true,
        ..DoctorArgs::default()
    };
    let report = gather(Some(&config), &args, &FakeHost::default(), &Offline).await;
    for check in ["config", "database"] {
        assert_eq!(status(&report, check), Status::Pass, "{check}: {report:?}");
    }
    // File modes are a Unix check.
    let modes = if cfg!(unix) {
        Status::Pass
    } else {
        Status::Skip
    };
    assert_eq!(status(&report, "permissions"), modes);
    assert_eq!(status(&report, "certificate"), Status::Skip);
    assert_eq!(status(&report, "livekit"), Status::Skip);
    assert!(!report.failed(), "{}", report.text());
}

#[tokio::test]
async fn an_invalid_configuration_fails_and_names_the_key() {
    let dir = tempfile::tempdir().unwrap();
    let config = server(dir.path(), "colour = \"blue\"\n");
    let report = offline_report(&config).await;
    assert_eq!(status(&report, "config"), Status::Fail);
    assert!(report.text().contains("colour"), "{}", report.text());
    assert_eq!(
        status(&report, "database"),
        Status::Pass,
        "data checks still run"
    );
}

#[tokio::test]
async fn own_tls_without_a_certificate_and_dns_elsewhere_fail() {
    let dir = tempfile::tempdir().unwrap();
    let config = server(dir.path(), "[tls]\nlisten = \"127.0.0.1:1\"\n");
    let report = gather(
        Some(&config),
        &DoctorArgs::default(),
        &FakeHost::default(),
        &Public,
    )
    .await;
    assert_eq!(status(&report, "certificate"), Status::Fail);
    assert_eq!(status(&report, "https"), Status::Fail);
    assert_eq!(status(&report, "address"), Status::Pass);
    assert_eq!(status(&report, "dns"), Status::Fail);
    assert!(
        report.text().contains("pointing to 203.0.113.5"),
        "{}",
        report.text()
    );
}

#[tokio::test]
async fn never_prints_a_secret() {
    let dir = tempfile::tempdir().unwrap();
    let secret = "a-livekit-secret-that-is-long-enough-1234";
    let livekit = format!(
        "[media]\nvoice = true\n[livekit]\nmode = \"external\"\nurl = \"http://127.0.0.1:1\"\n\
         api_key = \"k\"\napi_secret = \"{secret}\"\n"
    );
    let config = server(dir.path(), &livekit);
    let mut report = offline_report(&config).await;
    report.add(report::Finding::fail(
        "planted",
        format!("an error quoting {secret}"),
        "x",
    ));
    report.redact(&secrets::collect(
        Some(&config),
        Some(&dir.path().join("data")),
    ));
    let json = serde_json::to_string(&report).unwrap();
    assert!(
        !json.contains(secret) && !report.text().contains(secret),
        "{json}"
    );
    assert_eq!(
        status(&report, "livekit"),
        Status::Fail,
        "nothing answers on port 1"
    );
}
