use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use partycast_identity::PublicKey;
use partycast_protocol::{AccessMode, Discovery, PROTOCOL};
use partycast_server::{Config, http, keys};
use tower::ServiceExt;

fn config(data_dir: &std::path::Path) -> Config {
    Config {
        listen: "127.0.0.1:0".parse().unwrap(),
        data_dir: data_dir.to_path_buf(),
        server_name: "Os Amigos".into(),
        livekit_url: Some("wss://amigos.example/rtc".into()),
        access: vec![AccessMode::Invite],
    }
}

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
    let config = config(dir.path());
    let key = keys::load_or_create(dir.path()).unwrap();

    let (status, body) = get(http::AppState::new(&config, &key), "/.well-known/partycast").await;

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
    assert_eq!(
        discovery.media.unwrap().livekit_url,
        "wss://amigos.example/rtc"
    );
}

#[tokio::test]
async fn health_check_responds() {
    let dir = tempfile::tempdir().unwrap();
    let key = keys::load_or_create(dir.path()).unwrap();
    let (status, body) = get(http::AppState::new(&config(dir.path()), &key), "/healthz").await;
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
