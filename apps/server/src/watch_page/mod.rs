//! The watch page: what a watch link `<origin>/watch#<code>` opens in a
//! browser, where a guest watches a member's screen share without the app
//! (issue #85). The page is a small web application built from `apps/watch`
//! and embedded in the binary at compile time (`build.rs`); a build without
//! it serves a placeholder that says so.
//!
//! Every guest gets the same bytes. The code is in the link's fragment, which
//! browsers do not send, so the server never sees it here: the page sends it
//! only in the body of its token request.

mod files;
mod policy;

use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::map_response_with_state;
use axum::response::{IntoResponse, Response};
use axum::routing::any;

pub use self::files::Built;
use crate::http::AppState;

/// Hashed assets never change under their name.
const IMMUTABLE: &str = "public, max-age=31536000, immutable";

/// The page's files and the headers they are served with.
#[derive(Debug)]
pub struct WatchPage {
    files: Option<&'static Built>,
    headers: HeaderMap,
}

impl WatchPage {
    /// The page this binary carries, for the server `state` describes: its
    /// policy allows the LiveKit URL its discovery document names, which the
    /// watch-token endpoint gives the page, so the two cannot disagree.
    pub fn for_server(state: &AppState) -> Self {
        let livekit_url = state.livekit_url();
        let origin = state.identity.origin().as_str();
        Self::with_files(origin, livekit_url.as_deref(), files::built())
    }

    /// `files`, or the placeholder for `None`, for a server at `origin` with
    /// the LiveKit at `livekit_url`.
    pub fn with_files(
        origin: &str,
        livekit_url: Option<&str>,
        files: Option<&'static Built>,
    ) -> Self {
        Self {
            files,
            headers: policy::security_headers(origin, livekit_url),
        }
    }
}

/// `/watch`, `/watch/` and everything under `/watch/`, any method, with the
/// page's headers on every response.
pub fn router<S: Clone + Send + Sync + 'static>(page: Arc<WatchPage>) -> Router<S> {
    Router::new()
        .route("/watch", any(index))
        .route("/watch/", any(index))
        .route("/watch/third-party-notices.txt", any(notices))
        .route("/watch/assets/{name}", any(asset))
        .route("/watch/{*rest}", any(not_found))
        .layer(map_response_with_state(Arc::clone(&page), with_headers))
        .with_state(page)
}

async fn with_headers(State(page): State<Arc<WatchPage>>, mut response: Response) -> Response {
    let headers = response.headers_mut();
    for (name, value) in &page.headers {
        headers.insert(name, value.clone());
    }
    response
}

async fn index(State(page): State<Arc<WatchPage>>, method: Method) -> Response {
    let body = page.files.map_or(files::PLACEHOLDER, |built| built.index);
    file(&method, body, "index.html", "no-store")
}

async fn notices(State(page): State<Arc<WatchPage>>, method: Method) -> Response {
    match page.files {
        Some(built) => file(&method, built.notices, "notices.txt", "no-store"),
        None => missing(),
    }
}

async fn asset(
    State(page): State<Arc<WatchPage>>,
    Path(name): Path<String>,
    method: Method,
) -> Response {
    match page.files.and_then(|built| built.asset(&name)) {
        Some(body) => file(&method, body, &name, IMMUTABLE),
        None => missing(),
    }
}

async fn not_found() -> Response {
    missing()
}

/// `body` as a file named `name` for `GET` and `HEAD`, cached as `cache`
/// says; other methods are not allowed.
fn file(method: &Method, body: &'static [u8], name: &str, cache: &'static str) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return (
            StatusCode::METHOD_NOT_ALLOWED,
            [(axum::http::header::ALLOW, "GET, HEAD")],
            page_response(files::NOT_FOUND),
        )
            .into_response();
    }
    let headers = [
        (CONTENT_TYPE, files::content_type(name)),
        (CACHE_CONTROL, HeaderValue::from_static(cache)),
    ];
    (headers, body).into_response()
}

/// The not-found page.
fn missing() -> Response {
    (StatusCode::NOT_FOUND, page_response(files::NOT_FOUND)).into_response()
}

/// A small HTML page that is never cached.
fn page_response(body: &'static [u8]) -> Response {
    let headers = [
        (CONTENT_TYPE, files::content_type("page.html")),
        (CACHE_CONTROL, HeaderValue::from_static("no-store")),
    ];
    (headers, body).into_response()
}

#[cfg(test)]
mod tests;
