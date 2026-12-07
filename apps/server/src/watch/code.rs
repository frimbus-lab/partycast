//! Watch link codes and guest identities (voice.md §8): random strings of
//! unpadded lowercase base32, so they survive a URL fragment, a chat message
//! and a person reading them aloud.

use data_encoding::BASE32_NOPAD;

/// Characters in a code: 130 random bits.
pub const CODE_LENGTH: usize = 26;
/// What every guest's participant identity starts with. No member's identity,
/// a decimal number, can start with it.
pub const GUEST_PREFIX: &str = "guest-";

/// A new code for a watch link.
///
/// # Errors
/// Fails when no randomness is available.
pub fn new_code() -> anyhow::Result<String> {
    // 17 bytes encode to 28 characters; the first 26 hold 130 random bits.
    let bytes = crate::token::random::<17>()?;
    let mut code = BASE32_NOPAD.encode(&bytes).to_ascii_lowercase();
    code.truncate(CODE_LENGTH);
    Ok(code)
}

/// Whether `text` has a code's shape. Only the shape: whether a link has it
/// is looked up by its hash.
pub fn is_code(text: &str) -> bool {
    text.len() == CODE_LENGTH && text.bytes().all(is_base32)
}

/// A new guest identity: [`GUEST_PREFIX`] and 130 random bits.
///
/// # Errors
/// Fails when no randomness is available.
pub fn new_guest() -> anyhow::Result<String> {
    Ok(format!("{GUEST_PREFIX}{}", new_code()?))
}

/// Whether `identity` is one the server gives guests.
pub fn is_guest(identity: &str) -> bool {
    identity.strip_prefix(GUEST_PREFIX).is_some_and(is_code)
}

const fn is_base32(byte: u8) -> bool {
    matches!(byte, b'a'..=b'z' | b'2'..=b'7')
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;
    use crate::voice::decimal_id;

    #[test]
    fn codes_and_guests_have_their_shape_and_differ() {
        let (code, other) = (new_code().unwrap(), new_code().unwrap());
        assert!(is_code(&code), "{code}");
        assert_ne!(code, other);
        let guest = new_guest().unwrap();
        assert!(is_guest(&guest), "{guest}");
        for not_code in [
            "",
            "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
            "abcdefghijklmnopqrstuvwxy1",
        ] {
            assert!(!is_code(not_code), "{not_code}");
        }
    }

    proptest! {
        /// No guest identity reads as a member id, and no member id as a guest.
        #[test]
        fn guests_are_never_members(code in "[a-z2-7]{26}", member in 1..u64::MAX) {
            let guest = format!("{GUEST_PREFIX}{code}");
            prop_assert!(is_guest(&guest));
            prop_assert_eq!(decimal_id(&guest), None);
            prop_assert!(!is_guest(&member.to_string()));
        }

        #[test]
        fn anything_else_is_no_code(text in any::<String>()) {
            prop_assume!(text.len() != CODE_LENGTH);
            prop_assert!(!is_code(&text));
        }
    }
}
