//! Known answers from the reference implementation (argon2-cffi 25.1, over
//! the C library of RFC 9106's authors), and the password rules of
//! joining §4 as properties.

use icu_normalizer::{ComposingNormalizer, DecomposingNormalizer};
use proptest::prelude::*;

use super::*;

const SALT: [u8; 16] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/// `correct horse battery` with [`SALT`] and the current parameters.
const HORSE: &str = "$argon2id$v=19$m=19456,t=2,p=1$AAECAwQFBgcICQoLDA0ODw$\
                     quyusfeeuAGbpiw09i+j4VKJ+I/5h3mugd4HghmS/x8";
/// The same with m = 8192 KiB and t = 1: parameters a server once used.
const HORSE_OLD: &str = "$argon2id$v=19$m=8192,t=1,p=1$AAECAwQFBgcICQoLDA0ODw$\
                         DmdT/iLe1t1mte9e7OacISPgJGg+ZxcuwxJi0XqiKjo";
/// `Amélie-2026` in NFC, with [`SALT`].
const AMELIE: &str = "$argon2id$v=19$m=19456,t=2,p=1$AAECAwQFBgcICQoLDA0ODw$\
                      +KlzXuBWdKJGiX4U1ogRAw4Nyw8mPDE22xfLzBoLXMg";
/// `pässword-🎮` with sixteen 0xA5 bytes of salt.
const GAMER: &str = "$argon2id$v=19$m=19456,t=2,p=1$paWlpaWlpaWlpaWlpaWlpQ$\
                     8I4bFn/GK27f1XsFcQdAmk5XD2d+yIMoaN3wEULMyaQ";

fn password(text: &str) -> Password {
    Password::new(text).expect("a valid password")
}

#[test]
fn hashes_match_the_reference_implementation() {
    let horse = password("correct horse battery");
    assert_eq!(hash_with_salt(&horse, &SALT).unwrap(), HORSE);
    let gamer = password("p\u{e4}ssword-\u{1F3AE}");
    assert_eq!(hash_with_salt(&gamer, &[0xa5; 16]).unwrap(), GAMER);
}

#[test]
fn a_non_nfc_password_hashes_and_verifies_like_its_nfc_form() {
    let decomposed = password("Ame\u{301}lie-2026");
    let composed = password("Am\u{e9}lie-2026");
    assert_eq!(hash_with_salt(&decomposed, &SALT).unwrap(), AMELIE);
    assert_eq!(hash_with_salt(&composed, &SALT).unwrap(), AMELIE);
    let right = Check::Right { rehashed: None };
    assert_eq!(check(&decomposed, AMELIE).unwrap(), right);
}

#[test]
fn a_wrong_password_is_wrong_and_a_corrupt_hash_an_error() {
    let wrong = password("correct horse battery!");
    assert_eq!(check(&wrong, HORSE).unwrap(), Check::Wrong);
    assert!(check(&password("correct horse battery"), "not a hash").is_err());
}

#[test]
fn a_right_password_under_old_parameters_is_rehashed_with_the_current_ones() {
    let horse = password("correct horse battery");
    let Check::Right {
        rehashed: Some(new),
    } = check(&horse, HORSE_OLD).unwrap()
    else {
        panic!("the old hash verifies and is rehashed");
    };
    assert!(new.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"), "{new}");
    assert_ne!(new, HORSE, "a fresh salt");
    assert_eq!(
        check(&horse, &new).unwrap(),
        Check::Right { rehashed: None }
    );
}

#[test]
fn a_fresh_hash_has_a_random_16_byte_salt_and_a_32_byte_output() {
    let horse = password("correct horse battery");
    let (one, two) = (hash(&horse).unwrap(), hash(&horse).unwrap());
    assert_ne!(one, two);
    let parsed = PasswordHash::new(&one).unwrap();
    assert!(is_current(&parsed));
    assert_eq!(parsed.hash.unwrap().len(), 32);
}

#[test]
fn debug_output_hides_the_password() {
    assert!(!format!("{:?}", password("hunter2-throwaway")).contains("hunter2"));
}

fn nfc(text: &str) -> String {
    ComposingNormalizer::new_nfc().normalize(text).into_owned()
}

proptest! {
    #[test]
    fn a_password_is_8_to_128_characters_after_nfc(raw in "\\PC{0,140}") {
        let length = nfc(&raw).chars().count();
        prop_assert_eq!(Password::new(&raw).is_some(), (8..=128).contains(&length));
    }

    #[test]
    fn canonically_equivalent_passwords_are_the_same(raw in "\\PC{8,64}") {
        let decomposed = DecomposingNormalizer::new_nfd().normalize(&raw).into_owned();
        let (one, other) = (Password::new(&raw), Password::new(&decomposed));
        prop_assert_eq!(one.map(|p| p.bytes().to_vec()), other.map(|p| p.bytes().to_vec()));
    }

    #[test]
    fn inputs_far_beyond_the_limit_are_refused_unread(extra in 0_usize..64) {
        prop_assert!(Password::new(&"a".repeat(MAX_RAW_CHARS + 1 + extra)).is_none());
    }
}
