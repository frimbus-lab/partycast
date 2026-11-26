//! The two outer layers of an archive: a zstd frame inside an age file
//! encrypted with a passphrase (scrypt). Both stream, so an archive of any
//! size passes through a few fixed-size buffers.

use std::cell::RefCell;
use std::io::{self, BufReader, Cursor, Read, Write};
use std::iter;
use std::rc::Rc;
use std::thread;

use age::stream::StreamReader;
use anyhow::{Context, anyhow, bail, ensure};
use ruzstd::decoding::{FrameDecoder, StreamingDecoder};
use ruzstd::encoding::{CompressionLevel, FrameCompressor};

use super::Passphrase;
use super::passphrase::WORK_FACTOR;

/// Writes what `produce` writes, compressed and encrypted, to `output`.
///
/// The compressor pulls its input, so `produce` runs on its own thread and
/// hands its bytes over through a pipe.
///
/// # Errors
/// Fails if `produce` fails or panics, or `output` cannot be written. The
/// output is then incomplete and must be discarded.
pub(crate) fn write_sealed<W, F>(
    output: W,
    passphrase: &Passphrase,
    produce: F,
) -> anyhow::Result<W>
where
    W: Write,
    F: FnOnce(&mut dyn Write) -> anyhow::Result<()> + Send,
{
    let recipient = passphrase.recipient();
    let encryptor = age::Encryptor::with_recipients(iter::once(&recipient as &dyn age::Recipient))
        .map_err(|error| anyhow!("cannot set up encryption: {error}"))?;
    let mut sealed = encryptor
        .wrap_output(output)
        .context("cannot write the archive")?;
    let (pipe_out, mut pipe_in) = io::pipe().context("cannot create a pipe")?;
    let (produced, compressed) = thread::scope(|scope| {
        let producer = scope.spawn(move || produce(&mut pipe_in));
        let compressed = compress(pipe_out, &mut sealed);
        (producer.join(), compressed)
    });
    // A failed output stops the producer with a broken pipe, so its error
    // is the one to report.
    compressed.context("cannot write the archive")?;
    produced.map_err(|_| anyhow!("writing the archive panicked"))??;
    sealed.finish().context("cannot write the archive")
}

/// Compresses `input` into `output` as one zstd frame. The compressor panics
/// on I/O errors, so both ends are wrapped: the first error is kept, input
/// ends early and output is discarded, and the error is returned afterwards.
fn compress<R: Read, W: Write>(input: R, output: W) -> io::Result<()> {
    let failure = Rc::new(RefCell::new(None));
    let mut compressor = FrameCompressor::new(CompressionLevel::Fastest);
    compressor.set_source(Latched {
        inner: input,
        failure: Rc::clone(&failure),
    });
    compressor.set_drain(Latched {
        inner: output,
        failure: Rc::clone(&failure),
    });
    compressor.compress();
    drop(compressor);
    failure.take().map_or(Ok(()), Err)
}

/// A reader or writer that records its first error instead of returning it.
struct Latched<T> {
    inner: T,
    failure: Rc<RefCell<Option<io::Error>>>,
}

impl<T> Latched<T> {
    fn failed(&self) -> bool {
        self.failure.borrow().is_some()
    }

    fn record(&self, error: io::Error) {
        self.failure.borrow_mut().get_or_insert(error);
    }
}

impl<R: Read> Read for Latched<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.failed() {
            return Ok(0);
        }
        loop {
            match self.inner.read(buf) {
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) => {
                    self.record(error);
                    return Ok(0);
                }
                read => return read,
            }
        }
    }
}

impl<W: Write> Write for Latched<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if !self.failed()
            && let Err(error) = self.inner.write_all(buf)
        {
            self.record(error);
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// The plaintext of an archive, decrypted and decompressed as it is read.
pub(crate) struct Unsealed<R: Read> {
    decoder: StreamingDecoder<StreamReader<BufReader<Replay<R>>>, FrameDecoder>,
}

/// The input with the bytes the header check read put back in front.
type Replay<R> = io::Chain<Cursor<Vec<u8>>, R>;

impl<R: Read> std::fmt::Debug for Unsealed<R> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Unsealed")
    }
}

impl<R: Read> Unsealed<R> {
    /// Checks the passphrase and starts reading.
    ///
    /// # Errors
    /// Fails if `input` is not an age file, is not encrypted with a
    /// passphrase, the passphrase is wrong, or no zstd frame follows.
    pub(crate) fn open(input: R, passphrase: &Passphrase) -> anyhow::Result<Self> {
        let mut recorder = Recorder {
            inner: input,
            seen: Vec::new(),
        };
        let max = accepted_work_factor(&mut recorder, passphrase)?;
        let replay = Cursor::new(recorder.seen).chain(recorder.inner);
        let decryptor =
            age::Decryptor::new_buffered(BufReader::new(replay)).map_err(not_archive)?;
        let identity = passphrase.identity(max);
        let plaintext = decryptor
            .decrypt(iter::once(&identity as &dyn age::Identity))
            .map_err(not_archive)?;
        let decoder = StreamingDecoder::new(plaintext)
            .map_err(|error| anyhow!("the archive is damaged or was modified ({error})"))?;
        Ok(Self { decoder })
    }

    /// Reads to the end of both layers, which authenticates the last
    /// encrypted chunk, and checks that nothing follows the compressed frame.
    ///
    /// # Errors
    /// Fails if the archive is truncated, damaged or has trailing data.
    pub(crate) fn finish(mut self) -> anyhow::Result<()> {
        io::copy(&mut self.decoder, &mut io::sink()).map_err(damaged)?;
        let mut rest = [0_u8; 1];
        let mut plaintext = self.decoder.into_inner();
        if plaintext.read(&mut rest).map_err(damaged)? > 0 {
            bail!("the archive has data after its end");
        }
        Ok(())
    }
}

impl<R: Read> Read for Unsealed<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.decoder.read(buf)
    }
}

fn not_archive(error: age::DecryptError) -> anyhow::Error {
    anyhow::Error::new(error).context("this is not a PartyCast archive, or the passphrase is wrong")
}

/// Reads the header to learn the scrypt work factor the archive needs,
/// without doing the work, and returns the highest this host accepts: age's
/// own bound (about 16 seconds of work here) or [`WORK_FACTOR`], whichever
/// is higher, so every archive this server writes imports anywhere.
fn accepted_work_factor(input: impl Read, passphrase: &Passphrase) -> anyhow::Result<u8> {
    let decryptor = age::Decryptor::new_buffered(BufReader::new(input)).map_err(not_archive)?;
    ensure!(
        decryptor.is_scrypt(),
        "this age file is not encrypted with a passphrase, so it is not a PartyCast archive"
    );
    // An identity that accepts no work reports what the header asks for.
    let probe = passphrase.identity(0);
    match decryptor.decrypt(iter::once(&probe as &dyn age::Identity)) {
        Err(age::DecryptError::ExcessiveWork { required, target }) => {
            let accepted = target.saturating_add(4).max(WORK_FACTOR);
            ensure!(
                required <= accepted,
                "the archive needs scrypt work factor {required}, more than this host accepts \
                 ({accepted}); was it written by another tool?"
            );
            Ok(accepted)
        }
        Err(error) => Err(not_archive(error)),
        Ok(_) => bail!("the archive's header asks for no work, so it is not valid"),
    }
}

/// A reader that keeps a copy of everything read through it.
struct Recorder<R> {
    inner: R,
    seen: Vec<u8>,
}

impl<R: Read> Read for Recorder<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let read = self.inner.read(buf)?;
        self.seen.extend_from_slice(&buf[..read]);
        Ok(read)
    }
}

/// The error for an archive whose encryption or compression does not check out.
pub(crate) fn damaged(error: io::Error) -> anyhow::Error {
    anyhow::Error::new(error).context("the archive is damaged or was modified")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn passphrase() -> Passphrase {
        Passphrase::new("throwaway-test-passphrase".into())
            .unwrap()
            .with_work_factor(2)
    }

    fn seal(data: &[u8]) -> Vec<u8> {
        let owned = data.to_vec();
        write_sealed(Vec::new(), &passphrase(), move |out| {
            out.write_all(&owned)?;
            Ok(())
        })
        .unwrap()
    }

    /// Decrypts and decompresses all of `sealed`, checking its end.
    fn unseal(sealed: &[u8], passphrase: &Passphrase) -> anyhow::Result<Vec<u8>> {
        let mut unsealed = Unsealed::open(sealed, passphrase)?;
        let mut plain = Vec::new();
        unsealed.read_to_end(&mut plain).map_err(damaged)?;
        unsealed.finish()?;
        Ok(plain)
    }

    #[test]
    fn round_trips_and_detects_damage() {
        let data: Vec<u8> = (0..50_000_u32)
            .flat_map(|i| (i % 251).to_le_bytes())
            .collect();
        let sealed = seal(&data);
        assert_eq!(unseal(&sealed, &passphrase()).unwrap(), data);
        for position in [sealed.len() / 2, sealed.len() - 1] {
            let mut damaged = sealed.clone();
            damaged[position] ^= 1;
            assert!(unseal(&damaged, &passphrase()).is_err(), "{position}");
        }
        assert!(unseal(&sealed[..sealed.len() - 1], &passphrase()).is_err());
        let mut longer = sealed.clone();
        longer.push(0);
        assert!(unseal(&longer, &passphrase()).is_err());
    }

    #[test]
    fn an_excessive_work_factor_is_refused_before_any_work() {
        // A header asking for N = 2^40; the MAC is never reached.
        let zeros = |n: usize| "A".repeat(n);
        let header = format!(
            "age-encryption.org/v1\n-> scrypt {} 40\n{}\n--- {}\n",
            zeros(22),
            zeros(43),
            zeros(43)
        );
        let mut file = header.into_bytes();
        file.extend_from_slice(&[0; 16]);
        let error = Unsealed::open(file.as_slice(), &passphrase()).unwrap_err();
        assert!(error.to_string().contains("work factor 40"), "{error}");
    }

    #[test]
    fn archives_use_the_fixed_work_factor() {
        let passphrase = Passphrase::new("throwaway-test-passphrase".into()).unwrap();
        let sealed = write_sealed(Vec::new(), &passphrase, |_| Ok(())).unwrap();
        let header = String::from_utf8_lossy(&sealed[..80]);
        assert!(header.contains(&format!(" {WORK_FACTOR}\n")), "{header}");
    }

    #[test]
    fn a_wrong_passphrase_or_plain_data_is_refused() {
        let sealed = seal(b"data");
        let wrong = Passphrase::new("another-throwaway".into()).unwrap();
        assert!(Unsealed::open(sealed.as_slice(), &wrong).is_err());
        assert!(Unsealed::open(&b"plain text"[..], &passphrase()).is_err());
    }

    #[test]
    fn producer_and_output_errors_are_returned() {
        let failed = write_sealed(Vec::new(), &passphrase(), |_| Err(anyhow!("no input")));
        assert!(failed.is_err());
        for budget in [0, 500, 100_000] {
            let result = write_sealed(FullDisk(budget), &passphrase(), |out| {
                let noise: Vec<u8> = (0..1_000_000_u32)
                    .flat_map(|i| i.wrapping_mul(2_654_435_761).to_le_bytes())
                    .collect();
                out.write_all(&noise)?;
                Ok(())
            });
            let error = result.unwrap_err();
            assert!(format!("{error:#}").contains("disk full"), "{error:#}");
        }
    }

    /// A writer that fails once it has taken its budget of bytes.
    #[derive(Debug)]
    struct FullDisk(usize);

    impl Write for FullDisk {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            if buf.len() > self.0 {
                return Err(io::Error::other("disk full"));
            }
            self.0 -= buf.len();
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
}
