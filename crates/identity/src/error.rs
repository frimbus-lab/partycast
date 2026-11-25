/// Every way identity input can be rejected.
///
/// Variants are deliberately coarse: callers on the network boundary should map
/// all of them to the same "unauthorized" response rather than reveal which check
/// failed.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum IdentityError {
    #[error("public key must be `ed25519:` followed by 43 base64url characters")]
    MalformedPublicKey,
    #[error("public key is not a canonical, full-order Ed25519 point")]
    InvalidPublicKey,
    #[error("fingerprint must be `pc1-` followed by 32 lowercase base32 characters")]
    MalformedFingerprint,
    #[error("origin must be a canonical `scheme://host[:port]` origin")]
    MalformedOrigin,
    #[error("nonce must be 43 base64url characters")]
    MalformedNonce,
    #[error("issued_at must be at most 2^53 - 1")]
    MalformedTimestamp,
    #[error("signature must be 86 base64url characters")]
    MalformedSignature,
    #[error("signature does not verify")]
    BadSignature,
}
