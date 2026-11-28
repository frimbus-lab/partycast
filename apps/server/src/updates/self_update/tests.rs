use axum::Router;
use axum::routing::get;
use sha2::{Digest, Sha256};

use super::*;
use crate::updates::fetch::tests::{fetcher, serve};

fn version(text: &str) -> Version {
    Version::parse(text).unwrap()
}

struct Fixed(Option<Version>);

impl ReleaseSource for Fixed {
    fn latest(&self) -> impl Future<Output = anyhow::Result<Option<Version>>> + Send {
        std::future::ready(Ok(self.0.clone()))
    }
}

fn hex(bytes: &[u8]) -> String {
    data_encoding::HEXLOWER.encode(bytes)
}

#[test]
fn assets_are_named_by_version_and_architecture() {
    let release = version("1.4.0");
    assert_eq!(
        asset_name(&release, "aarch64"),
        "partycast-server-1.4.0-linux-aarch64"
    );
    assert_eq!(checksums_name(&release), "partycast-server-1.4.0.sha256");
}

#[test]
fn the_checksum_comes_from_the_assets_own_line() {
    let digest = [7u8; 32];
    let listing = format!(
        "{}  partycast-server-1.4.0-linux-x86_64\n{} *partycast-server-1.4.0-linux-aarch64\n",
        "0".repeat(64),
        hex(&digest)
    );
    let found = expected_digest(&listing, "partycast-server-1.4.0-linux-aarch64").unwrap();
    assert_eq!(found, digest);
    assert!(expected_digest(&listing, "partycast-server-1.4.0-linux-riscv64").is_err());
    assert!(expected_digest("abc  file\n", "file").is_err());
    let not_hex = format!("{}  file\n", "g".repeat(64));
    assert!(expected_digest(&not_hex, "file").is_err());
}

#[test]
fn containers_are_recognized_by_markers_or_environment() {
    let none = |_: &Path| false;
    let unset = |_: &str| false;
    assert!(!in_container(none, unset));
    assert!(in_container(|path| path == Path::new("/.dockerenv"), unset));
    assert!(in_container(
        |path| path == Path::new("/run/.containerenv"),
        unset
    ));
    assert!(in_container(none, |name| name == "container"));
    assert!(in_container(none, |name| name == "KUBERNETES_SERVICE_HOST"));
}

#[test]
fn only_release_binaries_outside_containers_replace_themselves() {
    assert!(refusal(false, true).is_none());
    assert!(refusal(true, true).unwrap().contains("container"));
    assert!(
        refusal(false, false)
            .unwrap()
            .contains("static Linux binaries")
    );
}

/// A stand-in release binary: a script that reports `version` as the real
/// one does.
fn reporting(version: &str) -> Vec<u8> {
    format!("#!/bin/sh\necho 'partycast-server {version}'\n").into_bytes()
}

fn entries(dir: &Path) -> usize {
    std::fs::read_dir(dir).unwrap().count()
}

#[cfg(unix)]
fn mode(path: &Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).unwrap().permissions().mode() & 0o7777
}

#[cfg(unix)]
#[test]
fn replacing_keeps_the_old_binary_and_its_mode() {
    let (dir, executable) = old_executable();
    let new = reporting("1.4.0");
    let previous =
        replace_executable(&executable, &new, &version("1.3.0"), &version("1.4.0")).unwrap();
    assert_eq!(std::fs::read(&executable).unwrap(), new);
    assert_eq!(mode(&executable), 0o750);
    assert_eq!(previous, dir.path().join("partycast-server.previous"));
    assert_eq!(std::fs::read(&previous).unwrap(), reporting("1.3.0"));
    assert_eq!(entries(dir.path()), 2);
    // After a restart into 1.4.0, the next update keeps 1.4.0 instead.
    let newer = reporting("1.5.0");
    replace_executable(&executable, &newer, &version("1.4.0"), &version("1.5.0")).unwrap();
    assert_eq!(std::fs::read(&previous).unwrap(), new);
}

#[cfg(unix)]
#[test]
fn a_binary_that_reports_another_version_or_does_not_run_changes_nothing() {
    let (dir, executable) = old_executable();
    let (from, to) = (version("1.3.0"), version("1.4.0"));
    let error = replace_executable(&executable, &reporting("1.3.9"), &from, &to);
    let error = error.unwrap_err().to_string();
    assert!(
        error.contains("does not report `partycast-server 1.4.0`"),
        "{error}"
    );
    let error = replace_executable(&executable, b"\x7fELF garbage", &from, &to);
    let error = error.unwrap_err().to_string();
    assert!(error.contains("nothing was changed"), "{error}");
    assert_eq!(std::fs::read(&executable).unwrap(), reporting("1.3.0"));
    assert_eq!(entries(dir.path()), 1);
}

#[cfg(unix)]
#[test]
fn the_previous_binary_is_never_replaced_by_one_that_is_not_running() {
    let (dir, executable) = old_executable();
    let (from, to) = (version("1.3.0"), version("1.4.0"));
    replace_executable(&executable, &reporting("1.4.0"), &from, &to).unwrap();
    // The server still runs 1.3.0: a second replacement must keep it.
    let error = replace_executable(&executable, &reporting("1.4.0"), &from, &to);
    let error = error.unwrap_err().to_string();
    assert!(error.contains("awaits a restart"), "{error}");
    assert_eq!(
        std::fs::read(previous_path(&executable)).unwrap(),
        reporting("1.3.0")
    );
    assert_eq!(entries(dir.path()), 2);
}

/// Serves release 1.4.0, whose binary is `binary` and whose checksums file
/// lists the digest of `listed` for it, and returns the downloads base.
async fn release_server(binary: Vec<u8>, listed: &[u8]) -> String {
    let listing = format!(
        "{}  partycast-server-1.4.0-linux-x86_64\n",
        hex(&Sha256::digest(listed))
    );
    let router = Router::new()
        .route(
            "/v1.4.0/partycast-server-1.4.0.sha256",
            get(move || async move { listing }),
        )
        .route(
            "/v1.4.0/partycast-server-1.4.0-linux-x86_64",
            get(move || async move { binary }),
        );
    serve(router).await
}

/// Runs a self-update of a 1.3.0 `executable` against `downloads`.
async fn update(downloads: &str, latest: &str, executable: &Path) -> anyhow::Result<Outcome> {
    let fetcher = fetcher();
    let source = Fixed(Some(version(latest)));
    let releases = Releases {
        source: &source,
        fetcher: &fetcher,
        downloads,
    };
    run(&releases, &version("1.3.0"), "x86_64", executable).await
}

/// A release 1.3.0 executable, runnable by its owner and group only.
fn old_executable() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let executable = dir.path().join("partycast-server");
    std::fs::write(&executable, reporting("1.3.0")).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o750)).unwrap();
    }
    (dir, executable)
}

// The stand-in binary is a shell script.
#[cfg(unix)]
#[tokio::test]
async fn a_newer_release_replaces_the_executable() {
    let downloads = release_server(reporting("1.4.0"), &reporting("1.4.0")).await;
    let (_dir, executable) = old_executable();
    let outcome = update(&downloads, "1.4.0", &executable).await.unwrap();
    let expected = Outcome::Replaced {
        from: version("1.3.0"),
        to: version("1.4.0"),
        path: executable.clone(),
        previous: previous_path(&executable),
    };
    assert_eq!(outcome, expected);
    assert_eq!(std::fs::read(&executable).unwrap(), reporting("1.4.0"));
}

#[cfg(unix)]
#[tokio::test]
async fn a_second_update_before_the_restart_downloads_nothing() {
    let downloads = release_server(reporting("1.4.0"), &reporting("1.4.0")).await;
    let (_dir, executable) = old_executable();
    update(&downloads, "1.4.0", &executable).await.unwrap();
    let outcome = update("http://127.0.0.1:9", "1.4.0", &executable).await;
    let expected = Outcome::AwaitingRestart {
        running: version("1.3.0"),
        installed: version("1.4.0"),
        path: executable.clone(),
    };
    assert_eq!(outcome.unwrap(), expected);
    let previous = std::fs::read(previous_path(&executable)).unwrap();
    assert_eq!(previous, reporting("1.3.0"));
}

#[tokio::test]
async fn a_checksum_mismatch_changes_nothing() {
    let downloads = release_server(b"tampered".to_vec(), &reporting("1.4.0")).await;
    let (dir, executable) = old_executable();
    let error = update(&downloads, "1.4.0", &executable).await.unwrap_err();
    assert!(error.to_string().contains("does not match"), "{error:#}");
    assert_eq!(std::fs::read(&executable).unwrap(), reporting("1.3.0"));
    assert_eq!(entries(dir.path()), 1);
}

#[tokio::test]
async fn an_up_to_date_build_downloads_nothing() {
    let (_dir, executable) = old_executable();
    let outcome = update("http://127.0.0.1:9", "1.3.0", &executable)
        .await
        .unwrap();
    assert_eq!(
        outcome,
        Outcome::UpToDate {
            current: version("1.3.0")
        }
    );
    assert_eq!(std::fs::read(&executable).unwrap(), reporting("1.3.0"));
}

#[tokio::test]
async fn a_missing_asset_is_an_error() {
    let downloads = release_server(reporting("1.4.0"), &reporting("1.4.0")).await;
    let (_dir, executable) = old_executable();
    let source = Fixed(None);
    let fetcher = fetcher();
    let releases = Releases {
        source: &source,
        fetcher: &fetcher,
        downloads: &downloads,
    };
    let error = run(&releases, &version("1.3.0"), "riscv64", &executable).await;
    assert!(error.unwrap_err().to_string().contains("no stable release"));
    let releases = Releases {
        source: &Fixed(Some(version("1.4.0"))),
        ..releases
    };
    let error = run(&releases, &version("1.3.0"), "riscv64", &executable).await;
    assert!(error.unwrap_err().to_string().contains("do not list"));
}
