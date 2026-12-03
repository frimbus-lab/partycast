use std::fmt;
use std::str::FromStr;

use ed25519_dalek::{Signature, Signer, SigningKey};
use sha2::{Digest, Sha256};

use crate::auth::{AuthContext, verify};
use crate::derive::hkdf32;
use crate::encoding::{base64url, decode_base64url, lines};
use crate::{
    BoxPublicKey, BoxSecret, Fingerprint, IdentityError, PhraseError, PublicKey, RecoveryEntropy,
    SecretSeed, decode_phrase,
};

/// HKDF salt of the recovery key (identity §14.2).
pub const RECOVERY_SIGN_SALT: &[u8] = b"partycast/v1/recovery-sign";
/// HKDF salt of the recovery box key (identity §14.2).
pub const RECOVERY_BOX_SALT: &[u8] = b"partycast/v1/recovery-box";
const COMMITMENT_CONTEXT: &str = "partycast-recovery-commitment-v1";
const RECOVER_CONTEXT: &str = "partycast-recover-v1";
const CHANGE_CONTEXT: &str = "partycast-recovery-change-v1";

/// The Ed25519 seed of the recovery key behind a phrase.
pub fn derive_recovery_key(entropy: &RecoveryEntropy) -> SecretSeed {
    hkdf32(entropy.as_bytes(), RECOVERY_SIGN_SALT, b"")
}

/// The X25519 recovery box key, which recovery snapshots are sealed to.
pub fn derive_recovery_box_key(entropy: &RecoveryEntropy) -> BoxSecret {
    BoxSecret::from_seed(&hkdf32(entropy.as_bytes(), RECOVERY_BOX_SALT, b""))
}

/// What a server stores for a member's phrase (identity §14.3):
/// `b64u(SHA-256(msg("partycast-recovery-commitment-v1", fingerprint, recovery key)))`.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct RecoveryCommitment(String);

impl RecoveryCommitment {
    /// The commitment to `recovery_key` on the server `server`.
    pub fn of(server: &Fingerprint, recovery_key: &PublicKey) -> Self {
        let message = lines(&[
            COMMITMENT_CONTEXT,
            server.as_str(),
            &recovery_key.to_string(),
        ]);
        Self(base64url(&Sha256::digest(message)))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for RecoveryCommitment {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl fmt::Debug for RecoveryCommitment {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "RecoveryCommitment({})", self.0)
    }
}

impl FromStr for RecoveryCommitment {
    type Err = IdentityError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        decode_base64url::<32>(text).ok_or(IdentityError::MalformedCommitment)?;
        Ok(Self(text.to_owned()))
    }
}

/// Bytes the recovery key signs to enroll `device_key`, the new device's
/// member key on this server (identity §14.4).
pub fn recover_message(context: &AuthContext, device_key: &PublicKey) -> Vec<u8> {
    lines(&[
        RECOVER_CONTEXT,
        context.origin().as_str(),
        context.server().as_str(),
        context.server_nonce(),
        context.client_nonce(),
        &context.issued_at().to_string(),
        &device_key.to_string(),
    ])
}

pub fn sign_recover(
    recovery_key: &SigningKey,
    context: &AuthContext,
    device_key: &PublicKey,
) -> Signature {
    recovery_key.sign(&recover_message(context, device_key))
}

/// Verifies the recovery key's signature of a recover message.
///
/// # Errors
/// Returns [`IdentityError::BadSignature`] if the signature does not verify.
pub fn verify_recover(
    recovery_key: &PublicKey,
    context: &AuthContext,
    device_key: &PublicKey,
    signature: &Signature,
) -> Result<(), IdentityError> {
    verify(
        recovery_key,
        &recover_message(context, device_key),
        signature,
    )
}

/// The public keys a recovery change names (identity §16.1): the new
/// recovery key and recovery box key, or `None` when the phrase is removed.
pub type RecoveryKeys<'a> = Option<(&'a PublicKey, &'a BoxPublicKey)>;

/// Bytes the current recovery key signs to replace itself with `next`
/// (identity §16.1): `msg("partycast-recovery-change-v1", current key,
/// new key or "-", new box key or "-")`.
pub fn recovery_change_message(current: &PublicKey, next: RecoveryKeys<'_>) -> Vec<u8> {
    let (key, box_key) = next.map_or_else(
        || ("-".to_owned(), "-".to_owned()),
        |(key, box_key)| (key.to_string(), box_key.to_string()),
    );
    lines(&[CHANGE_CONTEXT, &current.to_string(), &key, &box_key])
}

/// Signs a recovery change with `current`, the recovery key being replaced.
pub fn sign_recovery_change(current: &SigningKey, next: RecoveryKeys<'_>) -> Signature {
    current.sign(&recovery_change_message(&PublicKey::of(current), next))
}

/// Verifies that the holder of `current` signed the change to `next`.
///
/// # Errors
/// Returns [`IdentityError::BadSignature`] if the signature does not verify.
pub fn verify_recovery_change(
    current: &PublicKey,
    next: RecoveryKeys<'_>,
    signature: &Signature,
) -> Result<(), IdentityError> {
    verify(current, &recovery_change_message(current, next), signature)
}

/// The outcome of checking typed words against the phrase a device knows (identity §14.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PhraseCheck {
    /// The words derive the recovery public key the device keeps.
    Matches,
    /// The words are a valid phrase, but not this person's.
    DoesNotMatch,
    /// The device keeps no recovery public key, so it cannot tell.
    NoRecoveryKey,
}

/// Checks `typed` against `kept`, the recovery public key this device keeps,
/// without contacting a server. The entropy and private key are erased on return.
///
/// # Errors
/// Returns the [`PhraseError`] of [`decode_phrase`] when `typed` is not a valid
/// phrase and a key is kept.
pub fn check_phrase(typed: &str, kept: Option<&PublicKey>) -> Result<PhraseCheck, PhraseError> {
    let Some(kept) = kept else {
        return Ok(PhraseCheck::NoRecoveryKey);
    };
    let entropy = decode_phrase(typed)?;
    let derived = PublicKey::of(&derive_recovery_key(&entropy).signing_key());
    Ok(if derived == *kept {
        PhraseCheck::Matches
    } else {
        PhraseCheck::DoesNotMatch
    })
}
