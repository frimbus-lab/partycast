//! The self-hosting commands (ADR 0026) as hosts run them. `setup` is run
//! only in forms that read nothing from the host and change nothing.

use std::path::Path;
use std::process::Output;

fn server(args: &[&str], config: Option<&Path>) -> Output {
    let mut command = std::process::Command::new(env!("CARGO_BIN_EXE_partycast-server"));
    if let Some(config) = config {
        command.arg("--config").arg(config);
    }
    command
        .args(args)
        .env_remove("PARTYCAST_CONFIG")
        .output()
        .unwrap()
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

/// A chat-only configuration on a new data directory in `dir`.
fn configured(dir: &Path) -> std::path::PathBuf {
    let config = dir.join("partycast.toml");
    let toml = format!(
        "origin = \"https://chat.example.com\"\nserver_name = \"CLI\"\ndata_dir = '{}'\n\
         update_check = false\n",
        dir.join("data").display()
    );
    std::fs::write(&config, toml).unwrap();
    config
}

#[test]
fn doctor_reports_as_json_and_fails_without_data() {
    let dir = tempfile::tempdir().unwrap();
    let config = configured(dir.path());
    let output = server(&["doctor", "--offline", "--json"], Some(&config));
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    let findings = report["findings"].as_array().unwrap();
    assert_eq!(findings[0]["check"], "config");
    assert_eq!(findings[0]["status"], "pass");
    assert!(!output.status.success(), "the data directory is missing");
    let text_output = server(&["doctor", "--offline"], Some(&config));
    assert!(
        text(&text_output.stdout).contains("FAIL data"),
        "{}",
        text(&text_output.stdout)
    );
}

#[test]
fn doctor_checks_the_database_alone_when_asked() {
    let dir = tempfile::tempdir().unwrap();
    let config = configured(dir.path());
    std::fs::create_dir_all(dir.path().join("data")).unwrap();
    let output = server(&["doctor", "--database-only"], Some(&config));
    let finding: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(finding["check"], "database");
    assert_eq!(finding["status"], "warn", "no database yet");
}

#[cfg(unix)]
#[test]
fn setup_prints_the_unit_and_otherwise_needs_root() {
    let flags = [
        "setup",
        "--yes",
        "--hostname",
        "chat.example.com",
        "--server-name",
        "CLI",
        "--voice",
        "false",
    ];
    let printed = server(&[&flags[..], &["--print-unit"]].concat(), None);
    assert!(printed.status.success(), "{}", text(&printed.stderr));
    assert!(text(&printed.stdout).contains("[Service]\nType=exec\nUser=partycast\n"));
    if !rustix::process::geteuid().is_root() {
        let refused = server(&flags, None);
        assert!(
            text(&refused.stderr).contains("run it as root"),
            "{}",
            text(&refused.stderr)
        );
    }
}

#[test]
fn probe_reports_a_name_that_does_not_resolve() {
    let output = server(&["probe", "partycast.invalid", "--json"], None);
    assert!(!output.status.success());
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["findings"][0]["check"], "dns");
    assert_eq!(report["findings"][0]["status"], "fail");
}

#[test]
fn rollback_refuses_builds_that_are_not_releases() {
    let dir = tempfile::tempdir().unwrap();
    let output = server(&["rollback", "--yes"], Some(&configured(dir.path())));
    assert!(!output.status.success());
    let error = text(&output.stderr);
    assert!(
        error.contains("rollback") || error.contains("previous release"),
        "{error}"
    );
}

#[cfg(not(unix))]
#[test]
fn setup_says_it_needs_a_linux_host() {
    let output = server(&["setup", "--dry-run"], None);
    assert!(!output.status.success());
    assert!(
        text(&output.stderr).contains("Linux"),
        "{}",
        text(&output.stderr)
    );
}
