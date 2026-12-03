//! The recovery phrase as the app uses it (identity §14, chat.md §14): a
//! recovery key, its commitment on this server, step-up proofs for changing
//! the phrase, and recovering with it on a new device.

use std::time::Duration;

use axum::http::{Method, StatusCode};
use data_encoding::BASE64URL_NOPAD;
use partycast_identity::{
    PublicKey, RecoveryCommitment, SigningKey, StepUp, encode_signature, sign_member_auth,
    sign_recover,
};
use proptest::prelude::any;
use serde_json::{Value, json};

use super::devices::Linked;
use super::{Client, Device, ORIGIN, Response, Server};

pub const DAY: Duration = Duration::from_hours(24);

/// A phrase as the server sees it used: its recovery key. Tests make the key
/// directly; how a phrase derives it is identity's to test.
pub struct Phrase {
    pub key: SigningKey,
}

impl Phrase {
    /// The commitment to this phrase on `server`.
    pub fn commitment(&self, server: &Server) -> RecoveryCommitment {
        let fingerprint = server.state.fingerprint().parse().unwrap();
        RecoveryCommitment::of(&fingerprint, &PublicKey::of(&self.key))
    }
}

impl Server {
    /// A phrase no other test phrase shares.
    pub fn new_phrase(&self) -> Phrase {
        Phrase {
            key: SigningKey::from_bytes(&self.generate(any::<[u8; 32]>())),
        }
    }

    /// Moves the recovery phrase's clock `days` forward.
    pub fn advance_days(&self, days: u32) {
        self.clock.advance(DAY * days);
    }

    /// `client`'s recovery phrase, as `GET /me/recovery` reports it.
    pub async fn recovery(&self, client: &Client) -> Value {
        let (status, body) = self
            .act(client, Method::GET, "/me/recovery", Value::Null)
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    /// `linked` asks to set or replace its phrase with `phrase`, with a proof.
    pub async fn set_phrase(&self, linked: &Linked, phrase: &Phrase) -> Response {
        let commitment = phrase.commitment(self);
        let proof = self
            .proof(&linked.device, &StepUp::recovery(Some(&commitment)))
            .await;
        let body = json!({ "commitment": commitment.as_str() });
        let route = (Method::PUT, "/me/recovery");
        self.act_with_proof(&linked.client, route, body, &proof)
            .await
    }

    /// `linked` asks to remove its phrase, with a proof.
    pub async fn remove_phrase(&self, linked: &Linked) -> Response {
        let proof = self.proof(&linked.device, &StepUp::recovery(None)).await;
        let route = (Method::DELETE, "/me/recovery");
        self.act_with_proof(&linked.client, route, Value::Null, &proof)
            .await
    }

    /// `linked` approves the pending phrase `phrase`, with a proof.
    pub async fn approve_phrase(&self, linked: &Linked, phrase: &Phrase) -> Response {
        let step_up = StepUp::approve_recovery(&phrase.commitment(self));
        let proof = self.proof(&linked.device, &step_up).await;
        let route = (Method::POST, "/me/recovery/pending/approval");
        self.act_with_proof(&linked.client, route, Value::Null, &proof)
            .await
    }

    /// `device` recovers with `phrase`, adding `extra` to the request.
    pub async fn recover(&self, device: &Device, phrase: &Phrase, extra: Value) -> Response {
        let request = self
            .recover_request(device, phrase, Recover::default())
            .await;
        self.post("/auth/recover", with(request, extra)).await
    }

    /// A new device recovers with `phrase`, adding `extra` to the request.
    pub async fn recover_new(&self, phrase: &Phrase, extra: Value) -> Response {
        self.recover(&self.new_device(), phrase, extra).await
    }

    /// A recover request signed as `how` says.
    pub async fn recover_request(
        &self,
        device: &Device,
        phrase: &Phrase,
        how: Recover<'_>,
    ) -> Value {
        let client_nonce = BASE64URL_NOPAD.encode(&[5; 32]);
        let (status, challenge) = self
            .post("/auth/challenge", json!({ "clientNonce": client_nonce }))
            .await;
        assert_eq!(status, StatusCode::OK, "{challenge}");
        let origin = how.origin.unwrap_or(ORIGIN);
        let context = self.context(origin, &challenge, &client_nonce);
        let key = PublicKey::of(&device.key);
        let signed_key = how
            .signed_key
            .map_or(key, |other| PublicKey::of(&other.key));
        json!({
            "serverNonce": challenge["serverNonce"],
            "recoveryKey": PublicKey::of(&phrase.key).to_string(),
            "recoverySignature": encode_signature(&sign_recover(&phrase.key, &context, &signed_key)),
            "key": key.to_string(),
            "signature": encode_signature(&sign_member_auth(&device.key, &context)),
        })
    }
}

/// How to sign a recover request, wrongly for tests of refusals.
#[derive(Default)]
pub struct Recover<'a> {
    /// The origin both signatures name; `None`: the server's.
    pub origin: Option<&'a str>,
    /// The device whose key the recovery key signs, instead of the one
    /// recovering.
    pub signed_key: Option<&'a Device>,
}

/// `request` with the fields of `extra` added.
pub fn with(mut request: Value, extra: Value) -> Value {
    if let (Value::Object(fields), Value::Object(extra)) = (&mut request, extra) {
        fields.extend(extra);
    }
    request
}

/// The client of a recovery that succeeded.
pub fn recovered((status, body): Response, nickname: &str) -> (Client, Value) {
    let client = super::devices::signed_in((status, body.clone()), nickname);
    (client, body)
}
