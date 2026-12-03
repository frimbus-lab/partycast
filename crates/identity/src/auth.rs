use ed25519_dalek::{Signature, Signer, SigningKey};

use crate::encoding::decode_base64url;
use crate::{Fingerprint, IdentityError, Origin, PublicKey};

const MEMBER_AUTH_CONTEXT: &str = "partycast-auth-v1";
const SERVER_PROOF_CONTEXT: &str = "partycast-server-proof-v1";
const NONCE_BYTES: usize = 32;
/// Largest `issued_at`, so every implementation can hold it exactly (2^53 - 1).
pub const MAX_ISSUED_AT: u64 = (1 << 53) - 1;

/// The values both sides of one authentication exchange agree on.
///
/// Every field is validated on construction, so messages can always be built.
#[derive(Debug, Clone)]
pub struct AuthContext {
    origin: Origin,
    server: Fingerprint,
    server_nonce: String,
    client_nonce: String,
    issued_at: u64,
}

impl AuthContext {
    /// `origin` is the origin of the invitation the client is using; the nonces
    /// are exactly as transmitted; `issued_at` is the server's Unix seconds.
    ///
    /// # Errors
    /// Returns [`IdentityError::MalformedNonce`] unless both nonces are unpadded
    /// base64url of 32 bytes, and [`IdentityError::MalformedTimestamp`] if
    /// `issued_at` exceeds [`MAX_ISSUED_AT`].
    pub fn new(
        origin: Origin,
        server: Fingerprint,
        server_nonce: &str,
        client_nonce: &str,
        issued_at: u64,
    ) -> Result<Self, IdentityError> {
        for nonce in [server_nonce, client_nonce] {
            decode_base64url::<NONCE_BYTES>(nonce).ok_or(IdentityError::MalformedNonce)?;
        }
        if issued_at > MAX_ISSUED_AT {
            return Err(IdentityError::MalformedTimestamp);
        }
        Ok(Self {
            origin,
            server,
            server_nonce: server_nonce.to_owned(),
            client_nonce: client_nonce.to_owned(),
            issued_at,
        })
    }

    pub const fn origin(&self) -> &Origin {
        &self.origin
    }

    pub const fn server(&self) -> &Fingerprint {
        &self.server
    }

    pub fn server_nonce(&self) -> &str {
        &self.server_nonce
    }

    pub fn client_nonce(&self) -> &str {
        &self.client_nonce
    }

    pub const fn issued_at(&self) -> u64 {
        self.issued_at
    }
}

/// Bytes a member signs to prove it holds the key for `context.server()`.
///
/// Binding the origin and fingerprint means a signature produced for one server,
/// or relayed through another host, is never accepted elsewhere.
///
/// The server proof covers the client's nonce, so a recorded proof cannot be
/// replayed by anyone without the server key.
pub fn member_auth_message(context: &AuthContext) -> Vec<u8> {
    message(MEMBER_AUTH_CONTEXT, context)
}

/// Bytes a server signs to prove it holds the key behind its fingerprint.
pub fn server_proof_message(context: &AuthContext) -> Vec<u8> {
    message(SERVER_PROOF_CONTEXT, context)
}

fn message(kind: &str, context: &AuthContext) -> Vec<u8> {
    let AuthContext {
        origin,
        server,
        server_nonce,
        client_nonce,
        issued_at,
    } = context;
    format!("{kind}\n{origin}\n{server}\n{server_nonce}\n{client_nonce}\n{issued_at}").into_bytes()
}

pub fn sign_member_auth(key: &SigningKey, context: &AuthContext) -> Signature {
    key.sign(&member_auth_message(context))
}

pub fn sign_server_proof(key: &SigningKey, context: &AuthContext) -> Signature {
    key.sign(&server_proof_message(context))
}

/// Verifies a member's authentication signature.
///
/// # Errors
/// Returns [`IdentityError::BadSignature`] if the signature does not verify
/// under strict (non-malleable) Ed25519 rules.
pub fn verify_member_auth(
    member: &PublicKey,
    context: &AuthContext,
    signature: &Signature,
) -> Result<(), IdentityError> {
    verify(member, &member_auth_message(context), signature)
}

/// Verifies a server's proof signature. Clients call this before trusting a server.
///
/// # Errors
/// Returns [`IdentityError::BadSignature`] if the signature does not verify.
pub fn verify_server_proof(
    server_key: &PublicKey,
    context: &AuthContext,
    signature: &Signature,
) -> Result<(), IdentityError> {
    verify(server_key, &server_proof_message(context), signature)
}

pub(crate) fn verify(
    key: &PublicKey,
    message: &[u8],
    signature: &Signature,
) -> Result<(), IdentityError> {
    key.verifying_key()
        .verify_strict(message, signature)
        .map_err(|_| IdentityError::BadSignature)
}
