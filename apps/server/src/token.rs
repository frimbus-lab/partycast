//! Random bearer secrets (session tokens, invitation codes, nonces) and the
//! hashes they are stored as.

use anyhow::anyhow;
use data_encoding::BASE64URL_NOPAD;
use sha2::{Digest, Sha256};

/// `N` bytes of system randomness.
///
/// # Errors
/// Fails only if the operating system has no randomness to give.
pub fn random<const N: usize>() -> anyhow::Result<[u8; N]> {
    let mut bytes = [0_u8; N];
    getrandom::fill(&mut bytes).map_err(|error| anyhow!("no system randomness: {error}"))?;
    Ok(bytes)
}

/// `N` random bytes as base64url without padding.
///
/// # Errors
/// Fails only if the operating system has no randomness to give.
pub fn generate<const N: usize>() -> anyhow::Result<String> {
    Ok(BASE64URL_NOPAD.encode(&random::<N>()?))
}

/// What the database stores instead of a secret, so a copy of the database
/// cannot be used to sign in or join.
pub fn hash(secret: &str) -> [u8; 32] {
    Sha256::digest(secret.as_bytes()).into()
}
