//! Runs the age test vectors of C2SP's CCTV project, copied to
//! `tests/vectors/age` (see the README there).
//!
//! A vector with a passphrase goes through [`super::decrypt`], as an archive
//! does. The others are encrypted to an X25519 key, which this module does
//! not implement; they test the header parser, the header MAC and the
//! payload, so they run on those layers with the file key each vector states.

use std::io::{BufReader, Read};
use std::path::Path;

use data_encoding::HEXLOWER;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use super::header::Header;
use super::{Error, FILE_KEY_BYTES, FileKey, Reader};
use crate::archive::passphrase::MAX_WORK_FACTOR;

/// What a vector expects of an implementation (the README's `expect` key).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Expect {
    Success,
    NoMatch,
    HmacFailure,
    HeaderFailure,
    PayloadFailure,
}

#[derive(Debug)]
struct Vector {
    expect: Expect,
    /// The SHA-256 of the plaintext an implementation yields, even if it
    /// then fails.
    payload: Option<Vec<u8>>,
    /// The key the file was written with. One vector's is too long on purpose.
    file_key: Vec<u8>,
    passphrases: Vec<String>,
    file: Vec<u8>,
}

impl Vector {
    fn parse(bytes: &[u8]) -> Self {
        let split = bytes.windows(2).position(|pair| pair == b"\n\n").unwrap();
        let text = std::str::from_utf8(&bytes[..split]).unwrap();
        let field = |name| fields(text, name);
        let file = &bytes[split + 2..];
        let compressed = field("compressed").next().is_some();
        Self {
            expect: match field("expect").next().unwrap() {
                "success" => Expect::Success,
                "no match" => Expect::NoMatch,
                "HMAC failure" => Expect::HmacFailure,
                "header failure" => Expect::HeaderFailure,
                "payload failure" => Expect::PayloadFailure,
                other => panic!("unknown expectation {other}"),
            },
            payload: field("payload").next().map(unhex),
            file_key: field("file key").next().map_or_default(unhex),
            passphrases: field("passphrase").map(str::to_owned).collect(),
            file: if compressed {
                miniz_oxide::inflate::decompress_to_vec_zlib(file).unwrap()
            } else {
                file.to_vec()
            },
        }
    }
}

/// The values of the lines `name: value` in a vector's text.
fn fields<'a>(text: &'a str, name: &'a str) -> impl Iterator<Item = &'a str> {
    text.lines()
        .filter_map(move |line| line.strip_prefix(name)?.strip_prefix(": "))
}

fn unhex(hex: &str) -> Vec<u8> {
    HEXLOWER.decode(hex.as_bytes()).unwrap()
}

/// What this module did with a vector's file, in the vectors' own terms,
/// and the SHA-256 of the plaintext it yielded.
fn outcome(vector: &Vector) -> (Expect, Option<Vec<u8>>) {
    let opened = match vector.passphrases.as_slice() {
        [] => with_file_key(vector),
        [passphrase, ..] => super::decrypt(
            vector.file.as_slice(),
            passphrase.as_bytes(),
            MAX_WORK_FACTOR,
        ),
    };
    let mut reader = match opened {
        Ok(reader) => reader,
        Err(error) => return (refusal(&error), None),
    };
    let mut plaintext = Vec::new();
    let read = reader.read_to_end(&mut plaintext);
    let digest = Sha256::digest(&plaintext).to_vec();
    let expect = if read.is_ok() {
        Expect::Success
    } else {
        Expect::PayloadFailure
    };
    (expect, Some(digest))
}

/// Opens a file that has no `scrypt` stanza with the key its vector states.
fn with_file_key(vector: &Vector) -> Result<Reader<BufReader<&[u8]>>, Error> {
    let mut input = BufReader::new(vector.file.as_slice());
    let header = Header::read(&mut input)?;
    let key: [u8; FILE_KEY_BYTES] = vector.file_key.as_slice().try_into().unwrap();
    let key = FileKey(Zeroizing::new(key));
    header.authenticate(&key)?;
    Ok(Reader::start(input, &key)?)
}

fn refusal(error: &Error) -> Expect {
    match error {
        Error::WrongPassphrase | Error::NotPassphrase => Expect::NoMatch,
        Error::Mac => Expect::HmacFailure,
        // The vectors count a missing or short payload nonce as a header failure.
        Error::NotAge | Error::Header(_) | Error::ExcessiveWork { .. } | Error::Io(_) => {
            Expect::HeaderFailure
        }
    }
}

#[test]
fn every_vector_has_the_outcome_it_expects() {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/vectors/age");
    let mut run = 0;
    for entry in std::fs::read_dir(&directory).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some() {
            continue;
        }
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let vector = Vector::parse(&std::fs::read(&path).unwrap());
        let (expect, digest) = outcome(&vector);
        assert_eq!(expect, vector.expect, "{name}");
        if let Some(digest) = digest {
            assert_eq!(Some(digest), vector.payload, "{name}: plaintext");
        }
        run += 1;
    }
    assert_eq!(run, 78, "vectors in {}", directory.display());
}

#[test]
fn the_scrypt_vectors_state_work_factors_the_parser_reads() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/vectors/age/scrypt");
    let vector = Vector::parse(&std::fs::read(path).unwrap());
    let header = Header::read(&mut vector.file.as_slice()).unwrap();
    assert_eq!(header.work_factor().unwrap(), 10);
}
