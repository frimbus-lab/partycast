//! The pairing handshake (identity §15.2): commitment, transcript, key schedule
//! and comparison code. Its result, a [`Handshake`], becomes a
//! [`PairingChannel`](super::PairingChannel) only once the person confirms.

use std::fmt;

use hkdf::Hkdf;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use super::channel::PairingChannel;
use super::{PairingError, PairingSlot};
use crate::encoding::{base64url, lines};
use crate::{BoxPublicKey, BoxSecret, Origin};

const COMMIT_CONTEXT: &str = "partycast-pair-commit-v1";
const TRANSCRIPT_CONTEXT: &str = "partycast-pair-v1";
const KEYS_INFO: &[u8] = b"partycast-pair-keys-v1";
const NONCE_BYTES: usize = 32;
/// Two 32-byte keys and 4 bytes for the comparison code.
const OKM_BYTES: usize = 68;

/// Which side of a pairing this device is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PairingRole {
    /// The device that is already linked and opened the slot (`A`).
    Host,
    /// The new device (`G`).
    Guest,
}

/// One side's fresh X25519 key pair and 32-byte nonce for one pairing.
#[derive(Debug)]
pub struct PairingSecret {
    key: BoxSecret,
    nonce: [u8; NONCE_BYTES],
}

impl PairingSecret {
    /// `key` and `nonce` MUST come from a secure random source, fresh for each pairing.
    pub const fn new(key: BoxSecret, nonce: [u8; NONCE_BYTES]) -> Self {
        Self { key, nonce }
    }

    pub fn public_key(&self) -> BoxPublicKey {
        self.key.public_key()
    }

    pub const fn nonce(&self) -> &[u8; NONCE_BYTES] {
        &self.nonce
    }
}

/// `b64u(SHA-256(msg("partycast-pair-commit-v1", b64u(G_pub), b64u(nG))))`.
pub fn pairing_commitment(guest_key: &BoxPublicKey, guest_nonce: &[u8; NONCE_BYTES]) -> String {
    let message = lines(&[
        COMMIT_CONTEXT,
        &guest_key.to_string(),
        &base64url(guest_nonce),
    ]);
    base64url(&Sha256::digest(message))
}

/// The slot and relay a pairing runs through, which the transcript binds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairingContext {
    pub slot: PairingSlot,
    pub relay: Origin,
}

struct Offer<'a> {
    host_key: &'a BoxPublicKey,
    host_nonce: &'a [u8; NONCE_BYTES],
    guest_key: &'a BoxPublicKey,
    guest_nonce: &'a [u8; NONCE_BYTES],
}

fn transcript(context: &PairingContext, offer: &Offer<'_>) -> [u8; 32] {
    let message = lines(&[
        TRANSCRIPT_CONTEXT,
        &context.slot.to_string(),
        context.relay.as_str(),
        &offer.host_key.to_string(),
        &offer.guest_key.to_string(),
        &base64url(offer.host_nonce),
        &base64url(offer.guest_nonce),
    ]);
    Sha256::digest(message).into()
}

/// The host's side, from the guest's commitment to its reveal.
#[derive(Debug)]
pub struct HostPairing {
    context: PairingContext,
    secret: PairingSecret,
    commitment: String,
}

impl HostPairing {
    /// Starts once the guest's `commit` message has arrived; the host then sends
    /// its offer, [`PairingSecret::public_key`] and [`PairingSecret::nonce`].
    pub fn new(context: PairingContext, secret: PairingSecret, commitment: &str) -> Self {
        let commitment = commitment.to_owned();
        Self {
            context,
            secret,
            commitment,
        }
    }

    pub const fn secret(&self) -> &PairingSecret {
        &self.secret
    }

    /// Takes the guest's reveal.
    ///
    /// # Errors
    /// [`PairingError::CommitmentMismatch`] if it does not match the
    /// commitment, and [`PairingError::ZeroSharedSecret`] for a low-order key.
    pub fn reveal(
        self,
        guest_key: &BoxPublicKey,
        guest_nonce: &[u8; NONCE_BYTES],
    ) -> Result<Handshake, PairingError> {
        if pairing_commitment(guest_key, guest_nonce) != self.commitment {
            return Err(PairingError::CommitmentMismatch);
        }
        let offer = Offer {
            host_key: &self.secret.public_key(),
            host_nonce: &self.secret.nonce,
            guest_key,
            guest_nonce,
        };
        Handshake::derive(
            PairingRole::Host,
            &self.context,
            &self.secret.key,
            guest_key,
            &offer,
        )
    }
}

/// The guest's side, from its commitment to the host's offer.
#[derive(Debug)]
pub struct GuestPairing {
    context: PairingContext,
    secret: PairingSecret,
}

impl GuestPairing {
    pub const fn new(context: PairingContext, secret: PairingSecret) -> Self {
        Self { context, secret }
    }

    /// The guest's first message: the commitment to its key and nonce.
    pub fn commitment(&self) -> String {
        pairing_commitment(&self.secret.public_key(), &self.secret.nonce)
    }

    /// Takes the host's offer; the guest then sends its reveal,
    /// [`PairingSecret::public_key`] and [`PairingSecret::nonce`].
    ///
    /// # Errors
    /// [`PairingError::ZeroSharedSecret`] for a low-order host key.
    pub fn offer(
        &self,
        host_key: &BoxPublicKey,
        host_nonce: &[u8; NONCE_BYTES],
    ) -> Result<Handshake, PairingError> {
        let offer = Offer {
            host_key,
            host_nonce,
            guest_key: &self.secret.public_key(),
            guest_nonce: &self.secret.nonce,
        };
        Handshake::derive(
            PairingRole::Guest,
            &self.context,
            &self.secret.key,
            host_key,
            &offer,
        )
    }

    pub const fn secret(&self) -> &PairingSecret {
        &self.secret
    }
}

/// Both sides' agreed keys, before the person confirms the comparison code.
pub struct Handshake {
    role: PairingRole,
    transcript: [u8; 32],
    okm: Zeroizing<[u8; OKM_BYTES]>,
}

impl Handshake {
    fn derive(
        role: PairingRole,
        context: &PairingContext,
        own: &BoxSecret,
        peer: &BoxPublicKey,
        offer: &Offer<'_>,
    ) -> Result<Self, PairingError> {
        let shared = own
            .agree(peer)
            .map_err(|_| PairingError::ZeroSharedSecret)?;
        let transcript = transcript(context, offer);
        let mut okm = Zeroizing::new([0_u8; OKM_BYTES]);
        Hkdf::<Sha256>::new(Some(&transcript), shared.as_ref())
            .expand(KEYS_INFO, okm.as_mut())
            .expect("68 bytes is a valid HKDF-SHA256 output length");
        Ok(Self {
            role,
            transcript,
            okm,
        })
    }

    /// `T`, the transcript hash, which is also the AEAD's associated data.
    pub const fn transcript(&self) -> &[u8; 32] {
        &self.transcript
    }

    /// The six digits both screens show: `uint32_be(okm[64..68]) mod 1000000`.
    pub fn comparison_code(&self) -> ComparisonCode {
        let mut bytes = [0_u8; 4];
        bytes.copy_from_slice(&self.okm[64..OKM_BYTES]);
        ComparisonCode(u32::from_be_bytes(bytes) % 1_000_000)
    }

    /// The person confirmed that both screens show the same digits.
    pub fn confirm(self) -> PairingChannel {
        let (host_to_guest, guest_to_host) = self.okm[..64].split_at(32);
        let (send, receive) = match self.role {
            PairingRole::Host => (host_to_guest, guest_to_host),
            PairingRole::Guest => (guest_to_host, host_to_guest),
        };
        PairingChannel::new(self.role, self.transcript, send, receive)
    }
}

impl fmt::Debug for Handshake {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Handshake")
            .field("role", &self.role)
            .field("okm", &"<redacted>")
            .finish_non_exhaustive()
    }
}

/// The six-digit comparison code, shown as two groups of three ("048 213").
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ComparisonCode(u32);

impl ComparisonCode {
    /// The six digits without the space, with leading zeros.
    pub fn digits(&self) -> String {
        format!("{:06}", self.0)
    }
}

impl fmt::Display for ComparisonCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let digits = self.digits();
        write!(f, "{} {}", &digits[..3], &digits[3..])
    }
}
