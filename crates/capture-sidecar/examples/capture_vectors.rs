//! Prints the capture helper's framing test vectors (`docs/spec/capture.md`) as JSON.
//!
//! `mise run vectors:check` regenerates `docs/spec/test-vectors/capture-v1.json` with
//! this program and fails if the committed file differs; the desktop app's reader is
//! tested against the same file.

use std::fmt::Write;

use partycast_capture::failure::Failure;
use partycast_capture::frame::{FLAG_DISCONTINUITY, FLAG_SILENT, Frame, MAX_PAYLOAD};
use serde_json::{Value, json};

fn hex(bytes: &[u8]) -> String {
    bytes.iter().fold(String::new(), |mut text, byte| {
        let _ = write!(text, "{byte:02x}");
        text
    })
}

fn valid(name: &str, frame: &Frame, meaning: &Value) -> Value {
    json!({ "name": name, "hex": hex(&frame.encode()), "frame": meaning })
}

/// The names `docs/spec/capture.md` gives the failure codes.
fn code_name(failure: Failure) -> &'static str {
    match failure {
        Failure::Unsupported => "unsupported",
        Failure::BadArguments => "badArguments",
        Failure::WindowNotFound => "windowNotFound",
        Failure::OwnProcess => "ownProcess",
        Failure::AccessDenied => "accessDenied",
        Failure::ActivationFailed => "activationFailed",
        Failure::StreamFailed => "streamFailed",
        Failure::TargetExited => "targetExited",
    }
}

fn audio(position: u64, flags: u32, pcm: &[u8]) -> (Frame, Value) {
    let frame = Frame::Audio {
        position,
        flags,
        pcm: pcm.to_vec(),
    };
    let meaning =
        json!({ "kind": "audio", "position": position, "flags": flags, "pcmHex": hex(pcm) });
    (frame, meaning)
}

fn valid_frames() -> Vec<Value> {
    let hello =
        json!({ "kind": "hello", "sampleRate": 48_000, "channels": 2, "format": 1, "pid": 4242 });
    let pcm: Vec<u8> = (0..16).collect();
    let mut cases = vec![
        ("hello".to_owned(), (Frame::hello(4242), hello)),
        ("audio".to_owned(), audio(96_000, FLAG_DISCONTINUITY, &pcm)),
        ("silent audio".to_owned(), audio(0, FLAG_SILENT, &[0; 8])),
        (
            "heartbeat".to_owned(),
            (Frame::Heartbeat, json!({ "kind": "heartbeat" })),
        ),
    ];
    for failure in Failure::all() {
        let name = code_name(failure);
        let meaning = json!({ "kind": "failure", "failure": name });
        cases.push((
            format!("failure {name}"),
            (Frame::Failure(failure), meaning),
        ));
    }
    cases
        .iter()
        .map(|(name, (frame, meaning))| valid(name, frame, meaning))
        .collect()
}

/// Frames a reader must refuse, and the error each is.
const INVALID: [(&str, &[u8], &str); 8] = [
    ("bad magic", b"XC\x01\x03\x00\x00\x00\x00", "badMagic"),
    ("version 2", b"PC\x02\x03\x00\x00\x00\x00", "badVersion"),
    ("unknown kind", b"PC\x01\x09\x00\x00\x00\x00", "badKind"),
    (
        "short hello",
        b"PC\x01\x01\x02\x00\x00\x00\x80\xbb",
        "badPayload",
    ),
    (
        "heartbeat with payload",
        b"PC\x01\x03\x01\x00\x00\x00\x00",
        "badPayload",
    ),
    (
        "unknown failure",
        b"PC\x01\x04\x02\x00\x00\x00\x63\x00",
        "badPayload",
    ),
    (
        "audio with half a sample frame",
        b"PC\x01\x02\x0e\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x01\x02",
        "badPayload",
    ),
    (
        "audio without its prefix",
        b"PC\x01\x02\x04\x00\x00\x00\x00\x00\x00\x00",
        "badPayload",
    ),
];

fn invalid_frames() -> Vec<Value> {
    let oversized = [
        b"PC\x01\x02".as_slice(),
        &u32::try_from(MAX_PAYLOAD + 1).expect("small").to_le_bytes(),
    ]
    .concat();
    let mut cases: Vec<(&str, &[u8], &str)> = INVALID.to_vec();
    cases.insert(3, ("oversized header", &oversized, "tooLong"));
    cases
        .iter()
        .map(|(name, bytes, error)| json!({ "name": name, "hex": hex(bytes), "error": error }))
        .collect()
}

fn main() {
    let vectors = json!({
        "version": 1,
        "description": "Frames of the capture helper's output, docs/spec/capture.md. `hex` is a whole frame; invalid ones name the error a reader reports once their header (and payload) are in.",
        "valid": valid_frames(),
        "invalid": invalid_frames(),
    });
    println!("{}", serde_json::to_string_pretty(&vectors).expect("JSON"));
}
