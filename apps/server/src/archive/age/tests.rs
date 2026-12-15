use std::io::{self, Read, Write};
use std::path::Path;

use proptest::prelude::*;
use zeroize::Zeroizing;

use super::stream::CHUNK_BYTES;
use super::{Error, FileKey, Fresh, decrypt, encrypt, encrypt_with};

const PASSPHRASE: &[u8] = b"throwaway-test-passphrase";
/// `N = 2^2`, so that a test's scrypt costs nothing.
const LOG_N: u8 = 2;
const TAG_BYTES: usize = 16;

/// Bytes that do not repeat at any chunk boundary.
fn noise(len: usize) -> Vec<u8> {
    (0..len)
        .map(|i| (i.wrapping_mul(2_654_435_761) >> 7).to_le_bytes()[0])
        .collect()
}

/// `data` as an age file, written in pieces of `piece` bytes.
fn sealed(data: &[u8], piece: usize) -> Vec<u8> {
    let mut writer = encrypt(Vec::new(), PASSPHRASE, LOG_N).unwrap();
    for part in data.chunks(piece.max(1)) {
        writer.write_all(part).unwrap();
    }
    writer.finish().unwrap()
}

/// What `file` yields before it ends or fails, and how it ended.
fn opened(file: &[u8]) -> Result<(Vec<u8>, io::Result<usize>), Error> {
    let mut reader = decrypt(file, PASSPHRASE, LOG_N)?;
    let mut plaintext = Vec::new();
    let end = reader.read_to_end(&mut plaintext);
    Ok((plaintext, end))
}

/// The plaintext of a file that opens and reads to its end.
fn whole(file: &[u8]) -> Option<Vec<u8>> {
    match opened(file) {
        Ok((plaintext, Ok(_))) => Some(plaintext),
        _ => None,
    }
}

/// Where the payload of `file` starts: after the header's last line.
fn payload_start(file: &[u8]) -> usize {
    let mac = file.windows(5).position(|part| part == b"\n--- ").unwrap();
    mac + 1
        + file[mac + 1..]
            .iter()
            .position(|byte| *byte == b'\n')
            .unwrap()
        + 1
}

#[test]
fn every_length_around_a_chunk_boundary_round_trips() {
    let lengths = [0, 1, CHUNK_BYTES - 1, CHUNK_BYTES, CHUNK_BYTES + 1];
    for len in lengths
        .into_iter()
        .chain([2 * CHUNK_BYTES, 2 * CHUNK_BYTES + 5])
    {
        let data = noise(len);
        for piece in [1 << 20, 8_191, CHUNK_BYTES] {
            let file = sealed(&data, piece);
            let chunks = len.div_ceil(CHUNK_BYTES).max(1);
            let payload = super::stream::NONCE_BYTES + len + chunks * TAG_BYTES;
            assert_eq!(
                file.len(),
                payload_start(&file) + payload,
                "{len} by {piece}"
            );
            assert_eq!(
                whole(&file).as_deref(),
                Some(data.as_slice()),
                "{len} by {piece}"
            );
        }
    }
}

#[test]
fn the_header_is_the_one_the_specification_shows() {
    let file = sealed(b"", 1);
    let header = std::str::from_utf8(&file[..payload_start(&file)]).unwrap();
    let lines: Vec<&str> = header.lines().collect();
    assert_eq!(lines.len(), 4, "{header}");
    assert_eq!(lines[0], "age-encryption.org/v1");
    let stanza: Vec<&str> = lines[1].split(' ').collect();
    assert_eq!(stanza[..2], ["->", "scrypt"]);
    assert_eq!((stanza[2].len(), stanza[3]), (22, "2"));
    assert_eq!(lines[2].len(), 43);
    assert_eq!((&lines[3][..4], lines[3].len()), ("--- ", 47));
}

/// The reference implementation's `scrypt` vector, written again with its
/// own salt, file key and nonce, is the same file byte for byte.
#[test]
fn writing_reproduces_the_reference_vector() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/vectors/age/scrypt");
    let vector = std::fs::read(path).unwrap();
    let start = vector.windows(2).position(|pair| pair == b"\n\n").unwrap() + 2;
    let file = &vector[start..];
    let payload = payload_start(file);
    let salt = file.split(|byte| *byte == b' ').nth(2).unwrap();
    let fresh = Fresh {
        key: FileKey(Zeroizing::new(*b"YELLOW SUBMARINE")),
        salt: data_encoding::BASE64_NOPAD
            .decode(salt)
            .unwrap()
            .try_into()
            .unwrap(),
        nonce: file[payload..payload + 16].try_into().unwrap(),
    };
    let mut plaintext = Vec::new();
    let mut reader = decrypt(file, b"password", 10).unwrap();
    reader.read_to_end(&mut plaintext).unwrap();

    let mut writer = encrypt_with(Vec::new(), b"password", 10, &fresh).unwrap();
    writer.write_all(&plaintext).unwrap();
    assert_eq!(writer.finish().unwrap(), file);
}

#[test]
fn two_files_of_the_same_plaintext_share_nothing() {
    let (first, second) = (sealed(b"same", 4), sealed(b"same", 4));
    let start = payload_start(&first);
    assert_eq!(start, payload_start(&second));
    let differing = first.iter().zip(&second).filter(|(a, b)| a != b).count();
    assert!(differing > (first.len() - start) / 2, "{differing}");
    assert_ne!(first[..start], second[..start]);
}

#[test]
fn another_passphrase_and_other_files_are_told_apart() {
    let file = sealed(b"data", 4);
    let wrong = decrypt(file.as_slice(), b"another-throwaway", LOG_N);
    assert!(matches!(wrong, Err(Error::WrongPassphrase)), "{wrong:?}");
    let zeros = vec![0; 70_000];
    let not_age: [&[u8]; 4] = [b"", b"plain text", b"plain text\nin lines\n", &zeros];
    for file in not_age {
        let refused = decrypt(file, PASSPHRASE, LOG_N);
        assert!(matches!(refused, Err(Error::NotAge)), "{refused:?}");
    }
    let x25519 = format!(
        "age-encryption.org/v1\n-> X25519 abc\n\n--- {}\n",
        "A".repeat(43)
    );
    let refused = decrypt(x25519.as_bytes(), PASSPHRASE, LOG_N);
    assert!(matches!(refused, Err(Error::NotPassphrase)), "{refused:?}");
}

#[test]
fn too_much_work_is_refused_before_it_is_done() {
    let file = encrypt(Vec::new(), PASSPHRASE, LOG_N + 1)
        .unwrap()
        .finish()
        .unwrap();
    let refused = decrypt(file.as_slice(), PASSPHRASE, LOG_N);
    let expected = (LOG_N + 1, LOG_N);
    assert!(
        matches!(refused, Err(Error::ExcessiveWork { required, accepted }) if (required, accepted) == expected),
        "{refused:?}"
    );
    // `N = 2^200` could not be computed; the answer comes at once.
    let at = file.windows(3).position(|part| part == b" 3\n").unwrap();
    let absurd = [&file[..=at], b"200", &file[at + 2..]].concat();
    let refused = decrypt(absurd.as_slice(), PASSPHRASE, 22);
    assert!(
        matches!(refused, Err(Error::ExcessiveWork { required: 200, .. })),
        "{refused:?}"
    );
    assert!(encrypt(Vec::new(), PASSPHRASE, 0).is_err());
}

#[test]
fn chunks_cannot_be_moved_dropped_or_repeated() {
    const SEALED: usize = CHUNK_BYTES + TAG_BYTES;
    let data = noise(2 * CHUNK_BYTES + 100);
    let file = sealed(&data, CHUNK_BYTES);
    let first = payload_start(&file) + 16;
    let chunk = |n: usize| &file[first + n * SEALED..(first + (n + 1) * SEALED).min(file.len())];
    let rebuilt = |order: &[usize]| {
        let mut rebuilt = file[..first].to_vec();
        for n in order {
            rebuilt.extend_from_slice(chunk(*n));
        }
        rebuilt
    };
    assert_eq!(whole(&rebuilt(&[0, 1, 2])), Some(data.clone()));
    // Each order, and how many chunks open before the one that is out of place.
    let orders: [(&[usize], usize); 6] = [
        (&[1, 0, 2], 0),
        (&[0, 2], 1),
        (&[0, 1], 2),
        (&[0, 0, 1, 2], 1),
        (&[0, 1, 2, 2], 2),
        (&[2], 0),
    ];
    for (order, intact) in orders {
        let (plaintext, end) = opened(&rebuilt(order)).unwrap();
        assert!(end.is_err(), "{order:?}");
        assert_eq!(plaintext, data[..intact * CHUNK_BYTES], "{order:?}");
    }
}

#[test]
fn a_failed_output_fails_every_later_write() {
    /// Takes that many bytes, then fails.
    struct Full(usize);
    impl Write for Full {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0 = self
                .0
                .checked_sub(buf.len())
                .ok_or_else(|| io::Error::other("disk full"))?;
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    assert!(encrypt(Full(10), PASSPHRASE, LOG_N).is_err());
    let mut writer = encrypt(Full(CHUNK_BYTES), PASSPHRASE, LOG_N).unwrap();
    let data = noise(CHUNK_BYTES);
    writer.write_all(&data).unwrap();
    assert!(writer.write_all(&data).is_err());
    assert!(writer.write_all(b"more").is_err());
    assert!(writer.finish().is_err());
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    /// A file cut short anywhere does not read to its end.
    #[test]
    fn a_truncated_file_never_reads_to_its_end(len in 0_usize..300, cut in any::<prop::sample::Index>()) {
        let file = sealed(&noise(len), 77);
        let cut = cut.index(file.len());
        prop_assert!(whole(&file[..cut]).is_none(), "cut at {} of {}", cut, file.len());
    }

    /// A file with any one bit changed does not read to its end.
    #[test]
    fn a_changed_bit_never_reads_to_its_end(
        len in 0_usize..300,
        at in any::<prop::sample::Index>(),
        bit in 0_u8..8,
    ) {
        let mut file = sealed(&noise(len), 77);
        let at = at.index(file.len());
        file[at] ^= 1 << bit;
        prop_assert!(whole(&file).is_none(), "bit {} of byte {}", bit, at);
    }

    /// Bytes after the end of a file make it fail.
    #[test]
    fn trailing_bytes_never_read_to_the_end(len in 0_usize..300, extra in prop::collection::vec(any::<u8>(), 1..40)) {
        let mut file = sealed(&noise(len), 77);
        file.extend_from_slice(&extra);
        prop_assert!(whole(&file).is_none());
    }

    /// What is written in any pieces is what is read back in any pieces.
    #[test]
    fn any_pieces_round_trip(len in 0_usize..(3 * CHUNK_BYTES), piece in 1_usize..100_000, read in 1_usize..100_000) {
        let data = noise(len);
        let file = sealed(&data, piece);
        let mut reader = decrypt(file.as_slice(), PASSPHRASE, LOG_N).unwrap();
        let mut plaintext = Vec::new();
        let mut buffer = vec![0; read];
        loop {
            let taken = reader.read(&mut buffer).unwrap();
            if taken == 0 {
                break;
            }
            plaintext.extend_from_slice(&buffer[..taken]);
        }
        prop_assert_eq!(plaintext, data);
    }
}
