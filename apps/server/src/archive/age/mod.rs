//! The one kind of [age] file PartyCast writes and opens: a binary age v1 file
//! encrypted with a passphrase (a single `scrypt` stanza).
//!
//! An archive is such a file (ADR 0010), so that a host can open it without
//! PartyCast: `age --decrypt` and `rage --decrypt` read what [`encrypt`]
//! writes, and [`decrypt`] reads what they write with `--passphrase`. Other
//! recipient types and ASCII armor are refused.
//!
//! The format is specified in C2SP's `age.md`. Its test vectors are in
//! `tests/vectors/age` and run from `tests.rs`. Only the framing is
//! implemented here; scrypt, HKDF, HMAC and ChaCha20-Poly1305 come from the
//! `RustCrypto` crates.
//!
//! [age]: https://age-encryption.org/v1

mod header;
mod stream;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod vectors;

use std::io::{self, BufReader, Read, Write};

use zeroize::Zeroizing;

use header::Header;
pub(crate) use stream::{Reader, Writer};

const FILE_KEY_BYTES: usize = 16;

/// The key one file is encrypted with. The header wraps it with the
/// passphrase; the header's MAC and the payload key derive from it.
struct FileKey(Zeroizing<[u8; FILE_KEY_BYTES]>);

impl std::fmt::Debug for FileKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FileKey(<redacted>)")
    }
}

/// Why a file would not open.
#[derive(Debug, thiserror::Error)]
pub(crate) enum Error {
    #[error("this is not an age file")]
    NotAge,
    #[error("the age header is not valid: {0}")]
    Header(&'static str),
    #[error("this age file is not encrypted with a passphrase")]
    NotPassphrase,
    #[error("the file asks for scrypt work factor {required}; at most {accepted} is accepted")]
    ExcessiveWork { required: u8, accepted: u8 },
    #[error("the passphrase is wrong")]
    WrongPassphrase,
    #[error("the age header was modified, or was written with another key")]
    Mac,
    #[error(transparent)]
    Io(#[from] io::Error),
}

/// The values that must be new and random for every file.
struct Fresh {
    key: FileKey,
    salt: [u8; header::SALT_BYTES],
    nonce: [u8; stream::NONCE_BYTES],
}

impl Fresh {
    fn random() -> io::Result<Self> {
        let mut fresh = Self {
            key: FileKey(Zeroizing::new([0; FILE_KEY_BYTES])),
            salt: [0; header::SALT_BYTES],
            nonce: [0; stream::NONCE_BYTES],
        };
        for bytes in [&mut fresh.key.0[..], &mut fresh.salt, &mut fresh.nonce] {
            getrandom::fill(bytes).map_err(io::Error::other)?;
        }
        Ok(fresh)
    }
}

/// Starts an age file in `output`, encrypted with `passphrase` at scrypt
/// work factor `N = 2^log_n`. What is written to the returned writer is the
/// plaintext; [`Writer::finish`] must end it.
///
/// # Errors
/// Fails if `log_n` is not a work factor scrypt accepts, the system has no
/// randomness, or `output` cannot be written.
pub(crate) fn encrypt<W: Write>(output: W, passphrase: &[u8], log_n: u8) -> io::Result<Writer<W>> {
    encrypt_with(output, passphrase, log_n, &Fresh::random()?)
}

fn encrypt_with<W: Write>(
    mut output: W,
    passphrase: &[u8],
    log_n: u8,
    fresh: &Fresh,
) -> io::Result<Writer<W>> {
    let header = header::write(passphrase, log_n, &fresh.salt, &fresh.key)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?;
    output.write_all(&header)?;
    Writer::start(output, &fresh.key, fresh.nonce)
}

/// Opens an age file encrypted with `passphrase`. The header is checked in
/// full, and a work factor above `max_log_n` refused, before any scrypt work
/// is done. What the returned reader yields is authenticated plaintext; the
/// file is whole only if it reads to its end without an error.
///
/// # Errors
/// Fails if `input` is not an age file with one `scrypt` stanza, asks for
/// too much work, or the passphrase is wrong.
pub(crate) fn decrypt<R: Read>(
    input: R,
    passphrase: &[u8],
    max_log_n: u8,
) -> Result<Reader<BufReader<R>>, Error> {
    let mut input = BufReader::new(input);
    let header = Header::read(&mut input)?;
    let key = header.file_key(passphrase, max_log_n)?;
    Ok(Reader::start(input, &key)?)
}
