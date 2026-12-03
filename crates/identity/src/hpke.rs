//! HPKE (RFC 9180) in base mode with DHKEM(X25519, HKDF-SHA256), HKDF-SHA256
//! and ChaCha20-Poly1305, single-shot (identity §10). A sealed payload is
//! `enc ‖ ct`.

use hpke::aead::ChaCha20Poly1305;
use hpke::kdf::HkdfSha256;
use hpke::kem::X25519HkdfSha256;
use hpke::{Deserializable, Kem, OpModeR, OpModeS, Serializable};

use crate::{BoxPublicKey, BoxSecret, IdentityError};

type Suite = X25519HkdfSha256;
/// The length of `enc`, an X25519 public key.
pub const HPKE_ENC_BYTES: usize = 32;
/// The length of the ChaCha20-Poly1305 tag.
pub const HPKE_TAG_BYTES: usize = 16;

fn recipient_key(recipient: &BoxPublicKey) -> <Suite as Kem>::PublicKey {
    <Suite as Kem>::PublicKey::from_bytes(&recipient.to_bytes())
        .expect("every 32 bytes are an X25519 public key")
}

fn join(enc: &<Suite as Kem>::EncappedKey, ciphertext: Vec<u8>) -> Vec<u8> {
    let mut sealed = enc.to_bytes().to_vec();
    sealed.extend(ciphertext);
    sealed
}

/// `SealBase(pkR = recipient, info, aad, pt)` with a fresh ephemeral key.
///
/// # Errors
/// [`IdentityError::ZeroSharedSecret`] for a low-order recipient key.
pub fn hpke_seal(
    recipient: &BoxPublicKey,
    info: &[u8],
    aad: &[u8],
    plaintext: &[u8],
) -> Result<Vec<u8>, IdentityError> {
    let (enc, ciphertext) = hpke::single_shot_seal::<ChaCha20Poly1305, HkdfSha256, Suite>(
        &OpModeS::Base,
        &recipient_key(recipient),
        info,
        plaintext,
        aad,
    )
    .map_err(|_| IdentityError::ZeroSharedSecret)?;
    Ok(join(&enc, ciphertext))
}

/// `OpenBase(enc, skR = recipient, info, aad, ct)` of a sealed `enc ‖ ct`.
///
/// # Errors
/// [`IdentityError::Unsealed`] for anything that does not open.
pub fn hpke_open(
    recipient: &BoxSecret,
    info: &[u8],
    aad: &[u8],
    sealed: &[u8],
) -> Result<Vec<u8>, IdentityError> {
    if sealed.len() < HPKE_ENC_BYTES + HPKE_TAG_BYTES {
        return Err(IdentityError::Unsealed);
    }
    let (enc, ciphertext) = sealed.split_at(HPKE_ENC_BYTES);
    let unsealed = |_| IdentityError::Unsealed;
    let key = <Suite as Kem>::PrivateKey::from_bytes(recipient.as_bytes()).map_err(unsealed)?;
    let enc = <Suite as Kem>::EncappedKey::from_bytes(enc).map_err(unsealed)?;
    hpke::single_shot_open::<ChaCha20Poly1305, HkdfSha256, Suite>(
        &OpModeR::Base,
        &key,
        &enc,
        info,
        ciphertext,
        aad,
    )
    .map_err(unsealed)
}
