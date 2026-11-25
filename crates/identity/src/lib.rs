//! Reference implementation of the PartyCast identity specification, version 1.
//!
//! The normative text lives in `docs/spec/identity.md`; shared test vectors live in
//! `docs/spec/test-vectors/identity-v1.json`. Any client or server implementation
//! must reproduce those vectors exactly.
//!
//! Servers only need [`PublicKey`], [`Fingerprint`] and the `verify_*` functions.
//! Key derivation and signing are client operations, kept here so the reference
//! implementation and its vectors cover the whole handshake.

mod auth;
mod derive;
mod encoding;
mod error;
mod keys;
mod origin;

pub use auth::{
    AuthContext, MAX_ISSUED_AT, member_auth_message, server_proof_message, sign_member_auth,
    sign_server_proof, verify_member_auth, verify_server_proof,
};
pub use derive::{MEMBER_KEY_SALT, derive_member_key};
pub use encoding::{decode_signature, encode_signature};
pub use error::IdentityError;
pub use keys::{Fingerprint, PublicKey, SecretSeed};
pub use origin::Origin;

/// Ed25519 signature and signing-key types, re-exported so callers need no direct dependency.
pub use ed25519_dalek::{Signature, SigningKey};
