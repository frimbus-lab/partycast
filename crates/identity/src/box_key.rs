use std::fmt;
use std::str::FromStr;

use x25519_dalek::{PublicKey as X25519Public, StaticSecret};
use zeroize::Zeroizing;

use crate::encoding::{base64url, decode_base64url};
use crate::{IdentityError, SecretSeed};

const BOX_KEY_BYTES: usize = 32;

/// An X25519 private key (RFC 7748): a sibling box key or a recovery box key.
///
/// Zeroed on drop and never printed by `Debug`.
pub struct BoxSecret(StaticSecret);

impl BoxSecret {
    /// The private key whose 32 bytes are `seed`; X25519 clamps them when used.
    pub fn from_seed(seed: &SecretSeed) -> Self {
        Self(StaticSecret::from(*seed.as_bytes()))
    }

    /// The private key's 32 bytes, unclamped, as derived.
    pub fn as_bytes(&self) -> &[u8; BOX_KEY_BYTES] {
        self.0.as_bytes()
    }

    pub fn public_key(&self) -> BoxPublicKey {
        BoxPublicKey(X25519Public::from(&self.0).to_bytes())
    }

    /// `X25519(self, peer)`.
    ///
    /// # Errors
    /// [`IdentityError::ZeroSharedSecret`] when the result is all zeros, as for
    /// a low-order `peer` (RFC 7748 §6.1).
    pub fn agree(&self, peer: &BoxPublicKey) -> Result<Zeroizing<[u8; 32]>, IdentityError> {
        let shared = self.0.diffie_hellman(&X25519Public::from(peer.0));
        if !shared.was_contributory() {
            return Err(IdentityError::ZeroSharedSecret);
        }
        Ok(Zeroizing::new(shared.to_bytes()))
    }
}

impl fmt::Debug for BoxSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("BoxSecret(<redacted>)")
    }
}

/// An X25519 public key in its wire form, `b64u` of 32 bytes.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct BoxPublicKey([u8; BOX_KEY_BYTES]);

impl BoxPublicKey {
    pub const fn from_bytes(bytes: [u8; BOX_KEY_BYTES]) -> Self {
        Self(bytes)
    }

    pub const fn to_bytes(&self) -> [u8; BOX_KEY_BYTES] {
        self.0
    }
}

impl fmt::Display for BoxPublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&base64url(&self.0))
    }
}

impl fmt::Debug for BoxPublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "BoxPublicKey({self})")
    }
}

impl FromStr for BoxPublicKey {
    type Err = IdentityError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        decode_base64url::<BOX_KEY_BYTES>(text)
            .map(Self)
            .ok_or(IdentityError::MalformedBoxKey)
    }
}
