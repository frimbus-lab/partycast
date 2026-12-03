//! Pairing a new device through a relay server (identity §15).

mod channel;
mod code;
mod handshake;

pub use channel::{MAX_PAIRING_PLAINTEXT, PairingChannel};
pub use code::{PairingInvite, PairingSlot};
pub use handshake::{
    ComparisonCode, GuestPairing, Handshake, HostPairing, PairingContext, PairingRole,
    PairingSecret, pairing_commitment,
};

/// Every way a pairing ends early. Each ends the pairing on both sides.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum PairingError {
    #[error("the guest's reveal does not match its commitment")]
    CommitmentMismatch,
    #[error("the shared secret is all zeros")]
    ZeroSharedSecret,
    #[error("the guest has not confirmed yet")]
    NotConfirmed,
    #[error("a pairing message is larger than 192 KiB")]
    TooLarge,
    #[error("a pairing message did not decrypt")]
    Decrypt,
    #[error("the pairing has ended")]
    Ended,
}
