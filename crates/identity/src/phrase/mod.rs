//! The recovery phrase encoding (identity §14.1): BIP-39 entropy encoding of
//! 128 bits with the English word list. Only the encoding is BIP-39; keys are
//! derived with HKDF (identity §14.2), never with BIP-39's PBKDF2 seed.

use std::fmt;
use std::sync::LazyLock;

use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

/// The BIP-39 English word list, from trezor/python-mnemonic (MIT; see NOTICE).
const ENGLISH: &str = include_str!("english.txt");
static WORDS: LazyLock<Vec<&'static str>> = LazyLock::new(|| ENGLISH.lines().collect());

const ENTROPY_BYTES: usize = 16;
const WORD_COUNT: usize = 12;
const WORD_BITS: usize = 11;
const CHECKSUM_BITS: u32 = 4;
/// A prefix this long names one word: the English list's first four letters are unique.
const PREFIX_LETTERS: usize = 4;

/// The 128 secret bits behind a recovery phrase. Zeroed on drop and never printed.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryEntropy([u8; ENTROPY_BYTES]);

impl RecoveryEntropy {
    pub const fn from_bytes(bytes: [u8; ENTROPY_BYTES]) -> Self {
        Self(bytes)
    }

    pub const fn as_bytes(&self) -> &[u8; ENTROPY_BYTES] {
        &self.0
    }
}

impl fmt::Debug for RecoveryEntropy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RecoveryEntropy(<redacted>)")
    }
}

/// Twelve words joined with single spaces. Zeroed on drop and never printed.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryPhrase(String);

impl RecoveryPhrase {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for RecoveryPhrase {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RecoveryPhrase(<redacted>)")
    }
}

/// Why typed words are not a recovery phrase, checked in this order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum PhraseError {
    #[error("a recovery phrase has exactly 12 words")]
    WrongCount,
    #[error("a word is not in the list")]
    UnknownWord,
    #[error("one of the words is wrong")]
    BadChecksum,
}

/// The top `CHECKSUM_BITS` bits of `SHA-256(entropy)`.
fn checksum(entropy: &[u8; ENTROPY_BYTES]) -> u8 {
    Sha256::digest(entropy)[0] >> (8 - CHECKSUM_BITS)
}

/// `entropy ‖ checksum`: 132 bits, in 17 bytes whose last four bits are zero.
type Bits = [u8; ENTROPY_BYTES + 1];

/// The 11-bit word index at position `word` of `bits`, big-endian.
fn read_index(bits: &Bits, word: usize) -> usize {
    (0..WORD_BITS).fold(0, |index, bit| {
        let at = word * WORD_BITS + bit;
        (index << 1) | usize::from((bits[at / 8] >> (7 - at % 8)) & 1)
    })
}

fn write_index(bits: &mut Bits, word: usize, index: usize) {
    for bit in 0..WORD_BITS {
        if (index >> (WORD_BITS - 1 - bit)) & 1 == 1 {
            let at = word * WORD_BITS + bit;
            bits[at / 8] |= 0x80 >> (at % 8);
        }
    }
}

/// The phrase for `entropy`: 12 words of the English list, joined with spaces.
pub fn encode_phrase(entropy: &RecoveryEntropy) -> RecoveryPhrase {
    let mut bits = Zeroizing::new([0_u8; ENTROPY_BYTES + 1]);
    bits[..ENTROPY_BYTES].copy_from_slice(&entropy.0);
    bits[ENTROPY_BYTES] = checksum(&entropy.0) << (8 - CHECKSUM_BITS);
    let words: Vec<&str> = (0..WORD_COUNT)
        .map(|word| WORDS[read_index(&bits, word)])
        .collect();
    RecoveryPhrase(words.join(" "))
}

/// Decodes typed words: ASCII letters are lowercased, words are separated by
/// any run of Unicode white space, and a word may be shortened to a prefix of
/// at least four letters.
///
/// # Errors
/// [`PhraseError::WrongCount`] unless there are 12 words,
/// [`PhraseError::UnknownWord`] if one names no word, and
/// [`PhraseError::BadChecksum`] if the checksum bits differ.
pub fn decode_phrase(typed: &str) -> Result<RecoveryEntropy, PhraseError> {
    let lower = Zeroizing::new(typed.to_ascii_lowercase());
    let tokens: Vec<&str> = lower.split_whitespace().collect();
    if tokens.len() != WORD_COUNT {
        return Err(PhraseError::WrongCount);
    }
    let mut bits = Zeroizing::new([0_u8; ENTROPY_BYTES + 1]);
    for (word, token) in tokens.iter().enumerate() {
        write_index(
            &mut bits,
            word,
            find_word(token).ok_or(PhraseError::UnknownWord)?,
        );
    }
    let mut entropy = RecoveryEntropy([0; ENTROPY_BYTES]);
    entropy.0.copy_from_slice(&bits[..ENTROPY_BYTES]);
    if bits[ENTROPY_BYTES] >> (8 - CHECKSUM_BITS) != checksum(&entropy.0) {
        return Err(PhraseError::BadChecksum);
    }
    Ok(entropy)
}

/// The index of the word `token` names: the word itself, or the one word it is
/// a prefix of when it has at least four letters.
fn find_word(token: &str) -> Option<usize> {
    let at = WORDS.partition_point(|word| *word < token);
    let word = WORDS.get(at)?;
    let names = *word == token || (token.len() >= PREFIX_LETTERS && word.starts_with(token));
    names.then_some(at)
}
