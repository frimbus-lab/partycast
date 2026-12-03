//! `c32`: Crockford base32 (identity §10), for pairing slots.

const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// Unpadded Crockford base32 in uppercase.
pub(crate) fn encode(bytes: &[u8]) -> String {
    let mut output = String::with_capacity(bytes.len().div_ceil(5) * 8);
    let (mut buffer, mut bits) = (0_u32, 0_u32);
    for byte in bytes {
        buffer = (buffer << 8) | u32::from(*byte);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            output.push(char::from(ALPHABET[((buffer >> bits) & 31) as usize]));
        }
    }
    if bits > 0 {
        output.push(char::from(ALPHABET[((buffer << (5 - bits)) & 31) as usize]));
    }
    output
}

/// The value of one symbol: lowercase is accepted, `I` and `L` read as `1`
/// and `O` as `0`.
fn value(symbol: u8) -> Option<u32> {
    let symbol = match symbol.to_ascii_uppercase() {
        b'I' | b'L' => b'1',
        b'O' => b'0',
        other => other,
    };
    ALPHABET
        .iter()
        .position(|s| *s == symbol)
        .map(|at| u32::try_from(at).expect("index < 32"))
}

/// Decodes `text` into exactly `N` bytes, ignoring `-` and spaces. The
/// unused bits of the last symbol must be zero.
pub(crate) fn decode<const N: usize>(text: &str) -> Option<[u8; N]> {
    let mut output = Vec::with_capacity(N);
    let (mut buffer, mut bits) = (0_u32, 0_u32);
    for symbol in text.bytes().filter(|b| *b != b'-' && *b != b' ') {
        buffer = ((buffer << 5) | value(symbol)?) & 0xfff;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            output.push(u8::try_from((buffer >> bits) & 0xff).expect("masked to 8 bits"));
        }
    }
    let trailing_zero = buffer & ((1 << bits) - 1) == 0;
    (bits < 5 && trailing_zero).then_some(())?;
    output.try_into().ok()
}
