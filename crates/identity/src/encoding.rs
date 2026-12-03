use data_encoding::{BASE64URL_NOPAD, Encoding, Specification};
use ed25519_dalek::{SIGNATURE_LENGTH, Signature};
use std::sync::LazyLock;

use crate::IdentityError;

/// RFC 4648 base32 alphabet in lowercase, without padding.
///
/// Lowercase keeps fingerprints readable in URLs and avoids case-folding bugs
/// when people compare them by eye.
pub(crate) static BASE32_LOWER_NOPAD: LazyLock<Encoding> = LazyLock::new(|| {
    let mut spec = Specification::new();
    spec.symbols.push_str("abcdefghijklmnopqrstuvwxyz234567");
    spec.encoding()
        .expect("static base32 specification is valid")
});

/// `msg(a, b, …)` of identity §6: the lines joined with LF, without a trailing LF.
pub(crate) fn lines(parts: &[&str]) -> Vec<u8> {
    parts.join("\n").into_bytes()
}

/// Decodes canonical lowercase base32 of exactly `N` bytes.
pub(crate) fn decode_base32_lower<const N: usize>(text: &str) -> Option<[u8; N]> {
    let bytes = BASE32_LOWER_NOPAD.decode(text.as_bytes()).ok()?;
    bytes.try_into().ok()
}

pub(crate) fn base64url(bytes: &[u8]) -> String {
    BASE64URL_NOPAD.encode(bytes)
}

pub(crate) fn decode_base64url<const N: usize>(text: &str) -> Option<[u8; N]> {
    let bytes = BASE64URL_NOPAD.decode(text.as_bytes()).ok()?;
    bytes.try_into().ok()
}

/// Encodes a signature as unpadded base64url, the only wire form.
pub fn encode_signature(signature: &Signature) -> String {
    base64url(&signature.to_bytes())
}

/// Decodes an unpadded base64url signature.
///
/// # Errors
/// Returns [`IdentityError::MalformedSignature`] for any other length or alphabet.
pub fn decode_signature(text: &str) -> Result<Signature, IdentityError> {
    decode_base64url::<SIGNATURE_LENGTH>(text)
        .map(|bytes| Signature::from_bytes(&bytes))
        .ok_or(IdentityError::MalformedSignature)
}
