use hkdf::Hkdf;
use sha2::Sha256;

use crate::{Fingerprint, SecretSeed};

/// HKDF salt for member keys. Changing it changes every member identity.
pub const MEMBER_KEY_SALT: &[u8] = b"partycast/v1/member-key";

/// Derives the Ed25519 seed a device uses on one server.
///
/// `seed = HKDF-SHA256(ikm = master_seed, salt = MEMBER_KEY_SALT,
/// info = UTF-8 fingerprint, L = 32)`. Because the server fingerprint is the
/// `info`, two servers never see the same member key, so they cannot correlate
/// a person across communities.
///
/// # Panics
/// Never: 32 bytes is always a valid HKDF-SHA256 output length.
pub fn derive_member_key(master_seed: &SecretSeed, server: &Fingerprint) -> SecretSeed {
    let hkdf = Hkdf::<Sha256>::new(Some(MEMBER_KEY_SALT), master_seed.as_bytes());
    let mut seed = [0_u8; 32];
    hkdf.expand(server.as_str().as_bytes(), &mut seed)
        .expect("32 bytes is a valid HKDF-SHA256 output length");
    SecretSeed::from_bytes(seed)
}
