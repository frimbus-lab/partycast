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
    #[error("box key must be 43 base64url characters")]
    MalformedBoxKey,
    #[error("device id must be 22 base64url characters")]
    MalformedDeviceId,
    #[error("key id must be a decimal integer from 0 to 2^53 - 1")]
    MalformedKeyId,
    #[error("device label must not contain a line feed")]
    MalformedLabel,
    #[error("recovery commitment must be 43 base64url characters")]
    MalformedCommitment,
    #[error("proof must be a nonce, one space and a signature")]
    MalformedProof,
    #[error("code must be 26 base32 characters encoding 16 bytes")]
    MalformedCode,
    #[error("recovery link must be `<origin>/r/<code>#<fingerprint>` or its app link")]
    MalformedLink,
    #[error("pairing slot must be 8 Crockford base32 characters")]
    MalformedSlot,
    #[error("pairing code must be `XXXX-XXXX@host[:port]` or its app link")]
    MalformedPairingCode,
    #[error("the X25519 shared secret is all zeros")]
    ZeroSharedSecret,
    #[error("a sealed payload did not open")]
    Unsealed,
    #[error("a payload is too large to seal")]
    TooLarge,
}
