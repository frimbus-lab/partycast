//! Nicknames are unique on a server (ADR 0021): two match when their keys are
//! equal. A key ignores surrounding whitespace and how much of it separates
//! words, compatibility forms (NFKC), letter case (Unicode full case folding),
//! the generic combining diacritics, zero-width joiners and variation
//! selectors, so "José", "JOSE", "ｊｏｓｅ" and "Jo\u{200D}se" are one name.
//! Only new joins and renames are checked; members who already share a name
//! keep it.

use icu_casemap::CaseMapper;
use icu_normalizer::{ComposingNormalizer, DecomposingNormalizer};
use rusqlite::Connection;

/// What a key drops: the blocks of generic diacritics that decompose from
/// accented Latin, Greek and Cyrillic letters, the zero-width joiner and the
/// variation selectors, none of which a reader can tell apart. Marks of other
/// scripts, such as Devanagari vowel signs, spell different names and stay;
/// so does the enclosing mark of an emoji keycap.
const IGNORED: [(char, char); 6] = [
    ('\u{0300}', '\u{036F}'),
    ('\u{1AB0}', '\u{1AFF}'),
    ('\u{1DC0}', '\u{1DFF}'),
    ('\u{FE20}', '\u{FE2F}'),
    ('\u{200D}', '\u{200D}'),
    ('\u{FE00}', '\u{FE0F}'),
];

/// What `nickname` is compared by.
pub fn key(nickname: &str) -> String {
    let compatible = ComposingNormalizer::new_nfkc().normalize(nickname.trim());
    let folded = CaseMapper::new().fold_string(&compatible);
    let decomposed = DecomposingNormalizer::new_nfd().normalize(&folded);
    let plain: String = decomposed.chars().filter(|&c| !is_ignored(c)).collect();
    let composed = ComposingNormalizer::new_nfc().normalize(&plain);
    // Words separated by any run of whitespace, as one space.
    composed.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_ignored(c: char) -> bool {
    IGNORED
        .iter()
        .any(|&(first, last)| (first..=last).contains(&c))
}

/// Whether a member other than `except` has a nickname matching `nickname`.
/// A community has at most a few hundred members, so every nickname is
/// compared; no stored key can then fall behind a newer Unicode version.
///
/// # Errors
/// Fails on a database error.
pub fn is_taken(
    connection: &Connection,
    nickname: &str,
    except: Option<u64>,
) -> rusqlite::Result<bool> {
    let wanted = key(nickname);
    let mut statement = connection.prepare("SELECT id, nickname FROM members")?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let id: u64 = row.get(0)?;
        let name: String = row.get(1)?;
        if Some(id) != except && key(&name) == wanted {
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::key;

    #[test]
    fn case_accents_widths_and_spaces_do_not_tell_names_apart() {
        for same in ["José", "JOSE", " jose ", "ｊｏｓｅ", "Jose\u{0301}", "JOSÉ"] {
            assert_eq!(key(same), "jose", "{same:?}");
        }
        assert_eq!(key("Straße"), key("STRASSE"));
        assert_eq!(key("ΣΊΣΥΦΟΣ"), key("σίσυφος"));
        assert_eq!(key("GranWithLasers"), key("granwithlasers"));
    }

    #[test]
    fn invisible_joiners_selectors_and_extra_spaces_do_not_make_a_new_name() {
        for same in [
            "granwithlasers\u{200D}",
            "granwithlasers\u{FE0E}",
            "gran\u{FE0F}withlasers",
        ] {
            assert_eq!(key(same), key("granwithlasers"), "{same:?}");
        }
        assert_eq!(key("gran  withlasers"), key("gran withlasers"));
        assert_eq!(key("gran\u{3000}withlasers"), key("gran withlasers"));
        assert_ne!(key("gran withlasers"), key("granwithlasers"));
    }

    #[test]
    fn different_letters_and_other_scripts_marks_stay_apart() {
        assert_ne!(key("ana"), key("anna"));
        assert_ne!(
            key("Øyvind"),
            key("Oyvind"),
            "ø is a letter, not o with a mark"
        );
        assert_ne!(key("कि"), key("क"), "a vowel sign spells another name");
        assert_ne!(
            key("1\u{FE0F}\u{20E3}"),
            key("1"),
            "a keycap is not a digit"
        );
    }

    proptest! {
        #[test]
        fn keys_are_stable(name in "\\PC{0,32}") {
            let once = key(&name);
            prop_assert_eq!(key(&once), once.clone());
        }

        #[test]
        fn letter_case_never_matters(name in "[a-zA-Z0-9 ]{1,32}") {
            prop_assert_eq!(key(&name.to_uppercase()), key(&name.to_lowercase()));
        }

        #[test]
        fn distinct_plain_names_stay_distinct(a in "[a-z0-9]{1,32}", b in "[a-z0-9]{1,32}") {
            prop_assert_eq!(key(&a) == key(&b), a == b);
        }
    }
}
