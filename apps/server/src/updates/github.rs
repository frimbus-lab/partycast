//! The newest release on the project's GitHub Releases.

use std::time::Duration;

use anyhow::Context;
use hyper::StatusCode;
use semver::Version;
use serde::Deserialize;

use super::fetch::{Fetcher, HttpStatus, Limits};
use super::version::stable_from_tag;

/// `owner/name` of the project's repository on GitHub, where every release
/// is published. Macros, so that `concat!` can build the URLs below.
macro_rules! repository {
    () => {
        "frimbus-lab/partycast"
    };
}

/// A page of the repository on github.com.
macro_rules! on_github {
    ($path:literal) => {
        concat!("https://github.com/", repository!(), $path)
    };
}

/// The project's repository on GitHub, as `owner/name`.
pub const REPOSITORY_SLUG: &str = repository!();
/// The project's repository on GitHub.
pub const REPOSITORY: &str = on_github!("");
/// How to update a server, for operators.
pub const UPDATE_GUIDE: &str = on_github!("/blob/main/deploy/docker/README.md#updating");
/// How to roll an update back, for operators.
pub const ROLLBACK_GUIDE: &str = on_github!("/blob/main/deploy/docker/README.md#rolling-back");
/// The base of release download URLs: an asset of release `X.Y.Z` is at
/// `<base>/vX.Y.Z/<asset>`.
pub const DOWNLOADS: &str = on_github!("/releases/download");
/// GitHub's answer for the newest release that is neither a draft nor a
/// pre-release.
pub const LATEST_RELEASE_API: &str = concat!(
    "https://api.github.com/repos/",
    repository!(),
    "/releases/latest"
);

/// The release metadata, with its list of assets, stays far below this.
const API_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(15),
    max_bytes: 1024 * 1024,
};

/// Where the newest release comes from: GitHub, or a stand-in in tests.
pub trait ReleaseSource: Send + Sync + 'static {
    /// The newest stable release, or `None` when there is none yet.
    fn latest(&self) -> impl Future<Output = anyhow::Result<Option<Version>>> + Send;
}

/// GitHub's releases API.
#[derive(Debug, Clone)]
pub struct GitHub {
    fetcher: Fetcher,
    url: String,
}

#[derive(Debug, Deserialize)]
struct ReleaseJson {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

impl GitHub {
    /// The project's releases.
    ///
    /// # Errors
    /// Fails if the system's CA certificates cannot be read.
    pub fn new() -> anyhow::Result<Self> {
        Ok(Self::at(Fetcher::new()?, LATEST_RELEASE_API))
    }

    /// The releases API at `url`, through `fetcher`.
    pub fn at(fetcher: Fetcher, url: &str) -> Self {
        Self {
            fetcher,
            url: url.to_owned(),
        }
    }

    pub fn fetcher(&self) -> &Fetcher {
        &self.fetcher
    }
}

impl ReleaseSource for GitHub {
    async fn latest(&self) -> anyhow::Result<Option<Version>> {
        let body = match self
            .fetcher
            .get(&self.url, "application/vnd.github+json", API_LIMITS)
            .await
        {
            Ok(body) => body,
            // A repository without a published release yet, or not public.
            Err(error) if error.downcast_ref() == Some(&HttpStatus(StatusCode::NOT_FOUND)) => {
                tracing::info!(
                    url = %self.url,
                    "GitHub Releases has no published release (404): none is out yet, or the \
                     repository is not public"
                );
                return Ok(None);
            }
            Err(error) => return Err(error),
        };
        let release: ReleaseJson =
            serde_json::from_slice(&body).context("GitHub answered with an unexpected release")?;
        if release.draft || release.prerelease {
            return Ok(None);
        }
        Ok(stable_from_tag(&release.tag_name))
    }
}

/// The release notes of `version` on GitHub.
pub fn notes_url(version: &Version) -> String {
    format!("{REPOSITORY}/releases/tag/v{version}")
}
