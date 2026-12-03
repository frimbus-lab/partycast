//! Rules of identity §11 to §14 over generated inputs, complementing the fixed
//! vectors in `devices_vectors.rs`.

use data_encoding::BASE64URL_NOPAD;
use partycast_identity::{
    AuthContext, BoxPublicKey, DeviceId, EnrollmentCode, IdentityError, Origin, PhraseCheck,
    PhraseError, PublicKey, RecoveryCommitment, RecoveryEntropy, RecoveryLink, SecretSeed, StepUp,
    StepUpProof, check_phrase, decode_phrase, derive_recovery_box_key, derive_recovery_key,
    derive_sibling_box_key, encode_phrase, sign_recover, sign_step_up, verify_recover,
    verify_step_up,
};
use proptest::prelude::*;
use sha2::{Digest, Sha256};

const NONCE: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const SERVER: &str = "pc1-kzdvvj2umnduyauf35o36k6kw462mujv";

fn context(origin: &str) -> AuthContext {
    AuthContext::new(
        origin.parse().unwrap(),
        SERVER.parse().unwrap(),
        NONCE,
        NONCE,
        1,
    )
    .unwrap()
}

fn public(seed: [u8; 32]) -> PublicKey {
    PublicKey::of(&SecretSeed::from_bytes(seed).signing_key())
}

fn commitment(seed: [u8; 32]) -> RecoveryCommitment {
    RecoveryCommitment::of(&SERVER.parse().unwrap(), &public(seed))
}

#[test]
fn the_word_list_is_the_bip39_english_list() {
    let list = include_bytes!("../src/phrase/english.txt");
    let digest = data_encoding::HEXLOWER.encode(&Sha256::digest(list));
    assert_eq!(
        digest,
        "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda"
    );
}

#[test]
fn secrets_never_print() {
    let entropy = RecoveryEntropy::from_bytes([1; 16]);
    assert_eq!(format!("{entropy:?}"), "RecoveryEntropy(<redacted>)");
    assert_eq!(
        format!("{:?}", encode_phrase(&entropy)),
        "RecoveryPhrase(<redacted>)"
    );
    assert_eq!(
        format!("{:?}", derive_recovery_box_key(&entropy)),
        "BoxSecret(<redacted>)"
    );
    let code = EnrollmentCode::from_bytes(&[2; 16]);
    assert_eq!(format!("{code:?}"), "EnrollmentCode(<redacted>)");
}

#[test]
fn public_values_print_their_wire_form() {
    let id = DeviceId::of(&public([3; 32]));
    assert_eq!(format!("{id:?}"), format!("DeviceId({})", id.as_str()));
    let key = derive_sibling_box_key(&SecretSeed::from_bytes([4; 32])).public_key();
    assert_eq!(format!("{key:?}"), format!("BoxPublicKey({key})"));
    assert_eq!(BoxPublicKey::from_bytes(key.to_bytes()), key);
    let c = commitment([5; 32]);
    assert_eq!(format!("{c:?}"), format!("RecoveryCommitment({c})"));
}

#[test]
fn malformed_values_are_rejected() {
    let b64 = |n: usize| BASE64URL_NOPAD.encode(&vec![0; n]);
    assert_eq!(
        b64(15).parse::<DeviceId>(),
        Err(IdentityError::MalformedDeviceId)
    );
    assert_eq!(
        b64(31).parse::<BoxPublicKey>(),
        Err(IdentityError::MalformedBoxKey)
    );
    let short = b64(31).parse::<RecoveryCommitment>();
    assert_eq!(short, Err(IdentityError::MalformedCommitment));
    assert_eq!(
        "abc".parse::<EnrollmentCode>(),
        Err(IdentityError::MalformedCode)
    );
    assert_eq!(
        "abc".parse::<RecoveryLink>(),
        Err(IdentityError::MalformedLink)
    );
    assert_eq!(
        "abc".parse::<StepUpProof>(),
        Err(IdentityError::MalformedProof)
    );
}

#[test]
fn proofs_need_a_nonce() {
    let signature = sign_step_up(
        &SecretSeed::from_bytes([1; 32]).signing_key(),
        &context("https://amigos.example.com"),
        &StepUp::device_invitation(),
    );
    assert_eq!(
        StepUpProof::new("x", signature),
        Err(IdentityError::MalformedNonce)
    );
}

#[test]
fn a_device_that_keeps_no_key_cannot_check_a_phrase() {
    assert_eq!(
        check_phrase("not a phrase", None),
        Ok(PhraseCheck::NoRecoveryKey)
    );
    let kept = public([6; 32]);
    assert_eq!(
        check_phrase("not a phrase", Some(&kept)),
        Err(PhraseError::WrongCount)
    );
}

#[test]
fn an_https_loopback_origin_has_no_app_link() {
    let code = EnrollmentCode::from_bytes(&[7; 16]);
    let origin: Origin = "https://localhost:8443".parse().unwrap();
    let link = RecoveryLink::new(origin, code, SERVER.parse().unwrap());
    assert_eq!(link.app_link(), None);
    assert!(link.web_link().parse::<RecoveryLink>().is_ok());
}

fn origin() -> impl Strategy<Value = String> {
    let host = prop_oneof![
        "[a-z][a-z0-9]{0,8}(\\.[a-z][a-z0-9]{0,8}){0,2}",
        "(25[0-5]|1[0-9]{2}|[1-9]?[0-9])(\\.(25[0-5]|1[0-9]{2}|[1-9]?[0-9])){3}",
    ];
    let port = proptest::option::of((1_u16..).prop_filter("not 443", |p| *p != 443));
    (host, port).prop_map(|(host, port)| match port {
        Some(port) => format!("https://{host}:{port}"),
        None => format!("https://{host}"),
    })
}

/// The phrase with its last word's lowest bit, a checksum bit, flipped.
fn flip_checksum_bit(phrase: &str) -> String {
    let words: Vec<&str> = include_str!("../src/phrase/english.txt").lines().collect();
    let (head, last) = phrase.rsplit_once(' ').unwrap();
    let index = words.iter().position(|w| *w == last).unwrap();
    format!("{head} {}", words[index ^ 1])
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(48))]

    #[test]
    fn phrases_round_trip(bytes in any::<[u8; 16]>()) {
        let phrase = encode_phrase(&RecoveryEntropy::from_bytes(bytes));
        prop_assert_eq!(phrase.as_str().split(' ').count(), 12);
        prop_assert_eq!(*decode_phrase(phrase.as_str()).unwrap().as_bytes(), bytes);
    }

    #[test]
    fn four_letters_and_any_case_name_a_word(bytes in any::<[u8; 16]>(), sep in "[ \t\n\u{a0}\u{3000}]{1,3}") {
        let phrase = encode_phrase(&RecoveryEntropy::from_bytes(bytes));
        let short: Vec<String> = phrase.as_str().split(' ')
            .map(|w| w.chars().take(4).collect::<String>().to_ascii_uppercase())
            .collect();
        prop_assert_eq!(*decode_phrase(&short.join(&sep)).unwrap().as_bytes(), bytes);
    }

    #[test]
    fn other_word_counts_are_refused(count in (0_usize..30).prop_filter("not 12", |n| *n != 12)) {
        let typed = vec!["zoo"; count].join(" ");
        prop_assert_eq!(decode_phrase(&typed).err(), Some(PhraseError::WrongCount));
    }

    #[test]
    fn a_wrong_checksum_is_refused(bytes in any::<[u8; 16]>()) {
        let phrase = encode_phrase(&RecoveryEntropy::from_bytes(bytes));
        let broken = flip_checksum_bit(phrase.as_str());
        prop_assert_eq!(decode_phrase(&broken).err(), Some(PhraseError::BadChecksum));
    }

    #[test]
    fn checking_a_phrase_compares_recovery_keys(a in any::<[u8; 16]>(), b in any::<[u8; 16]>()) {
        let entropy = RecoveryEntropy::from_bytes(a);
        let kept = PublicKey::of(&derive_recovery_key(&entropy).signing_key());
        let phrase = encode_phrase(&RecoveryEntropy::from_bytes(b));
        let expected = if a == b { PhraseCheck::Matches } else { PhraseCheck::DoesNotMatch };
        prop_assert_eq!(check_phrase(phrase.as_str(), Some(&kept)), Ok(expected));
    }

    #[test]
    fn labels_with_a_line_feed_are_refused(before in ".*", after in ".*", id in 0_u64..1 << 53) {
        let label = format!("{before}\n{after}");
        prop_assert_eq!(StepUp::rename_device(id, &label), Err(IdentityError::MalformedLabel));
        let without = label.replace('\n', " ");
        let step_up = StepUp::rename_device(id, &without).unwrap();
        prop_assert_eq!(step_up.subject(), format!("{id}\n{without}"));
    }

    #[test]
    fn key_ids_beyond_two_to_the_53_are_refused(id in 1_u64 << 53..) {
        prop_assert_eq!(StepUp::revoke_device(id), Err(IdentityError::MalformedKeyId));
        prop_assert_eq!(StepUp::rename_device(id, "x"), Err(IdentityError::MalformedKeyId));
    }

    #[test]
    fn step_ups_bind_action_and_subject(seed in any::<[u8; 32]>(), a in 0_u64..100, b in 0_u64..100) {
        let member = SecretSeed::from_bytes(seed).signing_key();
        let context = context("https://amigos.example.com");
        let (first, second) = (StepUp::revoke_device(a).unwrap(), StepUp::revoke_device(b).unwrap());
        let signature = sign_step_up(&member, &context, &first);
        let key = PublicKey::of(&member);
        prop_assert!(verify_step_up(&key, &context, &first, &signature).is_ok());
        prop_assert_eq!(verify_step_up(&key, &context, &second, &signature).is_ok(), a == b);
        let rename = StepUp::rename_device(a, "").unwrap();
        prop_assert!(verify_step_up(&key, &context, &rename, &signature).is_err());
        let proof = StepUpProof::new(NONCE, signature).unwrap();
        prop_assert_eq!(proof.to_string().parse::<StepUpProof>().unwrap(), proof);
    }

    #[test]
    fn phrase_step_ups_carry_their_commitment(seed in any::<[u8; 32]>()) {
        let c = commitment(seed);
        prop_assert_eq!(StepUp::recovery(Some(&c)).subject().to_owned(), c.as_str());
        prop_assert_eq!(StepUp::approve_recovery(&c).subject().to_owned(), c.as_str());
        prop_assert_eq!(StepUp::recovery(None).subject().to_owned(), "-");
        prop_assert_eq!(c.as_str().parse::<RecoveryCommitment>().unwrap(), c);
    }

    #[test]
    fn recover_signatures_bind_the_device_key(seed in any::<[u8; 32]>(), a in any::<[u8; 32]>(), b in any::<[u8; 32]>()) {
        let recovery = SecretSeed::from_bytes(seed).signing_key();
        let context = context("https://amigos.example.com");
        let signature = sign_recover(&recovery, &context, &public(a));
        let key = PublicKey::of(&recovery);
        prop_assert!(verify_recover(&key, &context, &public(a), &signature).is_ok());
        prop_assert_eq!(verify_recover(&key, &context, &public(b), &signature).is_ok(), a == b);
    }

    #[test]
    fn codes_round_trip_in_any_case(bytes in any::<[u8; 16]>()) {
        let code = EnrollmentCode::from_bytes(&bytes);
        prop_assert_eq!(code.as_str().len(), 26);
        let upper: EnrollmentCode = code.as_str().to_ascii_uppercase().parse().unwrap();
        prop_assert_eq!(&upper, &code);
        let digest: [u8; 32] = Sha256::digest(code.as_str().as_bytes()).into();
        prop_assert_eq!(code.hash(), digest);
    }

    #[test]
    fn recovery_links_round_trip(origin in origin(), bytes in any::<[u8; 16]>()) {
        // The generated origins are all `https`, so a loopback host has no app form (§13).
        let loopback = origin.starts_with("https://127.") || origin.starts_with("https://localhost");
        let origin: Origin = origin.parse().unwrap();
        let link = RecoveryLink::new(origin, EnrollmentCode::from_bytes(&bytes), SERVER.parse().unwrap());
        prop_assert_eq!(link.web_link().parse::<RecoveryLink>().unwrap(), link.clone());
        match link.app_link() {
            Some(app) => prop_assert_eq!(app.parse::<RecoveryLink>().unwrap(), link),
            None => prop_assert!(loopback, "only a loopback host lacks an app link"),
        }
    }

    #[test]
    fn device_ids_round_trip(seed in any::<[u8; 32]>()) {
        let id = DeviceId::of(&public(seed));
        prop_assert_eq!(id.as_str().len(), 22);
        prop_assert_eq!(id.to_string().parse::<DeviceId>().unwrap(), id);
        let key = derive_sibling_box_key(&SecretSeed::from_bytes(seed)).public_key();
        prop_assert_eq!(key.to_string().parse::<BoxPublicKey>().unwrap(), key);
    }
}
