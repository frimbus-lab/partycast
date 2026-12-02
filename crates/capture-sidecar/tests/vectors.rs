//! The committed framing vectors (docs/spec/test-vectors/capture-v1.json) decode as they
//! say; the desktop app's reader checks the same file.

use partycast_capture::frame::{Frame, FrameError, decode};
use serde_json::Value;

fn vectors() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../docs/spec/test-vectors/capture-v1.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).expect("the vectors")).expect("JSON")
}

fn bytes(vector: &Value) -> Vec<u8> {
    let hex = vector["hex"].as_str().expect("hex");
    (0..hex.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&hex[at..at + 2], 16).expect("hex"))
        .collect()
}

#[test]
fn valid_vectors_decode_whole() {
    for vector in vectors()["valid"].as_array().expect("valid") {
        let bytes = bytes(vector);
        let decoded = decode(&bytes).expect("valid").expect("whole");
        assert_eq!(decoded.1, bytes.len(), "{}", vector["name"]);
        assert_eq!(decoded.0.encode(), bytes, "{}", vector["name"]);
        let kind = vector["frame"]["kind"].as_str().expect("kind");
        let matches = matches!(
            (kind, &decoded.0),
            ("hello", Frame::Hello { .. })
                | ("audio", Frame::Audio { .. })
                | ("heartbeat", Frame::Heartbeat)
                | ("failure", Frame::Failure(_))
        );
        assert!(matches, "{}", vector["name"]);
    }
}

#[test]
fn invalid_vectors_fail_as_named() {
    for vector in vectors()["invalid"].as_array().expect("invalid") {
        let error = decode(&bytes(vector)).expect_err("invalid");
        let name = match error {
            FrameError::BadMagic => "badMagic",
            FrameError::BadVersion(_) => "badVersion",
            FrameError::BadKind(_) => "badKind",
            FrameError::TooLong(_) => "tooLong",
            FrameError::BadPayload => "badPayload",
        };
        assert_eq!(name, vector["error"], "{}", vector["name"]);
    }
}
