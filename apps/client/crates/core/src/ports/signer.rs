//! The device's keys. The client core receives public keys and signatures,
//! never a seed: ADR 0039 moves the seed into a key process of its own, and
//! nothing outside [`MemorySigner`] may hold or pass one.

use std::fmt;

use partycast_identity::{
    AuthContext, Fingerprint, PublicKey, SecretSeed, Signature, derive_member_key, sign_member_auth,
};

use super::BoxFuture;

/// Why the device's keys could not sign.
#[derive(Debug, Clone, thiserror::Error)]
pub enum SignerError {
    /// The keys are not available, such as a key process that is not running.
    #[error("the device's keys are not available: {0}")]
    Unavailable(String),
}

/// Signs for the device, with the member key it derives for each server
/// (identity §5).
pub trait Signer: Send + Sync + fmt::Debug {
    /// The member public key this device has on the server `server`.
    fn member_key(&self, server: &Fingerprint) -> BoxFuture<'_, Result<PublicKey, SignerError>>;

    /// Signs the member message of a sign-in (identity §6) with the member
    /// key of `context.server()`.
    fn sign_member_auth(
        &self,
        context: &AuthContext,
    ) -> BoxFuture<'_, Result<Signature, SignerError>>;
}

/// Keys from a master seed held in this process's memory, for tests and this
/// first slice. The seed is zeroed on drop and never printed.
pub struct MemorySigner {
    seed: SecretSeed,
}

impl MemorySigner {
    /// A signer for a new device, with a seed from the operating system's
    /// secure random source.
    ///
    /// # Errors
    /// Fails if the operating system gives no random bytes.
    pub fn generate() -> Result<Self, SignerError> {
        let mut bytes = [0_u8; 32];
        getrandom::fill(&mut bytes).map_err(|error| SignerError::Unavailable(error.to_string()))?;
        Ok(Self {
            seed: SecretSeed::from_bytes(bytes),
        })
    }
}

impl fmt::Debug for MemorySigner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MemorySigner")
            .field("seed", &self.seed)
            .finish()
    }
}

impl Signer for MemorySigner {
    fn member_key(&self, server: &Fingerprint) -> BoxFuture<'_, Result<PublicKey, SignerError>> {
        let key = derive_member_key(&self.seed, server).signing_key();
        Box::pin(async move { Ok(PublicKey::of(&key)) })
    }

    fn sign_member_auth(
        &self,
        context: &AuthContext,
    ) -> BoxFuture<'_, Result<Signature, SignerError>> {
        let key = derive_member_key(&self.seed, context.server()).signing_key();
        let signature = sign_member_auth(&key, context);
        Box::pin(async move { Ok(signature) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_memory_signer_never_prints_its_seed() {
        let signer = MemorySigner::generate().unwrap();
        let printed = format!("{signer:?}");
        assert_eq!(printed, "MemorySigner { seed: SecretSeed(<redacted>) }");
    }
}
