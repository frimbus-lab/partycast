use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use axum::Router;
use axum::http::StatusCode;
use axum::routing::get;

use super::fetch::tests::{fetcher, serve};
use super::*;

fn version(text: &str) -> Version {
    Version::parse(text).unwrap()
}

/// Answers each check with the next of its answers, repeating the last.
struct Scripted {
    answers: Mutex<Vec<anyhow::Result<Option<Version>>>>,
    calls: Arc<AtomicUsize>,
}

impl Scripted {
    fn new(answers: Vec<anyhow::Result<Option<Version>>>) -> (Self, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let answers = Mutex::new(answers.into_iter().rev().collect());
        (
            Self {
                answers,
                calls: Arc::clone(&calls),
            },
            calls,
        )
    }
}

impl Scripted {
    fn next(&self) -> anyhow::Result<Option<Version>> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let mut answers = self.answers.lock().unwrap();
        if answers.len() > 1 {
            return answers.pop().unwrap();
        }
        match answers.last() {
            Some(Ok(latest)) => Ok(latest.clone()),
            _ => Err(anyhow::anyhow!("offline")),
        }
    }
}

impl ReleaseSource for Scripted {
    fn latest(&self) -> impl Future<Output = anyhow::Result<Option<Version>>> + Send {
        std::future::ready(self.next())
    }
}

#[test]
fn each_new_version_is_announced_once() {
    let updates = Updates::with_current(true, version("0.2.0"));
    assert!(!updates.record(Some(version("0.2.0")), 1));
    assert!(updates.record(Some(version("0.3.0")), 2));
    assert!(!updates.record(Some(version("0.3.0")), 3));
    assert!(updates.record(Some(version("0.3.1")), 4));
    assert!(!updates.record(None, 5));
}

#[test]
fn the_status_says_whether_the_latest_release_is_newer() {
    let updates = Updates::with_current(true, version("0.2.0"));
    let unknown = updates.status();
    assert_eq!(
        (unknown.current.as_str(), unknown.latest, unknown.checked_at),
        ("0.2.0", None, None)
    );
    assert!(unknown.update_check && !unknown.update_available);
    updates.record(Some(version("0.3.0")), 100);
    let newer = updates.status();
    assert_eq!(newer.latest.as_deref(), Some("0.3.0"));
    assert_eq!(newer.checked_at, Some(100));
    assert!(newer.update_available);
    updates.record(Some(version("0.1.0")), 200);
    assert!(!updates.status().update_available);
}

#[tokio::test(start_paused = true)]
async fn checks_run_at_start_and_then_every_interval() {
    let (source, calls) = Scripted::new(vec![Ok(Some(version("0.3.0")))]);
    let updates = Updates::with_current(true, version("0.2.0"));
    let interval = Duration::from_hours(24);
    let task = spawn_checks(&updates, source, interval);
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert!(updates.status().update_available);
    tokio::time::sleep(Duration::from_hours(23)).await;
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    tokio::time::sleep(Duration::from_hours(1)).await;
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    tokio::time::sleep(interval).await;
    assert_eq!(calls.load(Ordering::SeqCst), 3);
    task.abort();
}

#[tokio::test(start_paused = true)]
async fn a_failed_check_keeps_what_was_known_and_retries() {
    let answers = vec![Ok(Some(version("0.3.0"))), Err(anyhow::anyhow!("offline"))];
    let (source, calls) = Scripted::new(answers);
    let updates = Updates::with_current(true, version("0.2.0"));
    let task = spawn_checks(&updates, source, Duration::from_mins(1));
    tokio::time::sleep(Duration::from_secs(90)).await;
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    let status = updates.status();
    assert_eq!(status.latest.as_deref(), Some("0.3.0"));
    assert!(status.update_available);
    tokio::time::sleep(Duration::from_mins(1)).await;
    assert_eq!(calls.load(Ordering::SeqCst), 3);
    task.abort();
}

#[tokio::test]
async fn checks_that_are_off_never_start() {
    let updates = Updates::with_current(false, version("0.2.0"));
    assert!(start(&updates).is_none());
    assert!(!updates.status().update_check);
}

#[tokio::test]
async fn checks_that_cannot_run_are_reported_as_off() {
    let updates = Updates::with_current(true, version("0.2.0"));
    assert!(updates.enabled() && updates.status().update_check);
    let started = start_with(&updates, || anyhow::bail!("no CA certificates"));
    assert!(started.is_none());
    assert!(!updates.enabled());
    assert!(!updates.status().update_check);
}

/// GitHub's releases API on a local server, answering `status` and `body`.
async fn github_answering(status: StatusCode, body: &'static str) -> GitHub {
    let router = Router::new().route("/latest", get(move || async move { (status, body) }));
    GitHub::at(fetcher(), &format!("{}/latest", serve(router).await))
}

#[tokio::test]
async fn github_releases_name_the_newest_stable_version() {
    let release = r#"{"tag_name": "v1.4.0", "draft": false, "prerelease": false, "assets": []}"#;
    let github = github_answering(StatusCode::OK, release).await;
    assert_eq!(github.latest().await.unwrap(), Some(version("1.4.0")));
    let candidate = r#"{"tag_name": "v1.5.0-rc.1", "prerelease": true}"#;
    let github = github_answering(StatusCode::OK, candidate).await;
    assert_eq!(github.latest().await.unwrap(), None);
}

#[tokio::test]
async fn a_repository_without_releases_has_no_latest_version() {
    let github = github_answering(StatusCode::NOT_FOUND, r#"{"message": "Not Found"}"#).await;
    assert_eq!(github.latest().await.unwrap(), None);
}

#[tokio::test]
async fn unexpected_answers_are_errors() {
    let github = github_answering(StatusCode::OK, "<html>").await;
    assert!(github.latest().await.is_err());
    let github = github_answering(StatusCode::FORBIDDEN, "rate limited").await;
    assert!(github.latest().await.is_err());
}

#[test]
fn release_notes_link_to_the_tag() {
    assert_eq!(
        github::notes_url(&version("1.4.0")),
        "https://github.com/frimbus-lab/partycast/releases/tag/v1.4.0"
    );
}

#[test]
fn every_github_url_names_the_project() {
    assert_eq!(
        github::LATEST_RELEASE_API,
        "https://api.github.com/repos/frimbus-lab/partycast/releases/latest"
    );
    assert_eq!(
        github::DOWNLOADS,
        "https://github.com/frimbus-lab/partycast/releases/download"
    );
    assert!(github::UPDATE_GUIDE.starts_with("https://github.com/frimbus-lab/partycast/blob/"));
}
