//! PartyCast's capture helper (ADR 0002, ADR 0027): a separate process that captures
//! the sound of one window's process tree and streams it to the desktop app's main
//! process on standard output, in the frames of `docs/spec/capture.md`. A crash here
//! cannot take the app down, and the app treats everything it says as untrusted.
//!
//! Everything but the Windows API calls of `platform/win32` is portable and tested
//! on every platform; elsewhere than Windows the helper reports `unsupported`.

// The library is the helper's own, split out for tests, not an API anyone else calls;
// its errors are the `Failure` and `FrameError` types, documented where defined.
#![allow(clippy::missing_errors_doc, clippy::missing_panics_doc)]

pub mod args;
pub mod clock;
pub mod failure;
pub mod frame;
mod platform;
pub mod pump;
pub mod resolve;

/// Windows' process-loopback capture, and its steps one at a time, for the Windows CI
/// tests that run them.
#[cfg(windows)]
pub use platform::Loopback;
#[cfg(windows)]
#[doc(hidden)]
pub use platform::win32::probe;

use std::io::Write;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use failure::Failure;
use frame::Frame;

/// Runs the helper with its arguments (the program's name left out), writing frames to
/// `out` until `stop` is set; returns the exit status.
pub fn run<I, S>(args: I, out: &mut impl Write, stop: &AtomicBool) -> u8
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let started = args::parse(args).and_then(platform::open);
    let (pid, mut capture) = match started {
        Ok(started) => started,
        Err(failure) => return report(failure, out),
    };
    if Frame::hello(pid).write_to(out).is_err() {
        return 0;
    }
    match pump::pump(&mut capture, out, stop, Instant::now) {
        Ok(_) => 0,
        Err(failure) => failure.exit_code(),
    }
}

/// Reports a failure, if anyone still reads, and returns its exit status.
fn report(failure: Failure, out: &mut impl Write) -> u8 {
    let _ = Frame::Failure(failure).write_to(out);
    failure.exit_code()
}
