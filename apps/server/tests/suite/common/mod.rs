//! Setup shared by the integration tests, and a client that signs in the way
//! the app does.

pub mod archive;
pub mod attachments;
pub mod avatars;
pub mod devices;
mod factories;
pub mod fake_livekit;
#[expect(
    dead_code,
    reason = "the unit tests of avatars include this file and use the rest"
)]
pub mod images;
pub mod media;
pub mod realtime;
pub mod recovery;
pub mod token_proxy;
pub mod voice;
pub mod watch;
pub mod watched;

use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use data_encoding::BASE64URL_NOPAD;
use http_body_util::BodyExt;
use partycast_identity::{
    AuthContext, PublicKey, SecretSeed, SigningKey, decode_signature, derive_member_key,
    encode_signature, sign_member_auth, verify_server_proof,
};
use partycast_protocol::{AccessMode, Role};
use partycast_server::client_ip::AddressSet;
use partycast_server::config::{AttachmentsConfig, BackupConfig, Secret, Unparsed};
use partycast_server::db::Database;
use partycast_server::http::AppState;
use partycast_server::invitations::NewInvitation;
use partycast_server::livekit::{Credentials, LiveKit};
use partycast_server::media::MediaConfig;
use partycast_server::wall_clock::ManualWallClock;
use partycast_server::{Config, http, keys};
use proptest::test_runner::{Config as ProptestConfig, RngSeed, TestRunner};
use serde_json::{Value, json};
use tower::ServiceExt;

pub const ORIGIN: &str = "http://localhost:8480";

pub fn config(data_dir: &Path) -> Config {
    Config {
        listen: "127.0.0.1:0".parse().unwrap(),
        origin: ORIGIN.parse().unwrap(),
        data_dir: data_dir.to_path_buf(),
        backup: BackupConfig::default(),
        tls: None,
        server_name: "Os Amigos".into(),
        media: MediaConfig::default(),
        livekit: Unparsed::default(),
        access: vec![AccessMode::Invite],
        client_ip_header: None,
        trusted_proxies: AddressSet::private(),
        client_ip_header_sources: None,
        download_url: None,
        update_check: false,
        attachments: AttachmentsConfig::default(),
    }
}

/// A server on `data_dir`, with every media feature on `livekit` if given.
pub fn state(data_dir: &Path, livekit: Option<&LiveKit>) -> http::AppState {
    let media = MediaConfig {
        voice: livekit.is_some(),
        ..MediaConfig::default()
    };
    state_with(data_dir, livekit, media)
}

/// A server on `data_dir` offering what `media` turns on, on `livekit`.
pub fn state_with(data_dir: &Path, livekit: Option<&LiveKit>, media: MediaConfig) -> AppState {
    let key = keys::load_or_create(data_dir).unwrap();
    let db = Database::open(data_dir).unwrap();
    let config = Config {
        media,
        ..config(data_dir)
    };
    http::AppState::new(&config, key, db, livekit)
}

/// Throwaway credentials named `key`, for tests only.
pub fn credentials(key: &str) -> Credentials {
    Credentials {
        key: key.into(),
        secret: Secret::new(format!("{key}-throwaway-test-secret-0123456789")),
    }
}

/// LiveKit at `url`, with API key `key` that also signs webhooks.
pub fn livekit(url: String, key: &str) -> LiveKit {
    LiveKit {
        url,
        api: credentials(key),
        webhook: credentials(key),
    }
}

pub type Response = (StatusCode, Value);

pub struct Server {
    pub dir: tempfile::TempDir,
    pub state: AppState,
    /// Generates the values factories fill in.
    runner: Mutex<TestRunner>,
    /// The time the recovery phrase's rules read, which tests move.
    pub clock: Arc<ManualWallClock>,
}

impl Server {
    pub fn new() -> Self {
        Self::with_media(None)
    }

    /// A server with every media feature on `livekit` if given.
    pub fn with_media(livekit: Option<&LiveKit>) -> Self {
        let media = MediaConfig {
            voice: livekit.is_some(),
            ..MediaConfig::default()
        };
        Self::with_features(livekit, media)
    }

    /// A server offering what `media` turns on, on `livekit`.
    pub fn with_features(livekit: Option<&LiveKit>, media: MediaConfig) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let state = state_with(dir.path(), livekit, media);
        Self::assemble(dir, state)
    }

    /// A server on `dir` serving `state`, on a clock tests move.
    fn assemble(dir: tempfile::TempDir, state: AppState) -> Self {
        let clock = Arc::<ManualWallClock>::default();
        let state = state.with_wall_clock(clock.clone());
        let runner = Mutex::new(factory_runner());
        Self {
            dir,
            state,
            runner,
            clock,
        }
    }

    /// A chat-only server with these attachment limits.
    pub fn with_attachments(attachments: AttachmentsConfig) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let key = keys::load_or_create(dir.path()).unwrap();
        let db = Database::open(dir.path()).unwrap();
        let config = Config {
            attachments,
            ..config(dir.path())
        };
        let state = http::AppState::new(&config, key, db, None);
        Self::assemble(dir, state)
    }

    /// A chat-only server whose configuration lists `access`.
    pub fn with_access(access: &[AccessMode]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let key = keys::load_or_create(dir.path()).unwrap();
        let db = Database::open(dir.path()).unwrap();
        let config = Config {
            access: access.to_vec(),
            ..config(dir.path())
        };
        let state = http::AppState::new(&config, key, db, None);
        Self::assemble(dir, state)
    }

    /// The same server, serving the data in `data_dir`, such as an import
    /// of its archive.
    pub fn moved_to(self, data_dir: &Path) -> Self {
        let state = state(data_dir, None).with_wall_clock(self.clock.clone());
        Self { state, ..self }
    }

    /// The same server restarted on its data with other media settings.
    pub fn restarted(self, livekit: Option<&LiveKit>, media: MediaConfig) -> Self {
        let state = state_with(self.dir.path(), livekit, media).with_wall_clock(self.clock.clone());
        Self { state, ..self }
    }

    /// Creates an invitation the way `partycast-server invite create` does
    /// and returns the code from its link.
    pub async fn invite(
        &self,
        role: Role,
        max_uses: Option<u32>,
        expires_at: Option<i64>,
    ) -> String {
        let invitation = NewInvitation {
            role,
            max_uses,
            expires_at,
        };
        let config = config(self.dir.path());
        let link = partycast_server::invite(&config, invitation).await.unwrap();
        let rest = link.strip_prefix(&format!("{ORIGIN}/i/"));
        let (code, fingerprint) = rest.unwrap().split_once('#').unwrap();
        assert_eq!(fingerprint, self.state.fingerprint());
        code.to_owned()
    }

    pub async fn call(
        &self,
        method: Method,
        path: &str,
        token: Option<&str>,
        body: Value,
    ) -> Response {
        let body = if body.is_null() {
            String::new()
        } else {
            body.to_string()
        };
        self.call_raw(method, path, token, body).await
    }

    /// Like [`Server::call`], with a body that need not be valid JSON.
    pub async fn call_raw(
        &self,
        method: Method,
        path: &str,
        token: Option<&str>,
        body: String,
    ) -> Response {
        let mut request = Request::builder()
            .method(method)
            .uri(format!("/api/v1{path}"))
            .header("content-type", "application/json");
        if let Some(token) = token {
            request = request.header("authorization", format!("Bearer {token}"));
        }
        let router = partycast_server::http::router(self.state.clone());
        let request = request.body(Body::from(body)).unwrap();
        let response = router.oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    /// Sends `body` as raw bytes, such as an image, and returns the status,
    /// headers and body bytes.
    pub async fn call_bytes(
        &self,
        request: Request<Body>,
    ) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
        let router = partycast_server::http::router(self.state.clone());
        let response = router.oneshot(request).await.unwrap();
        let (parts, body) = response.into_parts();
        let bytes = body.collect().await.unwrap().to_bytes().to_vec();
        (parts.status, parts.headers, bytes)
    }

    pub async fn post(&self, path: &str, body: Value) -> Response {
        self.call(Method::POST, path, None, body).await
    }

    pub fn context(&self, origin: &str, challenge: &Value, client_nonce: &str) -> AuthContext {
        AuthContext::new(
            origin.parse().unwrap(),
            self.state.fingerprint().parse().unwrap(),
            challenge["serverNonce"].as_str().unwrap(),
            client_nonce,
            challenge["issuedAt"].as_u64().unwrap(),
        )
        .unwrap()
    }
}

/// The generator behind a server's factories. Its seed comes from
/// `PROPTEST_RNG_SEED`, or is picked at random and printed, so that a failing
/// test's values can be replayed: nextest shows the output of failed tests.
fn factory_runner() -> TestRunner {
    let seed = std::env::var("PROPTEST_RNG_SEED")
        .ok()
        .and_then(|seed| seed.parse().ok())
        .unwrap_or_else(|| {
            let mut bytes = [0; 8];
            getrandom::fill(&mut bytes).expect("system randomness");
            u64::from_le_bytes(bytes)
        });
    eprintln!("factory values: PROPTEST_RNG_SEED={seed} replays them");
    let config = ProptestConfig {
        rng_seed: RngSeed::Fixed(seed),
        ..ProptestConfig::default()
    };
    TestRunner::new(config)
}

/// A device that derives its per-server key like the app does.
pub struct Device {
    pub key: SigningKey,
}

impl Device {
    pub fn new(server: &Server, seed: u8) -> Self {
        Self::from_seed(server, [seed; 32])
    }

    pub fn from_seed(server: &Server, seed: [u8; 32]) -> Self {
        let fingerprint = server.state.fingerprint().parse().unwrap();
        let master = SecretSeed::from_bytes(seed);
        Self {
            key: derive_member_key(&master, &fingerprint).signing_key(),
        }
    }

    /// A session request signed for `origin`, after checking the server's proof.
    pub async fn session_request(&self, server: &Server, origin: &str, join: Value) -> Value {
        let client_nonce = BASE64URL_NOPAD.encode(&[7; 32]);
        let (status, challenge) = server
            .post("/auth/challenge", json!({ "clientNonce": client_nonce }))
            .await;
        assert_eq!(status, StatusCode::OK, "{challenge}");
        let server_key = PublicKey::of(&keys::load(server.dir.path()).unwrap());
        let proof = decode_signature(challenge["proof"].as_str().unwrap()).unwrap();
        let real = server.context(ORIGIN, &challenge, &client_nonce);
        verify_server_proof(&server_key, &real, &proof).expect("the server proves its key");
        let signed = server.context(origin, &challenge, &client_nonce);
        let mut request = json!({
            "key": PublicKey::of(&self.key).to_string(),
            "serverNonce": challenge["serverNonce"],
            "signature": encode_signature(&sign_member_auth(&self.key, &signed)),
        });
        if !join.is_null() {
            request["join"] = join;
        }
        request
    }

    pub async fn sign_in(&self, server: &Server, join: Value) -> Response {
        let request = self.session_request(server, ORIGIN, join).await;
        server.post("/auth/session", request).await
    }
}

pub fn join(code: &str, nickname: &str) -> Value {
    json!({ "invitation": code, "nickname": nickname })
}

/// A join with the server password instead of an invitation (joining §4).
pub fn password_join(password: &str, nickname: &str) -> Value {
    json!({ "password": password, "nickname": nickname })
}

/// The status and error code of an error response.
pub fn error((status, body): Response) -> (StatusCode, String) {
    (
        status,
        body["error"].as_str().unwrap_or_default().to_owned(),
    )
}

/// A server profile as `GET /server` reports it with the default
/// attachment limits, and `fields` (chat.md §8, §10).
pub fn profile(fields: Value) -> Value {
    let mut profile = json!({
        "attachments": { "maxFileSize": 25 * 1024 * 1024, "maxFilesPerMessage": 10 },
    });
    if let (Value::Object(all), Value::Object(fields)) = (&mut profile, fields) {
        all.extend(fields);
    }
    profile
}

pub fn expected(status: StatusCode, code: &str) -> (StatusCode, String) {
    (status, code.to_owned())
}

/// A signed-in member.
pub struct Client {
    pub id: u64,
    pub token: String,
    pub nickname: String,
}

impl Server {
    /// Joins a new member with `role` through a host invitation.
    pub async fn member(&self, role: Role, seed: u8, nickname: &str) -> Client {
        let device = Device::new(self, seed);
        let member = self.new_member().role(role).nickname(nickname);
        member.device(device).create().await
    }

    /// Calls an endpoint as `client`.
    pub async fn act(&self, client: &Client, method: Method, path: &str, body: Value) -> Response {
        self.call(method, path, Some(&client.token), body).await
    }
}
