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
pub fn derive_member_key(master_seed: &SecretSeed, server: &Fingerprint) -> SecretSeed {
    hkdf32(
        master_seed.as_bytes(),
        MEMBER_KEY_SALT,
        server.as_str().as_bytes(),
    )
}

/// `HKDF(ikm, salt, info)` with 32 bytes of output, kept as a secret.
pub(crate) fn hkdf32(ikm: &[u8], salt: &[u8], info: &[u8]) -> SecretSeed {
    let hkdf = Hkdf::<Sha256>::new(Some(salt), ikm);
    let mut seed = SecretSeed::from_bytes([0_u8; 32]);
    hkdf.expand(info, seed.as_bytes_mut())
        .expect("32 bytes is a valid HKDF-SHA256 output length");
    seed
}
