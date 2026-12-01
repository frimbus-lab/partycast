//! `partycast-server self-update`, for the static binaries from GitHub
//! Releases installed directly on a host. It downloads the release's binary
//! for this architecture, checks it against the release's SHA-256 checksums
//! and that it runs and reports that release, keeps the current executable as
//! `<executable>.previous`, and atomically replaces it; the operator restarts
//! the service. Containers are updated by pulling a new image instead, so it
//! refuses to run in one (ADR 0015).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, bail, ensure};
use hyper::body::Bytes;
use semver::Version;
use sha2::{Digest, Sha256};

use super::fetch::{Fetcher, Limits};
use super::github::{self, ReleaseSource};
use super::version;

/// A release binary is about 20 MiB; downloads may take a while on a slow
/// link.
const DOWNLOAD_LIMITS: Limits = Limits {
    timeout: Duration::from_mins(5),
    max_bytes: 128 * 1024 * 1024,
};
const CHECKSUM_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(30),
    max_bytes: 64 * 1024,
};

/// What `self-update` did.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// This build is the newest stable release, or newer.
    UpToDate { current: Version },
    /// The executable at `path` is already `installed`, but the running
    /// process is still `running`: an earlier `self-update` awaits a restart.
    AwaitingRestart {
        running: Version,
        installed: Version,
        path: PathBuf,
    },
    /// The executable at `path` is now `to`, and `from` is kept at
    /// `previous`; the running process is still `from`.
    Replaced {
        from: Version,
        to: Version,
        path: PathBuf,
        previous: PathBuf,
    },
}

/// The name of a release's binary for `arch` (`x86_64` or `aarch64`).
pub fn asset_name(version: &Version, arch: &str) -> String {
    format!("partycast-server-{version}-linux-{arch}")
}

/// The name of a release's checksums file, in `sha256sum` format.
pub fn checksums_name(version: &Version) -> String {
    format!("partycast-server-{version}.sha256")
}

/// Whether this process runs in a container: Docker and Podman leave marker
/// files, systemd-nspawn and Podman set `container`, Kubernetes sets
/// `KUBERNETES_SERVICE_HOST`.
pub fn in_container(exists: impl Fn(&Path) -> bool, env: impl Fn(&str) -> bool) -> bool {
    exists(Path::new("/.dockerenv"))
        || exists(Path::new("/run/.containerenv"))
        || env("container")
        || env("KUBERNETES_SERVICE_HOST")
}

/// Why this build cannot replace itself, if it cannot.
pub fn refusal(in_container: bool, release_build: bool) -> Option<&'static str> {
    if in_container {
        return Some(
            "self-update does not run in a container; pull the new image and recreate the \
             container instead (deploy/docker/README.md#updating)",
        );
    }
    if !release_build {
        return Some(
            "self-update replaces only the static Linux binaries from GitHub Releases; this \
             build came from elsewhere, so update it the way it was installed",
        );
    }
    None
}

/// Whether this binary is one of the release builds: static, for Linux.
pub const RELEASE_BUILD: bool = cfg!(all(target_os = "linux", target_env = "musl"));

/// The expected SHA-256 of `asset` in a `sha256sum` listing.
///
/// # Errors
/// Fails if the listing has no well-formed line for `asset`.
pub fn expected_digest(listing: &str, asset: &str) -> anyhow::Result<[u8; 32]> {
    let line = listing
        .lines()
        .filter_map(|line| line.split_once(char::is_whitespace))
        .find(|(_, name)| name.trim_start().trim_start_matches('*') == asset)
        .with_context(|| format!("the release's checksums do not list {asset}"))?;
    data_encoding::HEXLOWER_PERMISSIVE
        .decode(line.0.as_bytes())
        .ok()
        .and_then(|digest| <[u8; 32]>::try_from(digest).ok())
        .with_context(|| format!("the checksum of {asset} is malformed"))
}

/// Installs `binary`, release `to`, at `executable`, which must still be
/// the running release `from`. The new binary is written next to it with its
/// mode and, where allowed, its owner, and must run and report `to`; the
/// current executable is then kept as [`previous_path`], and the new one
/// renamed over it, so the path holds the old or the new binary at every
/// moment, never a partial one. Returns where the old one is kept.
///
/// # Errors
/// Fails, leaving `executable` unchanged, if the directory is not writable,
/// `binary` does not run here and report `to`, or `executable` no longer
/// reports `from`, which would make `.previous` lose the running release.
pub fn replace_executable(
    executable: &Path,
    binary: &[u8],
    from: &Version,
    to: &Version,
) -> anyhow::Result<PathBuf> {
    let directory = executable
        .parent()
        .context("the executable has no parent directory")?;
    let staged = stage(directory, binary, executable)?;
    check_reports(&staged, to)?;
    ensure!(
        reported_version(executable).ok().flatten().as_ref() == Some(from),
        "{} is no longer the running {from}: an earlier update awaits a restart; restart the \
         server, then update again. Nothing was changed",
        executable.display()
    );
    let previous = keep_previous(executable)?;
    sync_directory(directory)?;
    staged
        .persist(executable)
        .map_err(|error| error.error)
        .with_context(|| format!("cannot replace {}", executable.display()))?;
    sync_directory(directory)?;
    Ok(previous)
}

/// Where `self-update` keeps the executable it replaced: `<executable>.previous`.
pub fn previous_path(executable: &Path) -> PathBuf {
    let mut path = executable.as_os_str().to_owned();
    path.push(".previous");
    PathBuf::from(path)
}

/// Writes `binary` to a new file in `directory` with the mode and, where
/// allowed, the owner of `like`; it is removed again when the returned path
/// is dropped.
fn stage(directory: &Path, binary: &[u8], like: &Path) -> anyhow::Result<tempfile::TempPath> {
    let mut file = tempfile::Builder::new()
        .prefix(".partycast-server-")
        .suffix(".new")
        .tempfile_in(directory)
        .with_context(|| format!("cannot write to {}", directory.display()))?;
    file.write_all(binary)?;
    file.as_file().sync_all()?;
    copy_mode_and_owner(like, file.path())
        .with_context(|| format!("cannot give the new binary the mode of {}", like.display()))?;
    // Closed, so that it can run: Linux refuses to run a file open for writing.
    Ok(file.into_temp_path())
}

/// The release `binary --version` reports as `partycast-server <version>`,
/// or `None` when it prints anything else.
///
/// # Errors
/// Fails if `binary` cannot be run.
pub(crate) fn reported_version(binary: &Path) -> std::io::Result<Option<Version>> {
    let output = std::process::Command::new(binary)
        .arg("--version")
        .output()?;
    let printed = String::from_utf8_lossy(&output.stdout);
    let version = printed.trim().strip_prefix("partycast-server ");
    Ok(version
        .filter(|_| output.status.success())
        .and_then(|version| Version::parse(version).ok()))
}

/// Requires `binary` to run and report `to`.
fn check_reports(binary: &Path, to: &Version) -> anyhow::Result<()> {
    let reported = reported_version(binary).with_context(|| {
        format!("the downloaded {to} does not run on this host; nothing was changed")
    })?;
    ensure!(
        reported.as_ref() == Some(to),
        "the downloaded binary does not report `partycast-server {to}`; nothing was changed"
    );
    Ok(())
}

/// Keeps `executable` as [`previous_path`], replacing an older one: a hard
/// link, or a copy where the file system has none.
fn keep_previous(executable: &Path) -> anyhow::Result<PathBuf> {
    let previous = previous_path(executable);
    let kept = remove_if_present(&previous).and_then(|()| {
        std::fs::hard_link(executable, &previous)
            .or_else(|_| std::fs::copy(executable, &previous).map(drop))
    });
    kept.with_context(|| format!("cannot keep the current binary as {}", previous.display()))?;
    Ok(previous)
}

fn remove_if_present(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

/// Gives `to` the mode of `from` and, where allowed (as root), its owner.
#[cfg(unix)]
fn copy_mode_and_owner(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::MetadataExt;
    let metadata = std::fs::metadata(from)?;
    // Only root may give a file away; anyone else keeps it as their own.
    // Before the mode, which changing the owner may clear bits of.
    let _ = std::os::unix::fs::chown(to, Some(metadata.uid()), Some(metadata.gid()));
    std::fs::set_permissions(to, metadata.permissions())
}

#[cfg(not(unix))]
fn copy_mode_and_owner(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::set_permissions(to, std::fs::metadata(from)?.permissions())
}

/// Makes the directory's entries durable: the link to `.previous`, then the
/// rename over the executable.
#[cfg(unix)]
fn sync_directory(directory: &Path) -> anyhow::Result<()> {
    std::fs::File::open(directory)
        .and_then(|handle| handle.sync_all())
        .with_context(|| format!("cannot sync {}", directory.display()))
}

#[cfg(not(unix))]
fn sync_directory(_directory: &Path) -> anyhow::Result<()> {
    Ok(())
}

/// Where releases come from: the API for the newest version, and the base
/// URL of release downloads.
#[derive(Debug)]
pub struct Releases<'a, S> {
    pub source: &'a S,
    pub fetcher: &'a Fetcher,
    /// An asset of release `X.Y.Z` is at `<downloads>/vX.Y.Z/<asset>`.
    pub downloads: &'a str,
}

impl<S> Releases<'_, S> {
    fn asset_url(&self, release: &Version, asset: &str) -> String {
        format!("{}/v{release}/{asset}", self.downloads)
    }
}

/// Replaces `executable`, which runs `current`, with the newest stable
/// release for `arch`, if that is newer and no earlier replacement awaits a
/// restart.
///
/// # Errors
/// Fails if the newest release cannot be found or downloaded, its checksum
/// does not match, or the executable cannot be replaced.
pub async fn run<S: ReleaseSource>(
    releases: &Releases<'_, S>,
    current: &Version,
    arch: &str,
    executable: &Path,
) -> anyhow::Result<Outcome> {
    let Some(latest) = releases.source.latest().await? else {
        bail!("GitHub Releases has no stable release yet");
    };
    if !version::is_update(current, &latest) {
        return Ok(Outcome::UpToDate {
            current: current.clone(),
        });
    }
    if let Ok(Some(installed)) = reported_version(executable)
        && &installed != current
    {
        return Ok(Outcome::AwaitingRestart {
            running: current.clone(),
            installed,
            path: executable.to_path_buf(),
        });
    }
    let binary = download_verified(releases, &latest, arch).await?;
    let previous = replace_executable(executable, &binary, current, &latest)?;
    Ok(Outcome::Replaced {
        from: current.clone(),
        to: latest,
        path: executable.to_path_buf(),
        previous,
    })
}

/// Downloads release `latest`'s binary for `arch` and checks it against the
/// release's checksums.
async fn download_verified<S>(
    releases: &Releases<'_, S>,
    latest: &Version,
    arch: &str,
) -> anyhow::Result<Bytes> {
    let asset = asset_name(latest, arch);
    let checksums_url = releases.asset_url(latest, &checksums_name(latest));
    let listing = releases
        .fetcher
        .get(&checksums_url, "text/plain", CHECKSUM_LIMITS)
        .await?;
    let expected = expected_digest(&String::from_utf8_lossy(&listing), &asset)?;
    let binary_url = releases.asset_url(latest, &asset);
    let binary = releases
        .fetcher
        .get(&binary_url, "application/octet-stream", DOWNLOAD_LIMITS)
        .await?;
    ensure!(
        Sha256::digest(&binary).as_slice() == expected,
        "the downloaded {asset} does not match the release's checksum; nothing was changed"
    );
    Ok(binary)
}

/// The project's releases on GitHub.
pub fn github_releases(github: &github::GitHub) -> Releases<'_, github::GitHub> {
    Releases {
        source: github,
        fetcher: github.fetcher(),
        downloads: github::DOWNLOADS,
    }
}

#[cfg(test)]
mod tests;
