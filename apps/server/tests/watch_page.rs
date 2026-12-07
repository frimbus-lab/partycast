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

/// The page may connect only where the token endpoint sends it: the server
/// itself, or the LiveKit its discovery document names (`media.livekitUrl`),
/// which is the value the endpoint gives the page.
#[tokio::test]
async fn the_policy_allows_the_livekit_the_discovery_document_names() {
    let server = Server::new();
    let (_, _, discovery) = get(&server, "/.well-known/partycast").await;
    let discovery: serde_json::Value = serde_json::from_str(&discovery).unwrap();
    let livekit_url = discovery["media"]["livekitUrl"].as_str();
    let (_, headers, _) = get(&server, "/watch").await;
    let policy = headers[CONTENT_SECURITY_POLICY].to_str().unwrap();
    let connect = policy
        .split("; ")
        .find_map(|directive| directive.strip_prefix("connect-src "))
        .unwrap();
    let own = common::ORIGIN.replacen("http", "ws", 1);
    let mut expected = vec!["'self'".to_owned(), own];
    if let Some(url) = livekit_url {
        let host = url.split_once("://").unwrap().1.trim_end_matches('/');
        expected.push(format!("wss://{host}"));
        expected.push(format!("https://{host}"));
    }
    assert_eq!(connect, expected.join(" "), "{policy}");
}

#[tokio::test]
async fn unknown_paths_under_watch_get_its_not_found_page() {
    let server = Server::new();
    let (status, headers, body) = get(&server, "/watch/missing").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(headers.contains_key(CONTENT_SECURITY_POLICY));
    assert!(body.contains("/watch#"), "{body}");
}
