//! The shared name, message and reaction vectors,
//! `docs/spec/test-vectors/names-v1.json`, `messages-v1.json` and
//! `reactions-v1.json`, which the desktop client checks too, so the two
//! implementations of joining §2 and chat §2 and §3 cannot drift apart.

use serde::Deserialize;

use super::{MAX_NAME, is_invisible, is_joiner, looks_blank, normalize_name};

const VECTORS: &str = include_str!("../../../../docs/spec/test-vectors/names-v1.json");

/// Inclusive ranges of code points.
type Ranges = Vec<[u32; 2]>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Vectors {
    max_length: usize,
    white_space: Ranges,
    invisible: Ranges,
    joiners: Ranges,
    blank: Ranges,
    names: Vec<Case>,
}

#[derive(Deserialize)]
struct Case {
    input: String,
    name: Option<String>,
}

fn vectors() -> Vectors {
    serde_json::from_str(VECTORS).expect("names-v1.json is valid")
}

fn contains(ranges: &[[u32; 2]], c: char) -> bool {
    ranges
        .iter()
        .any(|[first, last]| (*first..=*last).contains(&u32::from(c)))
}

#[test]
fn names_follow_the_shared_vectors() {
    let vectors = vectors();
    assert_eq!(vectors.max_length, MAX_NAME);
    for Case { input, name } in &vectors.names {
        assert_eq!(&normalize_name(input), name, "{input:?}");
    }
}

#[test]
fn character_classes_match_the_shared_vectors() {
    let vectors = vectors();
    for c in (0..=0x10_FFFF).filter_map(char::from_u32) {
        let point = u32::from(c);
        // `str::trim` removes exactly `char::is_whitespace`.
        assert_eq!(
            c.is_whitespace(),
            contains(&vectors.white_space, c),
            "space {point:04X}"
        );
        assert_eq!(
            is_invisible(c),
            contains(&vectors.invisible, c),
            "invisible {point:04X}"
        );
        assert_eq!(
            is_joiner(c),
            contains(&vectors.joiners, c),
            "joiner {point:04X}"
        );
        assert_eq!(
            looks_blank(c),
            contains(&vectors.blank, c),
            "blank {point:04X}"
        );
    }
}

const MESSAGE_VECTORS: &str = include_str!("../../../../docs/spec/test-vectors/messages-v1.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MessageVectors {
    max_length: usize,
    cases: Vec<MessageCase>,
}

#[derive(Deserialize)]
struct MessageCase {
    input: String,
    repeat: Option<usize>,
    valid: bool,
}

#[test]
fn messages_follow_the_shared_vectors() {
    let vectors: MessageVectors =
        serde_json::from_str(MESSAGE_VECTORS).expect("messages-v1.json is valid");
    assert_eq!(vectors.max_length, super::MAX_MESSAGE);
    for MessageCase {
        input,
        repeat,
        valid,
    } in &vectors.cases
    {
        let content = input.repeat(repeat.unwrap_or(1));
        assert_eq!(
            super::is_valid_message(&content),
            *valid,
            "{input:?} × {repeat:?}"
        );
    }
}

const REACTION_VECTORS: &str = include_str!("../../../../docs/spec/test-vectors/reactions-v1.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReactionVectors {
    max_length: usize,
    max_distinct: u32,
    cases: Vec<MessageCase>,
    emoji_presentation: Vec<(u32, u32)>,
    emoji: Vec<(u32, u32)>,
}

#[test]
fn reactions_follow_the_shared_vectors() {
    let vectors: ReactionVectors =
        serde_json::from_str(REACTION_VECTORS).expect("reactions-v1.json is valid");
    assert_eq!(vectors.max_length, super::MAX_EMOJI);
    assert_eq!(vectors.max_distinct, crate::messages::MAX_REACTIONS);
    assert_eq!(
        vectors.emoji_presentation,
        super::emoji_tables::EMOJI_PRESENTATION
    );
    assert_eq!(vectors.emoji, super::emoji_tables::EMOJI);
    for MessageCase {
        input,
        repeat,
        valid,
    } in &vectors.cases
    {
        let emoji = input.repeat(repeat.unwrap_or(1));
        assert_eq!(
            super::is_valid_emoji(&emoji),
            *valid,
            "{input:?} × {repeat:?}"
        );
    }
}
