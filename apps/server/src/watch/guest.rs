//! A guest's name (voice.md §8): data the member sees, under the nickname
//! rules. It is never logged.

use crate::text;

/// The name trimmed, if it is one a guest may use: 1 to 32 characters,
/// without control characters or characters that draw nothing or change the
/// direction of text, as nicknames.
pub fn name(raw: &str) -> Option<String> {
    text::normalize_name(raw).filter(|name| !name.chars().any(char::is_control))
}

#[cfg(test)]
mod tests {
    use partycast_protocol::arbitrary;
    use proptest::prelude::*;

    use super::*;

    proptest! {
        /// voice.md §8: a name that follows the nickname rules is taken,
        /// trimmed.
        #[test]
        fn nickname_shaped_names_are_taken_trimmed(name in arbitrary::nickname(), pad in " {0,3}") {
            let padded = format!("{pad}{name}{pad}");
            prop_assert_eq!(super::name(&padded), Some(name));
        }

        /// A control character anywhere refuses the name.
        #[test]
        fn control_characters_are_refused(
            before in "[a-z]{0,10}", control in "\\p{Cc}", after in "[a-z]{0,10}",
        ) {
            let raw = format!("{before}{control}{after}");
            prop_assume!(raw.trim() == raw);
            prop_assert_eq!(name(&raw), None);
        }

        #[test]
        fn names_are_1_to_32_characters(length in 0..64_usize) {
            let raw = "é".repeat(length);
            prop_assert_eq!(name(&raw).is_some(), (1..=32).contains(&length));
        }
    }
}
