//! What only the test vectors need: HPKE with a fixed ephemeral key, and the
//! pairing keys. This lives in the example, outside the library, so no product
//! can seal with a known ephemeral key or read the pairing keys.

use std::convert::Infallible;

use hkdf::Hkdf;
use hpke::aead::ChaCha20Poly1305;
use hpke::kdf::HkdfSha256;
use hpke::kem::X25519HkdfSha256;
use hpke::{Deserializable, Kem, OpModeS, Serializable};
use partycast_identity::{BoxPublicKey, BoxSecret};
use sha2::Sha256;

/// Yields `ikm_e` as the randomness of the ephemeral key, so it is `DeriveKeyPair(ikm_e)`.
struct FixedRng([u8; 32]);

impl rand_core::TryRng for FixedRng {
    type Error = Infallible;

    fn try_next_u32(&mut self) -> Result<u32, Infallible> {
        unimplemented!("HPKE draws whole keys")
    }

    fn try_next_u64(&mut self) -> Result<u64, Infallible> {
        unimplemented!("HPKE draws whole keys")
    }

    fn try_fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), Infallible> {
        dest.copy_from_slice(&self.0[..dest.len()]);
        Ok(())
    }
}

impl rand_core::TryCryptoRng for FixedRng {}

/// `SealBase(pkR = recipient, info, aad = "", pt)` with the ephemeral key
/// `DeriveKeyPair(ikm_e)`: `enc ‖ ct`.
pub fn seal_with_ikm(
    ikm_e: &[u8; 32],
    recipient: &BoxPublicKey,
    info: &[u8],
    plaintext: &[u8],
) -> Vec<u8> {
    let key = <X25519HkdfSha256 as Kem>::PublicKey::from_bytes(&recipient.to_bytes())
        .expect("X25519 key");
    let (enc, ciphertext) =
        hpke::single_shot_seal_with_rng::<ChaCha20Poly1305, HkdfSha256, X25519HkdfSha256>(
            &OpModeS::Base,
            &key,
            info,
            plaintext,
            b"",
            &mut FixedRng(*ikm_e),
        )
        .expect("sealed");
    [enc.to_bytes().to_vec(), ciphertext].concat()
}

/// `k_AG` and `k_GA` of identity §15.2, recomputed from one side's secret.
pub fn pairing_keys(
    own: &BoxSecret,
    peer: &BoxPublicKey,
    transcript: &[u8; 32],
) -> (Vec<u8>, Vec<u8>) {
    let shared = own.agree(peer).expect("not low-order");
    let mut okm = [0_u8; 68];
    Hkdf::<Sha256>::new(Some(transcript), shared.as_ref())
        .expand(b"partycast-pair-keys-v1", &mut okm)
        .expect("68 bytes");
    (okm[..32].to_vec(), okm[32..64].to_vec())
}
