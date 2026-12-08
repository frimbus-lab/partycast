//! Devices: members with several keys, and step-up proofs signed the way the
//! app signs them (identity §12).

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use data_encoding::BASE64URL_NOPAD;
use http_body_util::BodyExt;
use partycast_identity::{StepUp, encode_signature, sign_step_up};
use partycast_protocol::{Device as Listed, Role};
use proptest::prelude::any;
use serde_json::{Value, json};
use tower::ServiceExt;

use super::{Client, Device, ORIGIN, Response, Server};

/// The client of a successful sign-in, `nickname`'s.
pub fn signed_in((status, session): Response, nickname: &str) -> Client {
    assert_eq!(status, StatusCode::OK, "{session}");
    Client {
        id: session["member"]["id"].as_u64().unwrap(),
        token: session["token"].as_str().unwrap().to_owned(),
        nickname: nickname.to_owned(),
    }
}

/// A member's device as a test holds it: its key, to sign proofs, and a
/// session signed in with it.
pub struct Linked {
    pub device: Device,
    pub client: Client,
}

impl Server {
    /// A device with a generated seed, which no other test device shares.
    pub fn new_device(&self) -> Device {
        Device::from_seed(self, self.generate(any::<[u8; 32]>()))
    }

    /// A new member of `role` whose device the test keeps.
    pub async fn new_member_with_device(&self, role: Role) -> Linked {
        let seed = self.generate(any::<[u8; 32]>());
        let client = (self.new_member().role(role))
            .device(Device::from_seed(self, seed))
            .create()
            .await;
        let device = Device::from_seed(self, seed);
        Linked { device, client }
    }

    /// Gives `member` another key, enrolled through a device invitation it
    /// creates, and signs it in.
    pub async fn link_device(&self, member: &Linked) -> Linked {
        let code = self.device_invitation(member).await;
        let device = self.new_device();
        let session = self.enroll(&device, &code).await;
        let client = signed_in(session, &member.client.nickname);
        assert_eq!(client.id, member.client.id, "the same member");
        Linked { device, client }
    }

    /// The code of a device invitation `linked` creates for its member.
    pub async fn device_invitation(&self, linked: &Linked) -> String {
        let (status, body) = self.create_device_invitation(linked, json!({})).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        body["code"].as_str().unwrap().to_owned()
    }

    /// `linked` asks for a device invitation with `body`, with a proof.
    pub async fn create_device_invitation(&self, linked: &Linked, body: Value) -> Response {
        let proof = self
            .proof(&linked.device, &StepUp::device_invitation())
            .await;
        let route = (Method::POST, "/me/device-invitations");
        self.act_with_proof(&linked.client, route, body, &proof)
            .await
    }

    /// `device` signs in with `enroll: { code }`.
    pub async fn enroll(&self, device: &Device, code: &str) -> Response {
        let mut request = device.session_request(self, ORIGIN, Value::Null).await;
        request["enroll"] = json!({ "code": code });
        self.post("/auth/session", request).await
    }

    /// Moves every device invitation and recovery link past its expiry, as
    /// the passing of its lifetime would: the server reads the system clock.
    pub fn expire_codes(&self) {
        let connection = rusqlite::Connection::open(self.dir.path().join("partycast.db")).unwrap();
        connection
            .busy_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        connection
            .execute(
                "UPDATE device_invitations SET expires_at = unixepoch() - 1",
                [],
            )
            .unwrap();
    }

    /// The entries of the audit log, newest first, as `admin` reads them.
    pub async fn audit_log(&self, admin: &Client) -> Vec<Value> {
        let (status, body) = self
            .act(admin, Method::GET, "/audit-log?limit=100", Value::Null)
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body.as_array().unwrap().clone()
    }

    /// The devices `client` lists for themselves.
    pub async fn devices(&self, client: &Client) -> Vec<Listed> {
        let (status, body) = self
            .act(client, Method::GET, "/me/devices", Value::Null)
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        serde_json::from_value(body).unwrap()
    }

    /// The id of the key `client`'s session signed in with.
    pub async fn key_id(&self, client: &Client) -> u64 {
        let devices = self.devices(client).await;
        devices.iter().find(|device| device.current).unwrap().id
    }

    /// A `PartyCast-Proof` value: `device` signs `step_up` over a fresh
    /// challenge for `origin`.
    pub async fn proof_for(&self, device: &Device, step_up: &StepUp, origin: &str) -> String {
        let client_nonce = BASE64URL_NOPAD.encode(&[9; 32]);
        let (status, challenge) = self
            .post("/auth/challenge", json!({ "clientNonce": client_nonce }))
            .await;
        assert_eq!(status, StatusCode::OK, "{challenge}");
        let context = self.context(origin, &challenge, &client_nonce);
        let signature = sign_step_up(&device.key, &context, step_up);
        let nonce = challenge["serverNonce"].as_str().unwrap();
        format!("{nonce} {}", encode_signature(&signature))
    }

    /// [`Server::proof_for`] this server's own origin.
    pub async fn proof(&self, device: &Device, step_up: &StepUp) -> String {
        self.proof_for(device, step_up, ORIGIN).await
    }

    /// Calls an endpoint as `client`, with `proof` in `PartyCast-Proof`.
    pub async fn act_with_proof(
        &self,
        client: &Client,
        (method, path): (Method, &str),
        body: Value,
        proof: &str,
    ) -> Response {
        let body = if body.is_null() {
            Body::empty()
        } else {
            Body::from(body.to_string())
        };
        let request = Request::builder()
            .method(method)
            .uri(format!("/api/v1{path}"))
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", client.token))
            .header("partycast-proof", proof)
            .body(body)
            .unwrap();
        let router = partycast_server::http::router(self.state.clone());
        let response = router.oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    /// `linked` revokes its member's device `key_id`, with a proof.
    pub async fn revoke(&self, linked: &Linked, key_id: u64) -> Response {
        let step_up = StepUp::revoke_device(key_id).unwrap();
        let proof = self.proof(&linked.device, &step_up).await;
        let path = format!("/me/devices/{key_id}");
        self.act_with_proof(&linked.client, (Method::DELETE, &path), Value::Null, &proof)
            .await
    }
}
