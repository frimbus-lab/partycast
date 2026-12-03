//! Encrypted pairing messages (identity §15.3): ChaCha20-Poly1305 with a
//! counter per direction, so no nonce is ever used twice under one key.

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use zeroize::Zeroizing;

use super::{PairingError, PairingRole};

/// The largest plaintext of one encrypted pairing message: 192 KiB.
pub const MAX_PAIRING_PLAINTEXT: usize = 192 * 1024;

/// One direction's key and the counter of the next message.
struct Direction {
    key: Zeroizing<[u8; 32]>,
    counter: u64,
}

impl Direction {
    fn new(key: &[u8]) -> Self {
        let mut bytes = Zeroizing::new([0_u8; 32]);
        bytes.copy_from_slice(key);
        Self {
            key: bytes,
            counter: 0,
        }
    }

    /// `0x00000000 ‖ uint64_be(counter)`, then the counter moves on.
    fn next_nonce(&mut self) -> Result<[u8; 12], PairingError> {
        let mut nonce = [0_u8; 12];
        nonce[4..].copy_from_slice(&self.counter.to_be_bytes());
        self.counter = self.counter.checked_add(1).ok_or(PairingError::Ended)?;
        Ok(nonce)
    }

    fn cipher(&self) -> ChaCha20Poly1305 {
        ChaCha20Poly1305::new(&Key::from(*self.key))
    }
}

/// A confirmed pairing's encrypted channel.
///
/// Only [`Handshake::confirm`](super::Handshake::confirm) makes one, so nothing
/// is encrypted before this device's person confirms. The host also cannot
/// send until it has opened the guest's first message, which the guest sends
/// once its own person confirms. Any failure to open ends the channel.
pub struct PairingChannel {
    transcript: [u8; 32],
    send: Direction,
    receive: Direction,
    peer_confirmed: bool,
    ended: bool,
}

impl PairingChannel {
    pub(super) fn new(
        role: PairingRole,
        transcript: [u8; 32],
        send: &[u8],
        receive: &[u8],
    ) -> Self {
        Self {
            transcript,
            send: Direction::new(send),
            receive: Direction::new(receive),
            peer_confirmed: role == PairingRole::Guest,
            ended: false,
        }
    }

    /// Encrypts the next message to the other device.
    ///
    /// # Errors
    /// [`PairingError::Ended`] after a failure, [`PairingError::NotConfirmed`]
    /// for a host that has not opened the guest's first message yet, and
    /// [`PairingError::TooLarge`] above [`MAX_PAIRING_PLAINTEXT`].
    pub fn seal(&mut self, plaintext: &[u8]) -> Result<Vec<u8>, PairingError> {
        if self.ended {
            return Err(PairingError::Ended);
        }
        if !self.peer_confirmed {
            return Err(PairingError::NotConfirmed);
        }
        if plaintext.len() > MAX_PAIRING_PLAINTEXT {
            return Err(PairingError::TooLarge);
        }
        let nonce = self.send.next_nonce()?;
        let payload = Payload {
            msg: plaintext,
            aad: &self.transcript,
        };
        self.send
            .cipher()
            .encrypt(&Nonce::from(nonce), payload)
            .map_err(|_| PairingError::TooLarge)
    }

    /// Decrypts the next message from the other device.
    ///
    /// # Errors
    /// [`PairingError::Ended`] after a failure, and [`PairingError::Decrypt`],
    /// which ends the channel, when the message does not open as the next one.
    pub fn open(&mut self, ciphertext: &[u8]) -> Result<Vec<u8>, PairingError> {
        if self.ended {
            return Err(PairingError::Ended);
        }
        let opened = self.receive.next_nonce().and_then(|nonce| {
            let payload = Payload {
                msg: ciphertext,
                aad: &self.transcript,
            };
            let cipher = self.receive.cipher();
            let plaintext = cipher.decrypt(&Nonce::from(nonce), payload);
            plaintext.map_err(|_| PairingError::Decrypt)
        });
        match opened {
            Ok(plaintext) if plaintext.len() <= MAX_PAIRING_PLAINTEXT => {
                self.peer_confirmed = true;
                Ok(plaintext)
            }
            _ => {
                self.ended = true;
                Err(PairingError::Decrypt)
            }
        }
    }
}

impl std::fmt::Debug for PairingChannel {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PairingChannel")
            .field("sent", &self.send.counter)
            .field("received", &self.receive.counter)
            .field("ended", &self.ended)
            .finish_non_exhaustive()
    }
}
