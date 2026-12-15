//! The text header of an age v1 file: a version line, recipient stanzas that
//! each wrap the file key, and a MAC over all of it (`age.md`, "Header").
//!
//! ```text
//! age-encryption.org/v1
//! -> scrypt ajMFur+EJLGaohv/dLRGnw 18
//! 8SHBz/ldWnjyGFQqfjat6uNBarWqqEMDS7W8X7+Xq5Q
//! --- HK2NmOBN9Dpq0Gw6xMCuhFcQlQLvZ/wQUi/2scLG75s
//! ```
//!
//! Any valid header is parsed, so that a file for another kind of recipient
//! is told apart from a file that is not age at all. Only a header with a
//! single `scrypt` stanza yields a file key.

use std::io::{BufRead, Read};
use std::ops::Range;

use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use data_encoding::BASE64_NOPAD;
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use zeroize::Zeroizing;

use super::{Error, FILE_KEY_BYTES, FileKey};

const VERSION_PREFIX: &[u8] = b"age-encryption.org/";
const VERSION_LINE: &str = "age-encryption.org/v1";
const SCRYPT: &str = "scrypt";
/// What scrypt's salt starts with, before the stanza's own salt.
const SCRYPT_LABEL: &[u8] = b"age-encryption.org/v1/scrypt";
pub(super) const SALT_BYTES: usize = 16;
/// A wrapped file key: the key and its Poly1305 tag.
const WRAPPED_BYTES: usize = FILE_KEY_BYTES + 16;
const MAC_BYTES: usize = 32;
/// The width a stanza body is wrapped at. A shorter line ends the body.
const COLUMNS: usize = 64;
/// The longest header accepted. PartyCast's own is under 200 bytes; the
/// bound keeps a file that is not an archive from being read into memory.
const MAX_HEADER_BYTES: usize = 64 * 1024;

#[derive(Debug)]
pub(super) struct Header {
    stanzas: Vec<Stanza>,
    mac: [u8; MAC_BYTES],
    /// What the MAC covers: the header up to and including `---`.
    signed: Vec<u8>,
}

#[derive(Debug)]
struct Stanza {
    arguments: Vec<String>,
    body: Vec<u8>,
}

/// What a `scrypt` stanza holds.
struct Scrypt {
    salt: [u8; SALT_BYTES],
    log_n: u8,
    wrapped: [u8; WRAPPED_BYTES],
}

impl Header {
    /// Reads a header, leaving `input` at the first byte of the payload.
    ///
    /// # Errors
    /// Fails if `input` does not start with a valid age v1 header.
    pub(super) fn read(input: &mut impl BufRead) -> Result<Self, Error> {
        let mut raw = Vec::new();
        let version = match line(input, &mut raw) {
            Ok(version) => version,
            Err(Error::Io(error)) => return Err(Error::Io(error)),
            Err(_) => return Err(Error::NotAge),
        };
        if &raw[version.clone()] != VERSION_LINE.as_bytes() {
            let age = raw[version].starts_with(VERSION_PREFIX);
            return Err(if age {
                Error::Header("only version 1 is supported")
            } else {
                Error::NotAge
            });
        }
        let mut stanzas = Vec::new();
        loop {
            let next = line(input, &mut raw)?;
            if raw[next.clone()].starts_with(b"---") {
                let mac = mac_line(&raw[next.clone()])?;
                raw.truncate(next.start + 3);
                return Self::complete(stanzas, mac, raw);
            }
            stanzas.push(stanza(input, &mut raw, next)?);
        }
    }

    fn complete(
        stanzas: Vec<Stanza>,
        mac: [u8; MAC_BYTES],
        signed: Vec<u8>,
    ) -> Result<Self, Error> {
        if stanzas.is_empty() {
            return Err(Error::Header("it has no recipient stanza"));
        }
        Ok(Self {
            stanzas,
            mac,
            signed,
        })
    }

    /// The scrypt work factor the file asks for.
    ///
    /// # Errors
    /// As [`Self::file_key`], short of doing the work.
    #[cfg(test)]
    pub(super) fn work_factor(&self) -> Result<u8, Error> {
        Ok(self.scrypt()?.log_n)
    }

    /// Unwraps the file key with `passphrase` and checks the header's MAC
    /// with it. A work factor above `max_log_n` is refused before any work.
    ///
    /// # Errors
    /// Fails if the header is not a single valid `scrypt` stanza, it asks
    /// for too much work, the passphrase is wrong, or the MAC does not match.
    pub(super) fn file_key(&self, passphrase: &[u8], max_log_n: u8) -> Result<FileKey, Error> {
        let scrypt = self.scrypt()?;
        if scrypt.log_n > max_log_n {
            return Err(Error::ExcessiveWork {
                required: scrypt.log_n,
                accepted: max_log_n,
            });
        }
        let cipher = wrapping_cipher(passphrase, &scrypt.salt, scrypt.log_n)?;
        let unwrapped = cipher
            .decrypt(&Nonce::default(), scrypt.wrapped.as_slice())
            .map(Zeroizing::new)
            .map_err(|_| Error::WrongPassphrase)?;
        let mut key = FileKey(Zeroizing::new([0; FILE_KEY_BYTES]));
        key.0.copy_from_slice(&unwrapped);
        self.authenticate(&key)?;
        Ok(key)
    }

    /// Checks the header's MAC with the file key.
    ///
    /// # Errors
    /// Fails if the header was changed after it was written, or `key` is
    /// not the file's key.
    pub(super) fn authenticate(&self, key: &FileKey) -> Result<(), Error> {
        mac(key, &self.signed)
            .verify_slice(&self.mac)
            .map_err(|_| Error::Mac)
    }

    /// The header's only stanza, read as a `scrypt` stanza. A scrypt stanza
    /// next to any other is refused: a passphrase is expected to authenticate
    /// the file, and another recipient's key would not.
    fn scrypt(&self) -> Result<Scrypt, Error> {
        let is_scrypt = |stanza: &Stanza| stanza.arguments[0] == SCRYPT;
        let [stanza] = self.stanzas.as_slice() else {
            return Err(if self.stanzas.iter().any(is_scrypt) {
                Error::Header("a scrypt stanza is not the only stanza")
            } else {
                Error::NotPassphrase
            });
        };
        if !is_scrypt(stanza) {
            return Err(Error::NotPassphrase);
        }
        let [_, salt, log_n] = stanza.arguments.as_slice() else {
            return Err(Error::Header(
                "a scrypt stanza takes a salt and a work factor",
            ));
        };
        Ok(Scrypt {
            salt: decoded(salt.as_bytes(), "the scrypt salt is not 16 bytes of base64")?,
            log_n: work_factor(log_n)?,
            wrapped: <[u8; WRAPPED_BYTES]>::try_from(stanza.body.as_slice())
                .map_err(|_| Error::Header("the wrapped file key is not 32 bytes"))?,
        })
    }
}

/// The bytes of a new header that wraps `key` with `passphrase`.
///
/// # Errors
/// Fails if `log_n` is not a work factor scrypt accepts.
pub(super) fn write(
    passphrase: &[u8],
    log_n: u8,
    salt: &[u8; SALT_BYTES],
    key: &FileKey,
) -> Result<Vec<u8>, Error> {
    let wrapped = wrapping_cipher(passphrase, salt, log_n)?
        .encrypt(&Nonce::default(), key.0.as_slice())
        .map_err(|_| Error::Header("the file key cannot be wrapped"))?;
    let salt = BASE64_NOPAD.encode(salt);
    let wrapped = BASE64_NOPAD.encode(&wrapped);
    let mut header =
        format!("{VERSION_LINE}\n-> {SCRYPT} {salt} {log_n}\n{wrapped}\n---").into_bytes();
    let tag = mac(key, &header).finalize().into_bytes();
    header.extend_from_slice(format!(" {}\n", BASE64_NOPAD.encode(&tag)).as_bytes());
    Ok(header)
}

/// Reads one line into `raw` and returns where it is, without its line feed.
fn line(input: &mut impl BufRead, raw: &mut Vec<u8>) -> Result<Range<usize>, Error> {
    let start = raw.len();
    let room = MAX_HEADER_BYTES.saturating_sub(start);
    input.by_ref().take(room as u64).read_until(b'\n', raw)?;
    if raw.len() == start || raw.last() != Some(&b'\n') {
        return Err(Error::Header(if raw.len() - start == room {
            "it is too long"
        } else {
            "it ends early"
        }));
    }
    Ok(start..raw.len() - 1)
}

/// Reads the rest of the stanza whose argument line is at `first`.
fn stanza(
    input: &mut impl BufRead,
    raw: &mut Vec<u8>,
    first: Range<usize>,
) -> Result<Stanza, Error> {
    let arguments = arguments(&raw[first])?;
    let mut encoded = Vec::new();
    loop {
        let next = line(input, raw)?;
        let text = &raw[next];
        if text.len() > COLUMNS {
            return Err(Error::Header(
                "a stanza body line is longer than 64 columns",
            ));
        }
        encoded.extend_from_slice(text);
        if text.len() < COLUMNS {
            break;
        }
    }
    let body = BASE64_NOPAD
        .decode(&encoded)
        .map_err(|_| Error::Header("a stanza body is not canonical base64"))?;
    Ok(Stanza { arguments, body })
}

/// The arguments of a stanza's first line, `-> name argument…`: one or more,
/// each of visible ASCII characters, with single spaces between them.
fn arguments(line: &[u8]) -> Result<Vec<String>, Error> {
    let invalid = Error::Header("a line is not a stanza or the MAC");
    let Some(rest) = line.strip_prefix(b"-> ") else {
        return Err(invalid);
    };
    let visible =
        |argument: &&[u8]| !argument.is_empty() && argument.iter().all(u8::is_ascii_graphic);
    let arguments: Vec<&[u8]> = rest.split(|byte| *byte == b' ').collect();
    if !arguments.iter().all(visible) {
        return Err(Error::Header(
            "a stanza argument is empty or not visible ASCII",
        ));
    }
    Ok(arguments
        .into_iter()
        .map(|argument| String::from_utf8_lossy(argument).into_owned())
        .collect())
}

/// The MAC in the header's last line, `--- MAC`.
fn mac_line(line: &[u8]) -> Result<[u8; MAC_BYTES], Error> {
    let encoded = line
        .strip_prefix(b"--- ")
        .ok_or(Error::Header("the MAC line is malformed"))?;
    decoded(encoded, "the MAC is not 32 bytes of canonical base64")
}

/// `N` bytes from unpadded, canonical base64.
fn decoded<const N: usize>(encoded: &[u8], problem: &'static str) -> Result<[u8; N], Error> {
    BASE64_NOPAD
        .decode(encoded)
        .ok()
        .and_then(|bytes| <[u8; N]>::try_from(bytes).ok())
        .ok_or(Error::Header(problem))
}

/// A scrypt work factor as the stanza writes it: decimal digits with no
/// leading zero.
fn work_factor(text: &str) -> Result<u8, Error> {
    let digits = text.bytes().all(|byte| byte.is_ascii_digit());
    if !digits || text.starts_with('0') {
        return Err(Error::Header(
            "the scrypt work factor is not a decimal number",
        ));
    }
    text.parse()
        .map_err(|_| Error::Header("the scrypt work factor is out of range"))
}

/// The cipher that wraps the file key. It is ChaCha20-Poly1305, keyed with
/// the scrypt of the passphrase. Its nonce is fixed at zero, which is sound
/// because a new salt, and so a new wrapping key, is drawn for every file.
fn wrapping_cipher(
    passphrase: &[u8],
    salt: &[u8; SALT_BYTES],
    log_n: u8,
) -> Result<ChaCha20Poly1305, Error> {
    let invalid = Error::Header("the scrypt work factor is out of range");
    if log_n == 0 {
        return Err(invalid);
    }
    let Ok(params) = scrypt::Params::new(log_n, 8, 1) else {
        return Err(invalid);
    };
    let labelled = [SCRYPT_LABEL, salt].concat();
    let mut key = Zeroizing::new([0_u8; 32]);
    scrypt::scrypt(passphrase, &labelled, &params, key.as_mut())
        .expect("32 bytes is a valid scrypt output length");
    Ok(ChaCha20Poly1305::new_from_slice(key.as_slice()).expect("the key is 32 bytes"))
}

/// The header MAC over `signed`, keyed from the file key and ready to
/// finalize or verify.
fn mac(key: &FileKey, signed: &[u8]) -> Hmac<Sha256> {
    let mut mac_key = Zeroizing::new([0_u8; 32]);
    Hkdf::<Sha256>::new(None, key.0.as_slice())
        .expand(b"header", mac_key.as_mut())
        .expect("32 bytes is a valid HKDF-SHA-256 output length");
    let mut mac =
        Hmac::<Sha256>::new_from_slice(mac_key.as_slice()).expect("HMAC takes keys of any length");
    mac.update(signed);
    mac
}
