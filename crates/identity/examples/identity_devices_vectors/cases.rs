//! Accepted and rejected inputs of `identity-devices-v1.json`. Each rejected
//! input names the rule it breaks; the program checks that this implementation
//! rejects it before printing it.

use partycast_identity::{
    EnrollmentCode, Fingerprint, PhraseError, RecoveryLink, StepUp, StepUpProof, decode_phrase,
};
use serde_json::{Value, json};

/// The 128-bit English vectors of the BIP-39 reference implementation
/// (trezor/python-mnemonic, `vectors.json`).
pub const BIP39_VECTORS: [(&str, &str); 8] = [
    (
        "00000000000000000000000000000000",
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
    ),
    (
        "7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f",
        "legal winner thank year wave sausage worth useful legal winner thank yellow",
    ),
    (
        "80808080808080808080808080808080",
        "letter advice cage absurd amount doctor acoustic avoid letter advice cage above",
    ),
    (
        "ffffffffffffffffffffffffffffffff",
        "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong",
    ),
    (
        "9e885d952ad362caeb4efe34a8e91bd2",
        "ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic",
    ),
    (
        "c0ba5a8e914111210f2bd131f3d5e08d",
        "scheme spot photo card baby mountain device kick cradle pact join borrow",
    ),
    (
        "23db8160a31d3e0dca3688ed941adbf3",
        "cat swing flag economy stadium alone churn speed unique patch report train",
    ),
    (
        "f30f8c1da665478f49b001d94c5fc452",
        "vessel ladder alter error federal sibling chat ability sun glass valve picture",
    ),
];

pub fn invalid_step_ups() -> Value {
    let label = "Notebook\nda Ana";
    assert!(StepUp::rename_device(7, label).is_err());
    let too_large = 1_u64 << 53;
    assert!(StepUp::revoke_device(too_large).is_err());
    json!([
        { "action": "renameDevice", "keyId": 7, "label": label, "reason": "a label with a line feed" },
        { "action": "revokeDevice", "keyId": too_large, "reason": "a key id above 2^53 - 1" },
    ])
}

fn rejected<T: std::str::FromStr>(cases: &[(String, &str)]) -> Value {
    cases
        .iter()
        .map(|(value, reason)| {
            assert!(value.parse::<T>().is_err(), "{reason}: {value:?}");
            json!({ "value": value, "reason": reason })
        })
        .collect()
}

pub fn invalid_proofs() -> Value {
    let nonce = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    let signature = "A".repeat(86);
    assert!(
        format!("{nonce} {signature}")
            .parse::<StepUpProof>()
            .is_ok()
    );
    rejected::<StepUpProof>(&[
        (format!("{nonce}  {signature}"), "two spaces"),
        (format!("{nonce}\t{signature}"), "a tab instead of a space"),
        (format!(" {nonce} {signature}"), "a leading space"),
        (format!("{nonce} {signature} "), "a trailing space"),
        (nonce.to_owned(), "no signature"),
        (format!("{nonce}= {signature}"), "a padded nonce"),
        (
            format!("{} {signature}", &nonce[..42]),
            "a nonce of 31 bytes",
        ),
        (format!("{nonce} {}", &signature[..85]), "a short signature"),
    ])
}

pub fn valid_codes(code: &EnrollmentCode) -> Value {
    let upper = code.as_str().to_ascii_uppercase();
    let mixed: String = code
        .as_str()
        .chars()
        .enumerate()
        .map(|(i, c)| {
            if i % 2 == 0 {
                c.to_ascii_uppercase()
            } else {
                c
            }
        })
        .collect();
    [code.as_str().to_owned(), upper, mixed]
        .iter()
        .map(|text| {
            let parsed: EnrollmentCode = text.parse().expect("valid code");
            json!({ "value": text, "code": parsed.as_str() })
        })
        .collect()
}

pub fn invalid_codes(code: &EnrollmentCode) -> Value {
    const ALPHABET: &str = "abcdefghijklmnopqrstuvwxyz234567";
    let base = code.as_str();
    let last = ALPHABET.find(&base[25..]).expect("base32 character");
    // The last character carries 3 bits of the code and 2 bits that must be zero.
    let trailing = char::from(ALPHABET.as_bytes()[last | 1]);
    let swap = |at: usize, with: char| {
        let mut text: Vec<char> = base.chars().collect();
        text[at] = with;
        text.into_iter().collect::<String>()
    };
    rejected::<EnrollmentCode>(&[
        (base[..25].to_owned(), "25 characters"),
        (format!("{base}a"), "27 characters"),
        (swap(25, trailing), "non-zero trailing bits"),
        (swap(3, '1'), "a digit outside the base32 alphabet"),
        (swap(3, '8'), "a digit outside the base32 alphabet"),
        (format!("{}-{}", &base[..13], &base[13..25]), "a hyphen"),
        (String::new(), "empty"),
    ])
}

fn link_text(origin: &str, code: &str, server: &Fingerprint) -> String {
    format!("{origin}/r/{code}#{server}")
}

pub fn valid_links(code: &EnrollmentCode, server: &Fingerprint) -> Value {
    let c = code.as_str();
    let upper = c.to_ascii_uppercase();
    let links = [
        link_text("https://amigos.example.com", c, server),
        link_text("partycast://amigos.example.com", c, server),
        link_text("https://amigos.example.com", &upper, server),
        link_text("https://amigos.example.com:8443", c, server),
        link_text("partycast://amigos.example.com:8443", c, server),
        link_text("https://203.0.113.7", c, server),
        link_text("http://localhost:8480", c, server),
        link_text("partycast://localhost:8480", c, server),
        link_text("partycast://localhost:443", c, server),
        link_text("partycast://127.0.0.1", c, server),
        link_text("partycast://[::1]:8480", c, server),
    ];
    links
        .iter()
        .map(|text| {
            let link: RecoveryLink = text.parse().expect("valid link");
            json!({
                "value": text,
                "origin": link.origin().as_str(),
                "code": link.code().as_str(),
                "fingerprint": link.server().as_str(),
                "link": link.web_link(),
                "appLink": link.app_link(),
            })
        })
        .collect()
}

/// Rejected recovery links: `{o}` is the origin, `{c}` the code, `{C}` its
/// first 25 characters, `{s}` the fingerprint and `{S}` it in uppercase.
const INVALID_LINKS: &[(&str, &str)] = &[
    ("{o}/i/{c}#{s}", "an invitation path"),
    ("{o}/r/{c}", "no fingerprint"),
    ("{o}/r/{c}#{S}", "an uppercase fingerprint"),
    ("{o}/r/{c}#{s}#{s}", "two fragments"),
    ("{o}/r/{c}/#{s}", "a trailing slash"),
    ("{o}/r/{c}?x=1#{s}", "a query"),
    ("{o}/r/#{s}", "an empty code"),
    ("{o}/r/{C}#{s}", "a code of 25 characters"),
    ("{o}/r/{C}%41#{s}", "a percent-encoded code"),
    ("{o}/x/r/{c}#{s}", "a path before /r/"),
    ("https://Amigos.example.com/r/{c}#{s}", "an uppercase host"),
    (
        "https://amigos.example.com:443/r/{c}#{s}",
        "the default port",
    ),
    (
        "https://ana@amigos.example.com/r/{c}#{s}",
        "user information",
    ),
    (
        "http://amigos.example.com/r/{c}#{s}",
        "http for a host that is not loopback",
    ),
    (
        "https://localhost:443/r/{c}#{s}",
        "the default port on a loopback host",
    ),
    ("wss://amigos.example.com/r/{c}#{s}", "another scheme"),
    (
        "partycast://amigos.example.com:443/r/{c}#{s}",
        "an app link with the default https port",
    ),
    (
        "partycast://localhost:80/r/{c}#{s}",
        "an app link with the default http port",
    ),
    (
        "partycast://AMIGOS.example.com/r/{c}#{s}",
        "an app link with an uppercase host",
    ),
    ("partycast:///r/{c}#{s}", "an app link without a host"),
    (" {o}/r/{c}#{s}", "a leading space"),
    ("{o}/r/{c}#{s}\n", "a trailing line feed"),
];

pub fn invalid_links(code: &EnrollmentCode, server: &Fingerprint) -> Value {
    let (c, s) = (code.as_str(), server.as_str());
    let fill = |template: &str| {
        template
            .replace("{o}", "https://amigos.example.com")
            .replace("{c}", c)
            .replace("{C}", &c[..25])
            .replace("{s}", s)
            .replace("{S}", &s.to_ascii_uppercase())
    };
    let cases: Vec<(String, &str)> = INVALID_LINKS
        .iter()
        .map(|(template, reason)| (fill(template), *reason))
        .collect();
    rejected::<RecoveryLink>(&cases)
}

/// `phrase` with word `i` cut to its first `lengths[i]` letters.
fn shorten(phrase: &str, lengths: &[usize]) -> String {
    let words = phrase.split(' ').zip(lengths.iter().cycle());
    let short: Vec<String> = words.map(|(w, n)| w.chars().take(*n).collect()).collect();
    short.join(" ")
}

/// Typed phrases that decode, each exercising one decoding rule.
pub fn decodings() -> Vec<String> {
    vec![
        BIP39_VECTORS[0].1.to_ascii_uppercase(),
        shorten(BIP39_VECTORS[1].1, &[4]),
        shorten(BIP39_VECTORS[2].1, &[4, 5, 8, 6]),
        "  zoo\tzoo\nzoo\u{85}zoo\u{a0}zoo\u{2028}zoo\u{3000}zoo zoo\r\nzoo zoo zoo  WRONG "
            .to_owned(),
    ]
}

/// Rejected phrases: `{11}` stands for "abandon" eleven times and `{23}` for
/// it 23 times, separated by spaces.
const INVALID_PHRASES: &[(&str, PhraseError, &str)] = &[
    ("{11}", PhraseError::WrongCount, "11 words"),
    ("{11} abandon about", PhraseError::WrongCount, "13 words"),
    (
        "{23} art",
        PhraseError::WrongCount,
        "24 words of 256-bit BIP-39",
    ),
    ("", PhraseError::WrongCount, "no words"),
    (
        "{11}\u{200b}abandon",
        PhraseError::WrongCount,
        "U+200B is not white space",
    ),
    (
        "{11}\u{feff}about",
        PhraseError::WrongCount,
        "U+FEFF is not white space",
    ),
    (
        "{11} abo",
        PhraseError::UnknownWord,
        "a prefix of three letters",
    ),
    (
        "{11} aboutt",
        PhraseError::UnknownWord,
        "a word with a letter added",
    ),
    (
        "{11} ab\u{f3}ut",
        PhraseError::UnknownWord,
        "a letter that is not ASCII",
    ),
    ("{11} about,", PhraseError::UnknownWord, "punctuation"),
    (
        "{11} \u{212a}ite",
        PhraseError::UnknownWord,
        "the Kelvin sign is not the letter k",
    ),
    ("{11} abandon", PhraseError::BadChecksum, "a wrong checksum"),
    (
        "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo",
        PhraseError::BadChecksum,
        "a wrong checksum",
    ),
];

pub fn invalid_phrases() -> Value {
    let words = |count: usize| vec!["abandon"; count].join(" ");
    INVALID_PHRASES
        .iter()
        .map(|(template, error, reason)| {
            let typed = template
                .replace("{11}", &words(11))
                .replace("{23}", &words(23));
            assert_eq!(decode_phrase(&typed).err(), Some(*error), "{reason}");
            json!({ "typed": typed, "error": error_name(*error), "reason": reason })
        })
        .collect()
}

pub const fn error_name(error: PhraseError) -> &'static str {
    match error {
        PhraseError::WrongCount => "wrongCount",
        PhraseError::UnknownWord => "unknownWord",
        PhraseError::BadChecksum => "badChecksum",
    }
}
