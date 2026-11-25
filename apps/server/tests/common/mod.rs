//! Setup shared by the integration tests, and a client that signs in the way
//! the app does.

#![allow(dead_code, reason = "each test binary uses a different part")]

use std::path::Path;

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use data_encoding::BASE64URL_NOPAD;
use http_body_util::BodyExt;
use partycast_identity::{
    AuthContext, PublicKey, SecretSeed, SigningKey, decode_signature, derive_member_key,
    encode_signature, sign_member_auth, verify_server_proof,
};
use partycast_protocol::{AccessMode, Role};
use partycast_server::db::Database;
use partycast_server::http::AppState;
use partycast_server::invitations::NewInvitation;
use partycast_server::{Config, http, keys};
use serde_json::{Value, json};
use tower::ServiceExt;

pub const ORIGIN: &str = "http://localhost:8480";

pub fn config(data_dir: &Path) -> Config {
    Config {
        listen: "127.0.0.1:0".parse().unwrap(),
        origin: ORIGIN.parse().unwrap(),
        data_dir: data_dir.to_path_buf(),
        server_name: "Os Amigos".into(),
        livekit: None,
        access: vec![AccessMode::Invite],
        client_ip_header: None,
    }
}

/// A server on `data_dir`, with media proxied to `livekit_url` if given.
pub fn state(data_dir: &Path, livekit_url: Option<String>) -> http::AppState {
    let key = keys::load_or_create(data_dir).unwrap();
    let db = Database::open(data_dir).unwrap();
    http::AppState::new(&config(data_dir), key, db, livekit_url)
}

pub type Response = (StatusCode, Value);

pub struct Server {
    pub dir: tempfile::TempDir,
    pub state: AppState,
}

impl Server {
    pub fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let state = state(dir.path(), None);
        Self { dir, state }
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
        let mut request = Request::builder()
            .method(method)
            .uri(format!("/api/v1{path}"))
            .header("content-type", "application/json");
        if let Some(token) = token {
            request = request.header("authorization", format!("Bearer {token}"));
        }
        let body = if body.is_null() {
            Body::empty()
        } else {
            Body::from(body.to_string())
        };
        let router = partycast_server::http::router(self.state.clone());
        let response = router.oneshot(request.body(body).unwrap()).await.unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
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

/// A device that derives its per-server key like the app does.
pub struct Device {
    pub key: SigningKey,
}

impl Device {
    pub fn new(server: &Server, seed: u8) -> Self {
        let fingerprint = server.state.fingerprint().parse().unwrap();
        let master = SecretSeed::from_bytes([seed; 32]);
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

/// The status and error code of an error response.
pub fn error((status, body): Response) -> (StatusCode, String) {
    (
        status,
        body["error"].as_str().unwrap_or_default().to_owned(),
    )
}

pub fn expected(status: StatusCode, code: &str) -> (StatusCode, String) {
    (status, code.to_owned())
}

/// A signed-in member.
pub struct Client {
    pub id: u64,
    pub token: String,
}

impl Server {
    /// Joins a new member with `role` through a host invitation.
    pub async fn member(&self, role: Role, seed: u8, nickname: &str) -> Client {
        let code = self.invite(role, Some(1), None).await;
        let device = Device::new(self, seed);
        let (status, session) = device.sign_in(self, join(&code, nickname)).await;
        assert_eq!(status, StatusCode::OK, "{session}");
        Client {
            id: session["member"]["id"].as_u64().unwrap(),
            token: session["token"].as_str().unwrap().to_owned(),
        }
    }

    /// Calls an endpoint as `client`.
    pub async fn act(&self, client: &Client, method: Method, path: &str, body: Value) -> Response {
        self.call(method, path, Some(&client.token), body).await
    }
}
