use std::fmt;
use std::str::FromStr;

use ed25519_dalek::{PUBLIC_KEY_LENGTH, SECRET_KEY_LENGTH, SigningKey, VerifyingKey};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::IdentityError;
use crate::encoding::{BASE32_LOWER_NOPAD, base64url, decode_base64url};

const PUBLIC_KEY_PREFIX: &str = "ed25519:";
const FINGERPRINT_PREFIX: &str = "pc1-";
/// Bytes of the SHA-256 digest kept in a fingerprint (160 bits).
const FINGERPRINT_DIGEST_BYTES: usize = 20;
/// Base32 characters needed for 20 bytes without padding.
const FINGERPRINT_BODY_CHARS: usize = 32;

/// A 32-byte secret: a device master seed or an Ed25519 key seed.
///
/// Zeroed on drop and never printed by `Debug`.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct SecretSeed([u8; SECRET_KEY_LENGTH]);

impl SecretSeed {
    pub const fn from_bytes(bytes: [u8; SECRET_KEY_LENGTH]) -> Self {
        Self(bytes)
    }

    pub const fn as_bytes(&self) -> &[u8; SECRET_KEY_LENGTH] {
        &self.0
    }

    pub(crate) const fn as_bytes_mut(&mut self) -> &mut [u8; SECRET_KEY_LENGTH] {
        &mut self.0
    }

    pub fn signing_key(&self) -> SigningKey {
        SigningKey::from_bytes(&self.0)
    }
}

impl fmt::Debug for SecretSeed {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretSeed(<redacted>)")
    }
}

/// An Ed25519 public key in its wire form, `ed25519:<base64url>`.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct PublicKey(VerifyingKey);

impl PublicKey {
    pub fn of(signing_key: &SigningKey) -> Self {
        Self(signing_key.verifying_key())
    }

    pub const fn verifying_key(&self) -> &VerifyingKey {
        &self.0
    }

    pub fn to_bytes(&self) -> [u8; PUBLIC_KEY_LENGTH] {
        self.0.to_bytes()
    }

    pub fn fingerprint(&self) -> Fingerprint {
        let digest = Sha256::digest(self.to_bytes());
        let body = BASE32_LOWER_NOPAD.encode(&digest[..FINGERPRINT_DIGEST_BYTES]);
        Fingerprint(format!("{FINGERPRINT_PREFIX}{body}"))
    }
}

impl fmt::Display for PublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{PUBLIC_KEY_PREFIX}{}", base64url(&self.to_bytes()))
    }
}

impl fmt::Debug for PublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "PublicKey({self})")
    }
}

impl FromStr for PublicKey {
    type Err = IdentityError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let body = text
            .strip_prefix(PUBLIC_KEY_PREFIX)
            .ok_or(IdentityError::MalformedPublicKey)?;
        let bytes =
            decode_base64url::<PUBLIC_KEY_LENGTH>(body).ok_or(IdentityError::MalformedPublicKey)?;
        let key = VerifyingKey::from_bytes(&bytes).map_err(|_| IdentityError::InvalidPublicKey)?;
        // `from_bytes` also accepts encodings with y >= p and small-order points;
        // the specification requires rejecting both.
        let canonical = key.to_edwards().compress().to_bytes() == bytes;
        if !canonical || key.is_weak() {
            return Err(IdentityError::InvalidPublicKey);
        }
        Ok(Self(key))
    }
}

/// A server fingerprint, `pc1-` followed by 32 lowercase base32 characters.
///
/// It identifies a server's key in invitation links and is pinned by clients on
/// first contact. It is also the HKDF `info` for per-server member keys.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct Fingerprint(String);

impl Fingerprint {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for Fingerprint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl fmt::Debug for Fingerprint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Fingerprint({})", self.0)
    }
}

impl FromStr for Fingerprint {
    type Err = IdentityError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let body = text
            .strip_prefix(FINGERPRINT_PREFIX)
            .ok_or(IdentityError::MalformedFingerprint)?;
        let decodes = BASE32_LOWER_NOPAD
            .decode(body.as_bytes())
            .is_ok_and(|bytes| bytes.len() == FINGERPRINT_DIGEST_BYTES);
        if body.len() != FINGERPRINT_BODY_CHARS || !decodes {
            return Err(IdentityError::MalformedFingerprint);
        }
        Ok(Self(text.to_owned()))
    }
}
