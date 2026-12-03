//! Sibling messages (identity §16): signed by the sender's sibling signing key
//! and sealed with HPKE to the recipient's sibling box key.

use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::encoding::{base64url, decode_base64url, lines};
use crate::{
    BoxPublicKey, BoxSecret, DeviceId, Fingerprint, PublicKey, decode_signature, hpke_open,
    hpke_seal,
};

const SIBLING_CONTEXT: &str = "partycast-sibling-v1";
/// The largest sealed sibling message, decoded: 64 KiB.
pub const MAX_SIBLING_SEALED: usize = 64 * 1024;

/// A sibling message's payload, serialized as JSON in this field order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiblingPayload {
    pub v: u64,
    /// `b64u` of 16 random bytes, unique per message.
    pub id: String,
    /// The fingerprint of the server the message is posted on.
    pub server: String,
    pub from: String,
    pub to: String,
    /// Unix seconds.
    pub sent_at: u64,
    #[serde(rename = "type")]
    pub kind: String,
    pub body: Value,
}

/// `{"payload": b64u(payload), "signature": b64u(signature)}`.
#[derive(Serialize, Deserialize)]
struct Signed {
    payload: String,
    signature: String,
}

/// `msg("partycast-sibling-v1", fp)`, the HPKE `info`.
fn info(server: &Fingerprint) -> Vec<u8> {
    lines(&[SIBLING_CONTEXT, server.as_str()])
}

/// Signs `payload` (UTF-8 JSON) and seals it to `recipient`, the recipient's
/// sibling box key, for the server `server`. Returns the wire form, `b64u(enc ‖ ct)`.
///
/// # Errors
/// [`crate::IdentityError::ZeroSharedSecret`] for a low-order recipient key.
pub fn seal_sibling_message(
    sender: &SigningKey,
    recipient: &BoxPublicKey,
    server: &Fingerprint,
    payload: &[u8],
) -> Result<String, crate::IdentityError> {
    let signed = signed_json(sender, payload);
    Ok(base64url(&hpke_seal(
        recipient,
        &info(server),
        b"",
        &signed,
    )?))
}

/// The plaintext HPKE seals: the compact JSON of the payload and its signature.
///
/// # Panics
/// Never: two strings always serialize.
pub fn signed_json(sender: &SigningKey, payload: &[u8]) -> Vec<u8> {
    let encoded = base64url(payload);
    let signature = sender.sign(&lines(&[SIBLING_CONTEXT, &encoded]));
    let signed = Signed {
        payload: encoded,
        signature: base64url(&signature.to_bytes()),
    };
    serde_json::to_vec(&signed).expect("strings serialize")
}

/// Why a recipient drops a sibling message, silently (identity §16).
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum SiblingError {
    #[error("the message does not open or is not a version 1 payload")]
    Malformed,
    #[error("the sender is not in this device's directory")]
    UnknownSender,
    #[error("the signature does not verify")]
    BadSignature,
    #[error("the message is for another server")]
    WrongServer,
    #[error("the message is for another device")]
    WrongRecipient,
    #[error("the message id was seen in the last 30 days")]
    Replayed,
}

/// What a recipient checks a sibling message against.
#[derive(Clone, Copy)]
pub struct SiblingRecipient<'a> {
    /// This device's sibling box key.
    pub key: &'a BoxSecret,
    /// This device's id.
    pub device: &'a DeviceId,
    /// The server the message was read from.
    pub server: &'a Fingerprint,
}

impl std::fmt::Debug for SiblingRecipient<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SiblingRecipient")
            .field("device", self.device)
            .field("server", self.server)
            .finish_non_exhaustive()
    }
}

/// Opens `wire` and runs the recipient's checks, in this order: the sender is
/// in the directory (`directory` maps a device id to its sibling signing key)
/// and signed it, `server` is this server, `to` is this device, and `seen`
/// does not know the message id.
///
/// # Errors
/// The [`SiblingError`] of the first check that fails.
pub fn open_sibling_message(
    recipient: SiblingRecipient<'_>,
    wire: &str,
    directory: impl Fn(&str) -> Option<PublicKey>,
    seen: impl Fn(&str) -> bool,
) -> Result<SiblingPayload, SiblingError> {
    let (payload, signature, bytes) = unseal(recipient, wire)?;
    let sender = directory(&payload.from).ok_or(SiblingError::UnknownSender)?;
    let message = lines(&[SIBLING_CONTEXT, &base64url(&bytes)]);
    sender
        .verifying_key()
        .verify_strict(&message, &signature)
        .map_err(|_| SiblingError::BadSignature)?;
    if payload.server != recipient.server.as_str() {
        return Err(SiblingError::WrongServer);
    }
    if payload.to != recipient.device.as_str() {
        return Err(SiblingError::WrongRecipient);
    }
    if seen(&payload.id) {
        return Err(SiblingError::Replayed);
    }
    Ok(payload)
}

/// Every failure before the checks proper is the same drop.
fn malformed<E>(_: E) -> SiblingError {
    SiblingError::Malformed
}

type Unsealed = (SiblingPayload, ed25519_dalek::Signature, Vec<u8>);

fn unseal(recipient: SiblingRecipient<'_>, wire: &str) -> Result<Unsealed, SiblingError> {
    let sealed = data_encoding::BASE64URL_NOPAD
        .decode(wire.as_bytes())
        .map_err(malformed)?;
    if sealed.len() > MAX_SIBLING_SEALED {
        return Err(SiblingError::Malformed);
    }
    let plaintext =
        hpke_open(recipient.key, &info(recipient.server), b"", &sealed).map_err(malformed)?;
    let signed: Signed = serde_json::from_slice(&plaintext).map_err(malformed)?;
    let bytes = data_encoding::BASE64URL_NOPAD
        .decode(signed.payload.as_bytes())
        .map_err(malformed)?;
    let signature = decode_signature(&signed.signature).map_err(malformed)?;
    let payload: SiblingPayload = serde_json::from_slice(&bytes).map_err(malformed)?;
    let id_ok = decode_base64url::<16>(&payload.id).is_some();
    if payload.v != 1 || !id_ok {
        return Err(SiblingError::Malformed);
    }
    Ok((payload, signature, bytes))
}
