//! The recovery snapshot (identity §14.6): the list of servers, padded and
//! sealed with HPKE to the recovery box key.

use serde::{Deserialize, Serialize};

use crate::encoding::{base64url, lines};
use crate::{BoxPublicKey, BoxSecret, Fingerprint, IdentityError, hpke_open, hpke_seal};

const SNAPSHOT_CONTEXT: &str = "partycast-recovery-snapshot-v1";
/// Plaintexts are padded with spaces to a multiple of this many bytes.
pub const SNAPSHOT_STEP: usize = 4096;
/// The largest sealed snapshot, decoded: 64 KiB.
pub const MAX_SNAPSHOT_SEALED: usize = 64 * 1024;

/// One server in a snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotServer {
    pub origin: String,
    pub fingerprint: String,
    pub key: String,
    pub name: String,
}

/// The snapshot's content, serialized as JSON in this field order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverySnapshot {
    pub v: u64,
    /// Unix seconds.
    pub written_at: u64,
    pub servers: Vec<SnapshotServer>,
}

fn info(server: &Fingerprint) -> Vec<u8> {
    lines(&[SNAPSHOT_CONTEXT, server.as_str()])
}

/// The snapshot's JSON followed by spaces up to the next multiple of 4096 bytes.
///
/// # Panics
/// Never: a snapshot always serializes.
pub fn snapshot_plaintext(snapshot: &RecoverySnapshot) -> Vec<u8> {
    let mut plaintext = serde_json::to_vec(snapshot).expect("snapshots serialize");
    let padded = plaintext.len().div_ceil(SNAPSHOT_STEP) * SNAPSHOT_STEP;
    plaintext.resize(padded, b' ');
    plaintext
}

/// Seals `plaintext`, already padded, to the recovery box key for the server `server`.
///
/// # Errors
/// [`IdentityError::TooLarge`] when the sealed snapshot would exceed 64 KiB, and
/// [`IdentityError::ZeroSharedSecret`] for a low-order recovery box key.
pub fn seal_snapshot_plaintext(
    recovery_box: &BoxPublicKey,
    server: &Fingerprint,
    plaintext: &[u8],
) -> Result<Vec<u8>, IdentityError> {
    let sealed_len = crate::HPKE_ENC_BYTES + plaintext.len() + crate::HPKE_TAG_BYTES;
    if sealed_len > MAX_SNAPSHOT_SEALED {
        return Err(IdentityError::TooLarge);
    }
    hpke_seal(recovery_box, &info(server), b"", plaintext)
}

/// Pads and seals `snapshot`; returns the wire form, `b64u(enc ‖ ct)`.
///
/// # Errors
/// As [`seal_snapshot_plaintext`].
pub fn seal_snapshot(
    recovery_box: &BoxPublicKey,
    server: &Fingerprint,
    snapshot: &RecoverySnapshot,
) -> Result<String, IdentityError> {
    let sealed = seal_snapshot_plaintext(recovery_box, server, &snapshot_plaintext(snapshot))?;
    Ok(base64url(&sealed))
}

/// Opens a snapshot read from the server `server`.
///
/// # Errors
/// [`IdentityError::TooLarge`] above 64 KiB, and [`IdentityError::Unsealed`] for
/// anything that does not open as a version 1 snapshot.
pub fn open_snapshot(
    recovery_box: &BoxSecret,
    server: &Fingerprint,
    wire: &str,
) -> Result<RecoverySnapshot, IdentityError> {
    let sealed = data_encoding::BASE64URL_NOPAD
        .decode(wire.as_bytes())
        .map_err(|_| IdentityError::Unsealed)?;
    if sealed.len() > MAX_SNAPSHOT_SEALED {
        return Err(IdentityError::TooLarge);
    }
    let plaintext = hpke_open(recovery_box, &info(server), b"", &sealed)?;
    let snapshot: RecoverySnapshot =
        serde_json::from_slice(&plaintext).map_err(|_| IdentityError::Unsealed)?;
    if snapshot.v != 1 {
        return Err(IdentityError::Unsealed);
    }
    Ok(snapshot)
}
