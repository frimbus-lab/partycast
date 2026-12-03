//! The server password (ADR 0035, joining.md §4): its rules, and the
//! Argon2id hash the database keeps instead of it.

pub mod attempts;
pub mod host;
pub mod store;

use std::fmt;

use anyhow::anyhow;
use argon2::password_hash::Error as HashError;
use argon2::{
    ARGON2ID_IDENT, Algorithm, Argon2, Params, PasswordHash, PasswordHasher, PasswordVerifier,
    Version,
};
use icu_normalizer::ComposingNormalizer;
use zeroize::Zeroizing;

use crate::token;

/// Shortest password, in Unicode scalar values after NFC.
pub const MIN_CHARS: usize = 8;
/// Longest password, in Unicode scalar values after NFC.
pub const MAX_CHARS: usize = 128;
/// Longest input normalized at all. NFC composes at most a few characters
/// into one, so nothing longer can be [`MAX_CHARS`] after it, and a huge
/// body costs no normalizing.
const MAX_RAW_CHARS: usize = MAX_CHARS * 8;

/// Argon2id memory in KiB (19 MiB), passes and lanes: OWASP's minimum,
/// chosen for small VPSes (ADR 0035).
const MEMORY_KIB: u32 = 19_456;
const PASSES: u32 = 2;
const LANES: u32 = 1;
const OUTPUT_BYTES: usize = 32;
const SALT_BYTES: usize = 16;

/// A password that follows the rules, normalized to NFC. Never shown in
/// `Debug` output, and wiped from memory when dropped.
pub struct Password(Zeroizing<String>);

impl Password {
    /// `raw` normalized to NFC, if it is then 8 to 128 characters.
    pub fn new(raw: &str) -> Option<Self> {
        if raw.chars().count() > MAX_RAW_CHARS {
            return None;
        }
        let normalized = Zeroizing::new(ComposingNormalizer::new_nfc().normalize(raw).into_owned());
        let length = normalized.chars().count();
        (MIN_CHARS..=MAX_CHARS)
            .contains(&length)
            .then(|| Self(normalized))
    }

    fn bytes(&self) -> &[u8] {
        self.0.as_bytes()
    }
}

impl fmt::Debug for Password {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Password(<redacted>)")
    }
}

/// What checking a password against the stored hash found.
#[derive(Debug, PartialEq, Eq)]
pub enum Check {
    Wrong,
    /// Right. `rehashed` is a new hash with the current parameters, when the
    /// stored one was made with others.
    Right {
        rehashed: Option<String>,
    },
}

/// The current parameters: m = 19456 KiB, t = 2, p = 1, 32-byte output.
fn params() -> Params {
    Params::new(MEMORY_KIB, PASSES, LANES, Some(OUTPUT_BYTES)).expect("the parameters are valid")
}

fn hasher() -> Argon2<'static> {
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params())
}

/// Hashes `password` with a fresh 16-byte salt and the current parameters,
/// as a PHC string. Takes about 19 MiB and tens of milliseconds: run it on
/// a blocking thread.
///
/// # Errors
/// Fails only when no randomness is available.
pub fn hash(password: &Password) -> anyhow::Result<String> {
    hash_with_salt(password, &token::random::<SALT_BYTES>()?)
}

fn hash_with_salt(password: &Password, salt: &[u8]) -> anyhow::Result<String> {
    let hash = hasher()
        .hash_password_with_salt(password.bytes(), salt)
        .map_err(|error| anyhow!("cannot hash the password: {error}"))?;
    Ok(hash.to_string())
}

/// Checks `password` against `stored` with the parameters `stored` names,
/// and rehashes a right one whose parameters are not the current ones.
///
/// # Errors
/// Fails when `stored` is not an Argon2 PHC string, or rehashing fails.
pub fn check(password: &Password, stored: &str) -> anyhow::Result<Check> {
    let parsed = PasswordHash::new(stored)
        .map_err(|error| anyhow!("the stored hash is invalid: {error}"))?;
    match hasher().verify_password(password.bytes(), &parsed) {
        Ok(()) => {}
        Err(HashError::PasswordInvalid) => return Ok(Check::Wrong),
        Err(error) => return Err(anyhow!("cannot check the password: {error}")),
    }
    let rehashed = (!is_current(&parsed)).then(|| hash(password)).transpose()?;
    Ok(Check::Right { rehashed })
}

/// Whether `hash` was made with the current algorithm and parameters.
fn is_current(hash: &PasswordHash) -> bool {
    hash.algorithm == ARGON2ID_IDENT
        && hash.version == Some(Version::V0x13.into())
        && hash.salt.is_some_and(|salt| salt.len() == SALT_BYTES)
        && Params::try_from(hash).is_ok_and(|stored| stored == params())
}

#[cfg(test)]
mod tests;
