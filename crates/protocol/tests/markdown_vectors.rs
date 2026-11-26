//! Checks the committed message formatting vectors against the reference
//! parser, so a change to either fails here as well as in `vectors:check`.

use partycast_protocol::markdown::parse;
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct Vectors {
    version: u32,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    input: String,
    blocks: Value,
}

#[test]
fn the_reference_parser_reproduces_every_vector() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../docs/spec/test-vectors/markdown-v1.json"
    );
    let vectors: Vectors = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    assert_eq!(vectors.version, 1);
    assert!(vectors.cases.len() > 40);
    for case in vectors.cases {
        let blocks = serde_json::to_value(parse(&case.input)).unwrap();
        assert_eq!(blocks, case.blocks, "{}", case.name);
    }
}
