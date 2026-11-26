//! The rules of `docs/spec/joining.md` §2 and `chat.md` §2–3, checked with
//! generated text.

use partycast_protocol::arbitrary;
use proptest::prelude::*;
use proptest::sample::Index;

use super::*;

/// `text` with `inserted` somewhere after its first character and before
/// a final `x`, so that trimming cannot remove it.
fn inside(text: &str, inserted: &str, at: Index) -> String {
    let chars: Vec<char> = text.chars().collect();
    let at = 1 + at.index(chars.len());
    let (head, tail) = chars.split_at(at.min(chars.len()));
    let (head, tail): (String, String) = (head.iter().collect(), tail.iter().collect());
    format!("{head}{inserted}{tail}x")
}

/// Characters a name must not contain: controls, format characters and
/// other invisible ones, except the joiners emoji sequences need.
const INVISIBLE: &str =
    r"[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}--[\u{200D}\u{FE00}-\u{FE0F}]]";

proptest! {
    #[test]
    fn valid_names_are_kept_trimmed(
        name in arbitrary::nickname(),
        (before, after) in (r"\s{0,3}", r"\s{0,3}"),
    ) {
        prop_assert_eq!(normalize_name(&format!("{before}{name}{after}")), Some(name));
    }

    #[test]
    fn normalized_names_are_stable(raw in any::<String>()) {
        if let Some(name) = normalize_name(&raw) {
            prop_assert!((1..=MAX_NAME).contains(&name.chars().count()));
            prop_assert_eq!(normalize_name(&name), Some(name));
        }
    }

    #[test]
    fn names_with_invisible_characters_are_refused(
        name in "[a-zA-Z0-9]{1,30}",
        invisible in INVISIBLE,
        at in any::<Index>(),
    ) {
        prop_assert_eq!(normalize_name(&inside(&name, &invisible, at)), None);
    }

    #[test]
    fn long_or_blank_names_are_refused(
        name in prop_oneof![r"[a-z0-9]{33,64}", r"\p{Han}{33,40}", r"\s{0,8}", r"[\u{200D}\u{FE00}-\u{FE0F}]{1,32}"],
    ) {
        prop_assert_eq!(normalize_name(&name), None);
    }

    #[test]
    fn valid_messages_are_accepted_up_to_the_limit(content in arbitrary::content()) {
        prop_assert!(is_valid_message(&content));
        let longest: String = content.chars().cycle().take(MAX_MESSAGE).collect();
        prop_assert!(is_valid_message(&longest));
        let over = format!("{longest}{content}");
        prop_assert!(!is_valid_message(&over));
    }

    #[test]
    fn messages_with_controls_or_only_whitespace_are_refused(
        content in arbitrary::content(),
        control in r"[\p{Cc}--[\t\n]]",
        at in any::<Index>(),
        blank in r"\s{0,40}",
    ) {
        prop_assert!(!is_valid_message(&inside(&content, &control, at)));
        prop_assert!(!is_valid_message(&blank));
    }

    #[test]
    fn reactions_follow_the_emoji_rules(
        emoji in arbitrary::emoji(),
        space in r"[\s\p{Cc}]",
        at in any::<Index>(),
        long in r"[^\s\p{Cc}]{17,24}",
    ) {
        prop_assert!(is_valid_emoji(&emoji));
        prop_assert!(!is_valid_emoji(&inside(&emoji, &space, at)));
        prop_assert!(!is_valid_emoji(&long));
    }

    #[test]
    fn mentions_are_listed_once_in_order(
        ids in prop::collection::vec(1..1_000_000_000_000_000_u64, 0..8),
        // Without `<`, nor the backticks and backslashes that would make a
        // mention code or text.
        filler in prop::collection::vec("[^<`\\\\]{0,8}", 9),
    ) {
        let mentioned = ids.iter().zip(&filler).map(|(id, text)| format!("{text}<@{id}>"));
        let content: String = std::iter::once(filler[8].clone()).chain(mentioned).collect();
        let mut expected = Vec::new();
        for id in ids {
            if !expected.contains(&id) {
                expected.push(id);
            }
        }
        prop_assert_eq!(mentions(&content), expected);
    }

    #[test]
    fn mentions_are_unique_and_at_most_fifteen_digits(content in any::<String>()) {
        let found = mentions(&content);
        prop_assert!(found.iter().all(|&id| (1..10_u64.pow(15)).contains(&id)));
        let unique: std::collections::HashSet<_> = found.iter().collect();
        prop_assert_eq!(unique.len(), found.len());
    }
}
