//! The payload of an age v1 file (`age.md`, "Payload"): a 16-byte nonce,
//! then the plaintext in chunks of 64 KiB, each sealed with
//! ChaCha20-Poly1305 under a key derived from the file key and that nonce.
//!
//! A chunk's AEAD nonce is its number and a flag that marks the last chunk.
//! A chunk moved, dropped or repeated therefore fails to open, and a file cut
//! short fails because its last chunk is missing. Both ends work on one chunk
//! at a time, whatever the size of the file.

use std::io::{self, Read, Write};

use chacha20poly1305::aead::{AeadInOut, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use hkdf::Hkdf;
use sha2::Sha256;
use zeroize::Zeroizing;

use super::FileKey;

pub(super) const NONCE_BYTES: usize = 16;
/// The plaintext of every chunk but the last, which may be shorter.
pub(super) const CHUNK_BYTES: usize = 64 * 1024;
const TAG_BYTES: usize = 16;
const SEALED_BYTES: usize = CHUNK_BYTES + TAG_BYTES;

/// The payload cipher of the file with this key and payload nonce.
fn cipher(key: &FileKey, nonce: &[u8; NONCE_BYTES]) -> ChaCha20Poly1305 {
    let mut payload_key = Zeroizing::new([0_u8; 32]);
    Hkdf::<Sha256>::new(Some(nonce), key.0.as_slice())
        .expand(b"payload", payload_key.as_mut())
        .expect("32 bytes is a valid HKDF-SHA-256 output length");
    ChaCha20Poly1305::new_from_slice(payload_key.as_slice()).expect("the key is 32 bytes")
}

/// The AEAD nonce of chunk `number`: the number in 11 big-endian bytes, then
/// 1 for the last chunk and 0 for the others.
fn chunk_nonce(number: u64, last: bool) -> Nonce {
    let mut nonce = [0_u8; 12];
    nonce[3..11].copy_from_slice(&number.to_be_bytes());
    nonce[11] = u8::from(last);
    Nonce::from(nonce)
}

/// Encrypts what is written to it. [`Self::finish`] must end the file: a
/// writer that is dropped leaves a file that does not open.
pub(crate) struct Writer<W: Write> {
    output: W,
    cipher: ChaCha20Poly1305,
    /// The number of the chunk in `pending`.
    number: u64,
    /// Plaintext not sealed yet, a chunk at most. A full chunk waits for
    /// more input or the end: only then is it known whether it is the last.
    pending: Vec<u8>,
    /// Sealing or writing a chunk failed, so the file cannot be completed.
    failed: bool,
}

impl<W: Write> std::fmt::Debug for Writer<W> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("age::Writer")
    }
}

impl<W: Write> Writer<W> {
    /// Starts the payload of a file whose header is already in `output`.
    pub(super) fn start(
        mut output: W,
        key: &FileKey,
        nonce: [u8; NONCE_BYTES],
    ) -> io::Result<Self> {
        output.write_all(&nonce)?;
        Ok(Self {
            output,
            cipher: cipher(key, &nonce),
            number: 0,
            pending: Vec::with_capacity(SEALED_BYTES),
            failed: false,
        })
    }

    /// Seals the last chunk and returns the output, which is not flushed.
    ///
    /// # Errors
    /// Fails if the output cannot be written, now or in an earlier write.
    pub(crate) fn finish(mut self) -> io::Result<W> {
        self.seal(true)?;
        Ok(self.output)
    }

    /// Seals `pending` as the next chunk and writes it. A chunk number is
    /// used once, even if writing fails: the writer then stays failed.
    fn seal(&mut self, last: bool) -> io::Result<()> {
        if self.failed {
            return Err(io::Error::other("an earlier write to the age file failed"));
        }
        self.failed = true;
        let nonce = chunk_nonce(self.number, last);
        self.number = self
            .number
            .checked_add(1)
            .ok_or_else(|| io::Error::other("the age file has too many chunks"))?;
        self.cipher
            .encrypt_in_place(&nonce, b"", &mut self.pending)
            .map_err(|_| io::Error::other("cannot encrypt a chunk"))?;
        self.output.write_all(&self.pending)?;
        self.pending.clear();
        self.failed = false;
        Ok(())
    }
}

impl<W: Write> Write for Writer<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if buf.is_empty() {
            return Ok(0);
        }
        if self.pending.len() == CHUNK_BYTES {
            self.seal(false)?;
        }
        if self.failed {
            return Err(io::Error::other("an earlier write to the age file failed"));
        }
        let taken = buf.len().min(CHUNK_BYTES - self.pending.len());
        self.pending.extend_from_slice(&buf[..taken]);
        Ok(taken)
    }

    /// Flushes the chunks already sealed. Plaintext short of a full chunk
    /// stays pending until more arrives or the file is finished.
    fn flush(&mut self) -> io::Result<()> {
        self.output.flush()
    }
}

/// Decrypts as it is read. Every byte it yields has been authenticated; an
/// error means the rest is damaged or missing, and nothing more is yielded.
pub(crate) struct Reader<R: Read> {
    input: R,
    cipher: ChaCha20Poly1305,
    /// The number of the next chunk to open.
    number: u64,
    /// The current chunk: sealed while it is read, plaintext once opened.
    chunk: Vec<u8>,
    /// How much of the plaintext in `chunk` has been yielded.
    yielded: usize,
    state: State,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    /// More chunks may follow.
    Open,
    /// The last chunk has been opened, and the input ends with it.
    Last,
    /// The last chunk has been opened, but the input goes on after it.
    Trailing,
    Failed,
}

impl<R: Read> std::fmt::Debug for Reader<R> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("age::Reader")
    }
}

impl<R: Read> Reader<R> {
    /// Starts reading a payload at its nonce, which follows the header.
    ///
    /// # Errors
    /// Fails if `input` ends before the nonce does.
    pub(super) fn start(mut input: R, key: &FileKey) -> io::Result<Self> {
        let mut nonce = [0_u8; NONCE_BYTES];
        input.read_exact(&mut nonce)?;
        Ok(Self {
            input,
            cipher: cipher(key, &nonce),
            number: 0,
            chunk: Vec::with_capacity(SEALED_BYTES),
            yielded: 0,
            state: State::Open,
        })
    }

    /// Reads the next chunk and opens it, as the reference implementation
    /// does. A chunk the input ends in the middle of is the last one. A full
    /// chunk is tried as an earlier chunk first and then as the last one, and
    /// after a full last chunk the input must end.
    fn advance(&mut self) -> io::Result<()> {
        self.chunk.clear();
        self.yielded = 0;
        (&mut self.input)
            .take(SEALED_BYTES as u64)
            .read_to_end(&mut self.chunk)?;
        if self.chunk.len() < TAG_BYTES {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        if self.chunk.len() == TAG_BYTES && self.number > 0 {
            return Err(damaged("its last chunk is empty"));
        }
        let full = self.chunk.len() == SEALED_BYTES;
        if !full || self.open(false).is_err() {
            self.open(true)?;
            let mut next = [0_u8; 1];
            let followed = full && self.input.read(&mut next)? > 0;
            self.state = if followed {
                State::Trailing
            } else {
                State::Last
            };
        }
        self.number = self
            .number
            .checked_add(1)
            .ok_or_else(|| damaged("too many chunks"))?;
        Ok(())
    }

    /// Opens the sealed chunk in place as chunk `number`, the last one or
    /// not. A chunk that does not authenticate is left as it was, which the
    /// second attempt of [`Self::advance`] relies on.
    fn open(&mut self, last: bool) -> io::Result<()> {
        self.cipher
            .decrypt_in_place(&chunk_nonce(self.number, last), b"", &mut self.chunk)
            .map_err(|_| damaged("a chunk does not authenticate"))
    }
}

fn damaged(problem: &'static str) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        format!("the age file is damaged: {problem}"),
    )
}

impl<R: Read> Read for Reader<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        while self.yielded == self.chunk.len() {
            match self.state {
                State::Last => return Ok(0),
                State::Trailing => return Err(damaged("data follows its last chunk")),
                State::Failed => return Err(damaged("reading it failed earlier")),
                State::Open => {}
            }
            if let Err(error) = self.advance() {
                self.state = State::Failed;
                self.chunk.clear();
                self.yielded = 0;
                return Err(error);
            }
        }
        let rest = &self.chunk[self.yielded..];
        let taken = rest.len().min(buf.len());
        buf[..taken].copy_from_slice(&rest[..taken]);
        self.yielded += taken;
        Ok(taken)
    }
}
