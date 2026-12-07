//! The watch page through the real router. The page's own routes and headers
//! are tested in `src/watch_page/tests.rs`; this checks that the server
//! mounts them, with the page this binary carries or the placeholder.

use axum::body::Body;
use axum::http::header::{CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE};
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use tower::ServiceExt;

mod common;

use common::Server;

async fn get(server: &Server, path: &str) -> (StatusCode, axum::http::HeaderMap, String) {
    let request = Request::get(path).body(Body::empty()).unwrap();
    let response = (partycast_server::http::router(server.state.clone()))
        .oneshot(request)
        .await
        .unwrap();
    let (parts, body) = response.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    (
        parts.status,
        parts.headers,
        String::from_utf8_lossy(&body).into_owned(),
    )
}

#[tokio::test]
async fn the_server_serves_the_watch_page_with_its_policy() {
    let server = Server::new();
    let (status, headers, body) = get(&server, "/watch").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[CONTENT_TYPE], "text/html; charset=utf-8");
    assert_eq!(headers[CACHE_CONTROL], "no-store");
    let policy = headers[CONTENT_SECURITY_POLICY].to_str().unwrap();
    assert!(policy.starts_with("default-src 'none';"), "{policy}");
    assert!(body.starts_with("<!doctype html>"), "{body}");
}

#[tokio::test]
async fn unknown_paths_under_watch_get_its_not_found_page() {
    let server = Server::new();
    let (status, headers, body) = get(&server, "/watch/missing").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(headers.contains_key(CONTENT_SECURITY_POLICY));
    assert!(body.contains("/watch#"), "{body}");
}
