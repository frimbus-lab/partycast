//! HTTPS requests to GitHub: a plain `User-Agent` and nothing else that
//! identifies the server, a time limit, a size limit and a few redirects.

use std::time::Duration;

use anyhow::{Context, bail};
use http_body_util::{BodyExt, Empty, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::header::{ACCEPT, LOCATION, USER_AGENT};
use hyper::{Request, Response, StatusCode, Uri};
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;

use super::version::CURRENT;

/// How many redirects a request follows; release downloads take one.
const MAX_REDIRECTS: usize = 5;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);

/// A status other than `200 OK`, which callers may look for with
/// `anyhow::Error::downcast_ref`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HttpStatus(pub StatusCode);

impl std::fmt::Display for HttpStatus {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "answered {}", self.0)
    }
}

impl std::error::Error for HttpStatus {}

/// A client for GET requests.
#[derive(Debug, Clone)]
pub struct Fetcher {
    client: Client<HttpsConnector<HttpConnector>, Empty<Bytes>>,
    /// Whether `http://` URLs are allowed, for tests against a local server.
    allow_http: bool,
}

/// What one request may take: its time and its body's size.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub timeout: Duration,
    pub max_bytes: usize,
}

impl Fetcher {
    /// A client that trusts the system's CA certificates.
    ///
    /// # Errors
    /// Fails if the system's certificates cannot be read.
    pub fn new() -> anyhow::Result<Self> {
        let mut http = HttpConnector::new();
        http.set_connect_timeout(Some(CONNECT_TIMEOUT));
        http.enforce_http(false);
        let https = hyper_rustls::HttpsConnectorBuilder::new()
            .with_provider_and_native_roots(rustls::crypto::ring::default_provider())
            .context("cannot load the system's CA certificates")?
            .https_or_http()
            .enable_http1()
            .wrap_connector(http);
        let client = Client::builder(TokioExecutor::new()).build(https);
        Ok(Self {
            client,
            allow_http: false,
        })
    }

    /// Also allows `http://` URLs. Only tests use it.
    #[cfg(test)]
    #[must_use]
    pub fn allowing_http(self) -> Self {
        Self {
            allow_http: true,
            ..self
        }
    }

    /// GETs `url`, following redirects, and returns the body of a `200`.
    ///
    /// # Errors
    /// Fails on a network error, a status other than `200`, a body over
    /// `limits.max_bytes`, or when `limits.timeout` passes.
    pub async fn get(&self, url: &str, accept: &str, limits: Limits) -> anyhow::Result<Bytes> {
        tokio::time::timeout(limits.timeout, self.follow(url, accept, limits.max_bytes))
            .await
            .with_context(|| format!("{url} did not answer within {:?}", limits.timeout))?
    }

    async fn follow(&self, url: &str, accept: &str, max_bytes: usize) -> anyhow::Result<Bytes> {
        let mut uri: Uri = url
            .parse()
            .with_context(|| format!("`{url}` is not a URL"))?;
        self.check_scheme(&uri)?;
        for _ in 0..=MAX_REDIRECTS {
            let response = self.send(&uri, accept).await?;
            let status = response.status();
            if status.is_redirection() {
                let target = redirect_target(&uri, response.headers().get(LOCATION))?;
                uri = self.next_hop(&uri, target)?;
                continue;
            }
            if status != StatusCode::OK {
                return Err(anyhow::Error::new(HttpStatus(status)).context(format!("{uri}")));
            }
            let body = Limited::new(response.into_body(), max_bytes)
                .collect()
                .await
                .map_err(|error| anyhow::anyhow!("cannot read the answer from {uri}: {error}"))?;
            return Ok(body.to_bytes());
        }
        bail!("{url} redirected more than {MAX_REDIRECTS} times")
    }

    /// Sends one GET to `uri`, with only the `User-Agent` and `Accept`.
    async fn send(&self, uri: &Uri, accept: &str) -> anyhow::Result<Response<Incoming>> {
        let request = Request::get(uri)
            .header(USER_AGENT, format!("partycast-server/{CURRENT}"))
            .header(ACCEPT, accept)
            .body(Empty::new())?;
        self.client
            .request(request)
            .await
            .with_context(|| format!("cannot reach {}", uri.host().unwrap_or("the server")))
    }

    fn check_scheme(&self, uri: &Uri) -> anyhow::Result<()> {
        match uri.scheme_str() {
            Some("https") => Ok(()),
            Some("http") if self.allow_http => Ok(()),
            _ => bail!("refusing {uri}: only https:// URLs are fetched"),
        }
    }

    /// The redirect from `from` to `target`, if allowed: never from https://
    /// down to another scheme, even where tests allow http://.
    fn next_hop(&self, from: &Uri, target: Uri) -> anyhow::Result<Uri> {
        if from.scheme_str() == Some("https") && target.scheme_str() != Some("https") {
            bail!("refusing the redirect from {from} to {target}: it leaves https://");
        }
        self.check_scheme(&target)?;
        Ok(target)
    }
}

/// Where a redirect from `from` leads: an absolute URL, or a path on the
/// same host.
fn redirect_target(
    from: &Uri,
    location: Option<&hyper::header::HeaderValue>,
) -> anyhow::Result<Uri> {
    let location = location
        .and_then(|value| value.to_str().ok())
        .with_context(|| format!("{from} redirected without a location"))?;
    let target: Uri = location
        .parse()
        .with_context(|| format!("{from} redirected to `{location}`, which is not a URL"))?;
    if target.scheme().is_some() {
        return Ok(target);
    }
    let mut parts = target.into_parts();
    parts.scheme = from.scheme().cloned();
    parts.authority = from.authority().cloned();
    Uri::from_parts(parts).with_context(|| format!("{from} redirected to `{location}`"))
}

#[cfg(test)]
pub(crate) mod tests;
