//! The shared name vectors, `docs/spec/test-vectors/names-v1.json`, which the
//! desktop client checks too, so the two implementations of joining §2
//! cannot drift apart.

use serde::Deserialize;

use super::{MAX_NAME, is_invisible, is_joiner, normalize_name};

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
    }
}
