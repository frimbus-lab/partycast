//! Joining and signing in over HTTP, driven the way a client would.

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use data_encoding::BASE64URL_NOPAD;
use http_body_util::BodyExt;
use partycast_identity::{
    AuthContext, PublicKey, SecretSeed, SigningKey, decode_signature, derive_member_key,
    encode_signature, sign_member_auth, verify_server_proof,
};
use partycast_protocol::Role;
use partycast_server::http::AppState;
use partycast_server::invitations::NewInvitation;
use partycast_server::keys;
use serde_json::{Value, json};
use tower::ServiceExt;

mod common;

type Response = (StatusCode, Value);

struct Server {
    dir: tempfile::TempDir,
    state: AppState,
}

impl Server {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let state = common::state(dir.path(), None);
        Self { dir, state }
    }

    /// Creates an invitation the way `partycast-server invite create` does
    /// and returns the code from its link.
    async fn invite(&self, role: Role, max_uses: Option<u32>, expires_at: Option<i64>) -> String {
        let invitation = NewInvitation {
            role,
            max_uses,
            expires_at,
        };
        let config = common::config(self.dir.path());
        let link = partycast_server::invite(&config, invitation).await.unwrap();
        let rest = link.strip_prefix(&format!("{}/i/", common::ORIGIN));
        let (code, fingerprint) = rest.unwrap().split_once('#').unwrap();
        assert_eq!(fingerprint, self.state.fingerprint());
        code.to_owned()
    }

    async fn call(&self, method: Method, path: &str, token: Option<&str>, body: Value) -> Response {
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

    async fn post(&self, path: &str, body: Value) -> Response {
        self.call(Method::POST, path, None, body).await
    }

    fn context(&self, origin: &str, challenge: &Value, client_nonce: &str) -> AuthContext {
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
struct Device {
    key: SigningKey,
}

impl Device {
    fn new(server: &Server, seed: u8) -> Self {
        let fingerprint = server.state.fingerprint().parse().unwrap();
        let master = SecretSeed::from_bytes([seed; 32]);
        Self {
            key: derive_member_key(&master, &fingerprint).signing_key(),
        }
    }

    /// A session request signed for `origin`, after checking the server's proof.
    async fn session_request(&self, server: &Server, origin: &str, join: Value) -> Value {
        let client_nonce = BASE64URL_NOPAD.encode(&[7; 32]);
        let (status, challenge) = server
            .post("/auth/challenge", json!({ "clientNonce": client_nonce }))
            .await;
        assert_eq!(status, StatusCode::OK, "{challenge}");
        let server_key = PublicKey::of(&keys::load(server.dir.path()).unwrap());
        let proof = decode_signature(challenge["proof"].as_str().unwrap()).unwrap();
        let real = server.context(common::ORIGIN, &challenge, &client_nonce);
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

    async fn sign_in(&self, server: &Server, join: Value) -> Response {
        let request = self.session_request(server, common::ORIGIN, join).await;
        server.post("/auth/session", request).await
    }
}

fn join(code: &str, nickname: &str) -> Value {
    json!({ "invitation": code, "nickname": nickname })
}

/// The status and error code of an error response.
fn error((status, body): Response) -> (StatusCode, String) {
    (
        status,
        body["error"].as_str().unwrap_or_default().to_owned(),
    )
}

fn expected(status: StatusCode, code: &str) -> (StatusCode, String) {
    (status, code.to_owned())
}

#[tokio::test]
async fn an_owner_invitation_admits_exactly_one_member() {
    let server = Server::new();
    let code = server.invite(Role::Owner, Some(1), None).await;
    let owner = Device::new(&server, 1);

    let (status, session) = owner
        .sign_in(&server, join(&code.to_uppercase(), " Ana "))
        .await;
    assert_eq!(status, StatusCode::OK, "{session}");
    assert_eq!(session["member"]["nickname"], "Ana");
    assert_eq!(session["member"]["role"], "owner");
    let token = session["token"].as_str();
    let me = server.call(Method::GET, "/me", token, Value::Null).await;
    assert_eq!(me, (StatusCode::OK, session["member"].clone()));

    let second = Device::new(&server, 2)
        .sign_in(&server, join(&code, "Bia"))
        .await;
    assert_eq!(
        error(second),
        expected(StatusCode::FORBIDDEN, "invitation_invalid")
    );

    let (status, again) = owner.sign_in(&server, Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        again["member"], session["member"],
        "members need no invitation"
    );
}

#[tokio::test]
async fn a_members_join_is_ignored_even_if_invalid() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, None).await;
    let device = Device::new(&server, 1);
    let (status, _) = device.sign_in(&server, join(&code, "Ana")).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = device.sign_in(&server, join("unused", "")).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn a_key_that_is_not_a_member_must_join() {
    let server = Server::new();
    let response = Device::new(&server, 1).sign_in(&server, Value::Null).await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "not_a_member")
    );
}

#[tokio::test]
async fn expired_invitations_are_refused() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, Some(1)).await;
    let response = Device::new(&server, 1)
        .sign_in(&server, join(&code, "Ana"))
        .await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "invitation_invalid")
    );
}

#[tokio::test]
async fn a_failed_join_does_not_spend_the_invitation() {
    let server = Server::new();
    let code = server.invite(Role::Member, Some(1), None).await;
    let device = Device::new(&server, 1);
    let response = device.sign_in(&server, join(&code, "\u{202E}")).await;
    assert_eq!(
        error(response),
        expected(StatusCode::BAD_REQUEST, "invalid_nickname")
    );
    let (status, _) = device.sign_in(&server, join(&code, "Ana")).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn a_signature_for_another_origin_is_rejected() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, None).await;
    let device = Device::new(&server, 1);
    let request = device
        .session_request(&server, "https://relay.example", join(&code, "Ana"))
        .await;
    let response = server.post("/auth/session", request).await;
    assert_eq!(
        error(response),
        expected(StatusCode::UNAUTHORIZED, "authentication_failed")
    );
}

#[tokio::test]
async fn a_challenge_is_answered_only_once() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, None).await;
    let device = Device::new(&server, 1);
    let request = device
        .session_request(&server, common::ORIGIN, join(&code, "Ana"))
        .await;
    let (status, _) = server.post("/auth/session", request.clone()).await;
    assert_eq!(status, StatusCode::OK);
    let replay = server.post("/auth/session", request).await;
    assert_eq!(
        error(replay),
        expected(StatusCode::UNAUTHORIZED, "authentication_failed")
    );
}

#[tokio::test]
async fn signing_out_ends_the_session() {
    let server = Server::new();
    let code = server.invite(Role::Member, None, None).await;
    let (_, session) = Device::new(&server, 1)
        .sign_in(&server, join(&code, "Ana"))
        .await;
    let token = session["token"].as_str();
    let (status, _) = server
        .call(Method::DELETE, "/auth/session", token, Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let me = server.call(Method::GET, "/me", token, Value::Null).await;
    assert_eq!(
        error(me),
        expected(StatusCode::UNAUTHORIZED, "unauthorized")
    );
}

#[tokio::test]
async fn malformed_requests_get_typed_errors() {
    let server = Server::new();
    let bad_request = expected(StatusCode::BAD_REQUEST, "bad_request");
    let short_nonce = server
        .post("/auth/challenge", json!({ "clientNonce": "short" }))
        .await;
    assert_eq!(error(short_nonce), bad_request);
    assert_eq!(
        error(server.post("/auth/challenge", json!({})).await),
        bad_request
    );
    let no_token = server.call(Method::GET, "/me", None, Value::Null).await;
    assert_eq!(
        error(no_token),
        expected(StatusCode::UNAUTHORIZED, "unauthorized")
    );
    let unknown = server
        .call(Method::GET, "/nowhere", None, Value::Null)
        .await;
    assert_eq!(error(unknown), expected(StatusCode::NOT_FOUND, "not_found"));
    let wrong_method = server
        .call(Method::GET, "/auth/session", None, Value::Null)
        .await;
    assert_eq!(
        error(wrong_method),
        expected(StatusCode::METHOD_NOT_ALLOWED, "bad_request")
    );
}

#[tokio::test]
async fn invite_create_never_invents_a_server() {
    let dir = tempfile::tempdir().unwrap();
    let invitation = NewInvitation {
        role: Role::Owner,
        max_uses: Some(1),
        expires_at: None,
    };
    let result = partycast_server::invite(&common::config(dir.path()), invitation).await;
    assert!(result.is_err());
    assert!(!keys::key_path(dir.path()).exists());
    assert!(!dir.path().join("partycast.db").exists());
}
