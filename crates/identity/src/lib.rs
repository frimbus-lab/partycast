//! Reference implementation of the PartyCast identity specification, version 1.
//!
//! The normative text lives in `docs/spec/identity.md`; shared test vectors live in
//! `docs/spec/test-vectors/identity-v1.json` and, for devices and recovery,
//! `identity-devices-v1.json`. Any client or server implementation must
//! reproduce those vectors exactly.
//!
//! Servers only need [`PublicKey`], [`Fingerprint`] and the `verify_*` functions.
//! Key derivation and signing are client operations, kept here so the reference
//! implementation and its vectors cover the whole handshake.

mod auth;
mod box_key;
mod code;
mod crockford;
mod derive;
mod device;
mod encoding;
mod error;
mod hpke;
mod keys;
mod origin;
mod pairing;
mod phrase;
mod recovery;
mod sibling;
mod snapshot;
mod step_up;

pub use auth::{
    AuthContext, MAX_ISSUED_AT, member_auth_message, server_proof_message, sign_member_auth,
    sign_server_proof, verify_member_auth, verify_server_proof,
};
pub use box_key::{BoxPublicKey, BoxSecret};
pub use code::{EnrollmentCode, RecoveryLink};
pub use derive::{MEMBER_KEY_SALT, derive_member_key};
pub use device::{
    DeviceId, SIBLING_BOX_SALT, SIBLING_SIGN_SALT, derive_sibling_box_key,
    derive_sibling_signing_key,
};
pub use encoding::{decode_signature, encode_signature};
pub use error::IdentityError;
pub use hpke::{HPKE_ENC_BYTES, HPKE_TAG_BYTES, hpke_open, hpke_seal};
pub use keys::{Fingerprint, PublicKey, SecretSeed};
pub use origin::Origin;
pub use pairing::{
    ComparisonCode, GuestPairing, Handshake, HostPairing, MAX_PAIRING_PLAINTEXT, PairingChannel,
    PairingContext, PairingError, PairingInvite, PairingRole, PairingSecret, PairingSlot,
    pairing_commitment,
};
pub use phrase::{PhraseError, RecoveryEntropy, RecoveryPhrase, decode_phrase, encode_phrase};
pub use recovery::{
    PhraseCheck, RECOVERY_BOX_SALT, RECOVERY_SIGN_SALT, RecoveryCommitment, RecoveryKeys,
    check_phrase, derive_recovery_box_key, derive_recovery_key, recover_message,
    recovery_change_message, sign_recover, sign_recovery_change, verify_recover,
    verify_recovery_change,
};
pub use sibling::{
    MAX_SIBLING_SEALED, SiblingError, SiblingPayload, SiblingRecipient, open_sibling_message,
    seal_sibling_message, signed_json,
};
pub use snapshot::{
    MAX_SNAPSHOT_SEALED, RecoverySnapshot, SNAPSHOT_STEP, SnapshotServer, open_snapshot,
    seal_snapshot, seal_snapshot_plaintext, snapshot_plaintext,
};
pub use step_up::{StepUp, StepUpProof, sign_step_up, step_up_message, verify_step_up};

/// Ed25519 signature and signing-key types, re-exported so callers need no direct dependency.
pub use ed25519_dalek::{Signature, SigningKey};
