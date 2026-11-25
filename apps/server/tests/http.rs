use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use partycast_identity::PublicKey;
use partycast_protocol::{Discovery, PROTOCOL};
use partycast_server::{http, keys};
use tower::ServiceExt;

mod common;

async fn get(state: http::AppState, path: &str) -> (StatusCode, Vec<u8>) {
    let request = Request::get(path).body(Body::empty()).unwrap();
    let response = http::router(state).oneshot(request).await.unwrap();
    let status = response.status();
    (
        status,
        response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
}

#[tokio::test]
async fn discovery_advertises_the_server_identity() {
    let dir = tempfile::tempdir().unwrap();
    let state = common::state(dir.path(), None);
    let key = keys::load(dir.path()).unwrap();

    let (status, body) = get(state, "/.well-known/partycast").await;

    assert_eq!(status, StatusCode::OK);
    let discovery: Discovery = serde_json::from_slice(&body).unwrap();
    let public = PublicKey::of(&key);
    assert_eq!(discovery.protocol, PROTOCOL);
    assert_eq!(discovery.server.name, "Os Amigos");
    assert_eq!(discovery.server.key, public.to_string());
    assert_eq!(
        discovery.server.fingerprint,
        public.fingerprint().to_string()
    );
    assert_eq!(discovery.media, None, "no media without LiveKit");
}

#[tokio::test]
async fn health_check_responds() {
    let dir = tempfile::tempdir().unwrap();
    let (status, body) = get(common::state(dir.path(), None), "/healthz").await;
    assert_eq!(
        (status, body.as_slice()),
        (StatusCode::OK, b"ok".as_slice())
    );
}

#[test]
fn server_key_persists_across_restarts() {
    let dir = tempfile::tempdir().unwrap();
    let first = keys::load_or_create(dir.path()).unwrap();
    let second = keys::load_or_create(dir.path()).unwrap();
    assert_eq!(PublicKey::of(&first), PublicKey::of(&second));
}

#[test]
fn corrupt_server_key_is_refused_not_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let path = keys::key_path(dir.path());
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, b"too short").unwrap();
    assert!(keys::load_or_create(dir.path()).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), b"too short");
}

#[test]
fn reading_the_key_never_creates_one() {
    let dir = tempfile::tempdir().unwrap();
    assert!(keys::load(dir.path()).is_err());
    assert!(!keys::key_path(dir.path()).exists());
}

#[cfg(unix)]
#[test]
fn server_key_is_private_to_its_owner() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    keys::load_or_create(dir.path()).unwrap();
    let path = keys::key_path(dir.path());
    let mode = |p: &std::path::Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&path), 0o600);
    assert_eq!(mode(path.parent().unwrap()), 0o700);
    assert!(!path.with_extension("tmp").exists());
}

#[tokio::test]
async fn api_answers_cross_origin_preflights() {
    let dir = tempfile::tempdir().unwrap();
    let request = Request::options("/api/v1/me")
        .header("origin", "app://renderer")
        .header("access-control-request-method", "GET")
        .header("access-control-request-headers", "authorization")
        .body(Body::empty())
        .unwrap();

    let response = http::router(common::state(dir.path(), None))
        .oneshot(request)
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let headers = response.headers();
    assert_eq!(headers["access-control-allow-origin"], "*");
    let allowed = headers["access-control-allow-headers"].to_str().unwrap();
    assert!(allowed.contains("authorization"), "{allowed}");
    let methods = headers["access-control-allow-methods"].to_str().unwrap();
    assert!(
        methods.contains("GET") && methods.contains("DELETE"),
        "{methods}"
    );
}

#[tokio::test]
async fn cross_origin_responses_expose_retry_after() {
    let dir = tempfile::tempdir().unwrap();
    let request = Request::get("/api/v1/me")
        .header("origin", "app://renderer")
        .body(Body::empty())
        .unwrap();

    let response = http::router(common::state(dir.path(), None))
        .oneshot(request)
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let headers = response.headers();
    assert_eq!(headers["access-control-allow-origin"], "*");
    assert_eq!(headers["access-control-expose-headers"], "retry-after");
}
