use std::fmt;
use std::str::FromStr;

use sha2::{Digest, Sha256};

use crate::derive::hkdf32;
use crate::encoding::{base64url, decode_base64url, lines};
use crate::{BoxSecret, IdentityError, PublicKey, SecretSeed};

/// HKDF salt of the sibling signing key (identity §11).
pub const SIBLING_SIGN_SALT: &[u8] = b"partycast/v1/sibling-sign";
/// HKDF salt of the sibling box key (identity §11).
pub const SIBLING_BOX_SALT: &[u8] = b"partycast/v1/sibling-box";
const DEVICE_ID_CONTEXT: &str = "partycast-device-id-v1";
const DEVICE_ID_BYTES: usize = 16;

/// The Ed25519 seed of the key this device signs sibling messages with.
///
/// The same on every server, so it never reaches a server outside a sealed payload.
pub fn derive_sibling_signing_key(master_seed: &SecretSeed) -> SecretSeed {
    hkdf32(master_seed.as_bytes(), SIBLING_SIGN_SALT, b"")
}

/// The X25519 key other devices of the same person seal messages to.
pub fn derive_sibling_box_key(master_seed: &SecretSeed) -> BoxSecret {
    BoxSecret::from_seed(&hkdf32(master_seed.as_bytes(), SIBLING_BOX_SALT, b""))
}

/// A device's id among the person's devices: `b64u` of the first 16 bytes of
/// `SHA-256(msg("partycast-device-id-v1", sibling signing public key))`.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct DeviceId(String);

impl DeviceId {
    /// The id of the device whose sibling signing public key is `sibling_key`.
    pub fn of(sibling_key: &PublicKey) -> Self {
        let digest = Sha256::digest(lines(&[DEVICE_ID_CONTEXT, &sibling_key.to_string()]));
        Self(base64url(&digest[..DEVICE_ID_BYTES]))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for DeviceId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl fmt::Debug for DeviceId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "DeviceId({})", self.0)
    }
}

impl FromStr for DeviceId {
    type Err = IdentityError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        decode_base64url::<DEVICE_ID_BYTES>(text).ok_or(IdentityError::MalformedDeviceId)?;
        Ok(Self(text.to_owned()))
    }
}
