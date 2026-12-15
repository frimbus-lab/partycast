//! The patterns `docs/spec/openapi.json` gives clients agree with the rules
//! the server enforces, over arbitrary text.

use std::sync::LazyLock;

use data_encoding::BASE64URL_NOPAD;
use partycast_identity::{AuthContext, Origin, PublicKey, SecretSeed};
use partycast_protocol::arbitrary;
use partycast_server::text::{is_valid_emoji, is_valid_message};
use proptest::prelude::*;
use regex::Regex;
use serde_json::Value;

static DOCUMENT: LazyLock<Value> = LazyLock::new(|| {
    let text = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../docs/spec/openapi.json"
    ));
    serde_json::from_str(text).expect("openapi.json parses")
});

/// A string schema's `pattern` and lengths, counted in code points.
struct Rule {
    pattern: Regex,
    lengths: std::ops::RangeInclusive<usize>,
}

impl Rule {
    fn of(schema: &Value) -> Self {
        let length = |key: &str| schema[key].as_u64().map(|n| usize::try_from(n).unwrap());
        Self {
            pattern: Regex::new(schema["pattern"].as_str().expect("a pattern")).unwrap(),
            lengths: length("minLength").unwrap_or(0)..=length("maxLength").unwrap_or(usize::MAX),
        }
    }

    fn allows(&self, text: &str) -> bool {
        self.lengths.contains(&text.chars().count()) && self.pattern.is_match(text)
    }
}

fn property(component: &str, name: &str) -> Rule {
    Rule::of(&DOCUMENT["components"]["schemas"][component]["properties"][name])
}

fn emoji_rule() -> Rule {
    let parameters =
        &DOCUMENT["paths"]["/api/v1/messages/{id}/reactions/{emoji}"]["put"]["parameters"];
    let emoji = parameters
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["name"] == "emoji");
    Rule::of(&emoji.expect("an emoji parameter")["schema"])
}

/// Text near the edges of the rules: whitespace, controls, long runs.
fn text() -> impl Strategy<Value = String> {
    let edges = r"[\t\n\r\x00-\x1f\x7f-\x9f \u{a0}\u{1680}\u{2000}-\u{200b}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}a😀]{0,20}";
    let long = (3990..4010_usize, "[a😀 ]").prop_map(|(n, c)| c.repeat(n));
    prop_oneof![
        any::<String>(),
        arbitrary::content(),
        arbitrary::emoji(),
        edges,
        long
    ]
}

fn nonce() -> impl Strategy<Value = String> {
    let encoded = any::<[u8; 32]>().prop_map(|bytes| BASE64URL_NOPAD.encode(&bytes));
    prop_oneof![encoded, "[A-Za-z0-9_=+/-]{41,45}", any::<String>()]
}

/// The server's rule: the nonce makes a valid sign-in context.
fn nonce_is_valid(nonce: &str) -> bool {
    let origin: Origin = "https://amigos.example".parse().unwrap();
    let server = PublicKey::of(&SecretSeed::from_bytes([1; 32]).signing_key()).fingerprint();
    let other = BASE64URL_NOPAD.encode(&[2; 32]);
    AuthContext::new(origin, server, &other, nonce, 0).is_ok()
}

proptest! {
    /// Empty content is allowed too, for a message with attachments
    /// (chat.md §3, §10).
    #[test]
    fn message_patterns_match_the_message_rules(text in text()) {
        for rule in [property("SendMessage", "content"), property("EditMessage", "content")] {
            let valid = text.is_empty() || is_valid_message(&text);
            prop_assert_eq!(rule.allows(&text), valid, "{:?}", text);
        }
    }

    /// The pattern states the length and the characters left out; that a reaction must
    /// show as an emoji needs Unicode properties, which JSON Schema patterns cannot name
    /// portably, so the server checks that part alone (`is_valid_emoji`).
    #[test]
    fn the_emoji_pattern_allows_every_reaction(text in text()) {
        if is_valid_emoji(&text) {
            prop_assert!(emoji_rule().allows(&text), "{:?}", text);
        }
    }

    #[test]
    fn the_emoji_pattern_and_an_emoji_make_a_reaction(emoji in arbitrary::emoji()) {
        prop_assert!(emoji_rule().allows(&emoji), "{:?}", emoji);
        prop_assert!(is_valid_emoji(&emoji), "{:?}", emoji);
    }

    #[test]
    fn the_nonce_pattern_matches_the_sign_in_rules(nonce in nonce()) {
        let rule = property("ChallengeRequest", "clientNonce");
        prop_assert_eq!(rule.allows(&nonce), nonce_is_valid(&nonce), "{:?}", nonce);
    }
}
