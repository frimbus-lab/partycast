//! The built helper, run as the app runs it. Elsewhere than Windows it reports
//! `unsupported`; everywhere, bad arguments are refused before anything is captured.

use std::io::Write;
use std::process::{Command, Stdio};

use partycast_capture::failure::Failure;
use partycast_capture::frame::{Frame, decode};

fn run(args: &[&str]) -> (Option<i32>, Vec<Frame>) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_partycast-capture"))
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("the helper starts");
    // Closing its input asks it to stop, should it get as far as capturing.
    child.stdin.take().expect("stdin").flush().expect("flush");
    let output = child.wait_with_output().expect("the helper ends");
    let mut bytes = output.stdout.as_slice();
    let mut frames = Vec::new();
    while let Some((frame, used)) = decode(bytes).expect("valid frames") {
        frames.push(frame);
        bytes = &bytes[used..];
    }
    assert_eq!(bytes, [0_u8; 0], "nothing but frames");
    (output.status.code(), frames)
}

#[test]
fn refuses_bad_arguments() {
    let (code, frames) = run(&["--pid", "4"]);
    assert_eq!(code, Some(2));
    assert_eq!(frames, vec![Frame::Failure(Failure::BadArguments)]);
}

#[cfg(not(windows))]
#[test]
fn reports_unsupported_elsewhere_than_windows() {
    let (code, frames) = run(&["--window", "1234", "--app-pid", "1"]);
    assert_eq!(code, Some(1));
    assert_eq!(frames, vec![Frame::Failure(Failure::Unsupported)]);
}

/// On Windows, a window handle that names no window is `windowNotFound`.
#[cfg(windows)]
#[test]
fn reports_a_missing_window() {
    let (code, frames) = run(&["--window", "4294967290", "--app-pid", "1"]);
    assert_eq!(code, Some(1));
    assert_eq!(frames, vec![Frame::Failure(Failure::WindowNotFound)]);
}
