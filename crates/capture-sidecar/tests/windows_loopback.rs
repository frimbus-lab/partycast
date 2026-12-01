//! Windows only: process loopback for real, one step per test, so a fault points at its
//! step (nextest runs each test in its own process). Hosted CI runners have no sound
//! card; with the Windows Audio service running, activation still succeeds there, and a
//! capture of a silent process delivers nothing or silence. `CAPTURE_REQUIRE_LOOPBACK=1`
//! (set by CI; not `PARTYCAST_*`, which the server reads as configuration) makes a
//! refused activation fail the test instead of being reported; a crash is never
//! acceptable either way.
#![cfg(windows)]

use std::process::{Child, Command, Stdio};
use std::time::Duration;

use partycast_capture::Loopback;
use partycast_capture::failure::Failure;
use partycast_capture::probe;
use partycast_capture::pump::{Capture, Packet};

fn required() -> bool {
    std::env::var("CAPTURE_REQUIRE_LOOPBACK").is_ok_and(|value| value == "1")
}

/// Passes on success; a refusal fails only where the loopback is required.
fn check(step: &str, outcome: Result<(), Failure>) {
    match outcome {
        Ok(()) => eprintln!("{step}: ok"),
        Err(failure) if !required() => eprintln!("{step}: refused here: {failure}"),
        Err(failure) => panic!("{step}: {failure}"),
    }
}

/// A process tree to capture: `cmd.exe` running `ping.exe`, which plays nothing. Its
/// standard handles are null, so neither holds the test's output open, and dropping it
/// ends the whole tree (`taskkill /T`), the child included.
struct Sleeper(Child);

impl Sleeper {
    fn start() -> Sleeper {
        let child = Command::new("cmd.exe")
            .args(["/C", "ping", "-n", "30", "127.0.0.1"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("cmd.exe starts");
        Sleeper(child)
    }

    fn id(&self) -> u32 {
        self.0.id()
    }
}

impl Drop for Sleeper {
    fn drop(&mut self) {
        let _ = Command::new("taskkill.exe")
            .args(["/T", "/F", "/PID", &self.0.id().to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// The loudest sample a silent source may carry: the audio engine dithers when it
/// converts its float mix to the 16-bit format the helper asks for, which leaves a few
/// least significant bits of noise. Anything louder is a bug or real sound.
const DITHER_PEAK: u16 = 8;

/// Captures `pid` for half a second, printing what each packet holds, and returns the
/// loudest sample seen (16-bit stereo, as asked for).
fn capture_peak(step: &str, pid: u32) -> Option<u16> {
    let mut capture = match Loopback::start(pid) {
        Ok(capture) => capture,
        Err(failure) => {
            check(step, Err(failure));
            return None;
        }
    };
    let mut peak = 0;
    for _ in 0..5 {
        match capture.next(Duration::from_millis(100)) {
            Ok(Some(packet)) => peak = peak.max(report(step, &packet)),
            Ok(None) => eprintln!("{step}: no packet"),
            Err(failure) => panic!("{step}: the capture failed: {failure}"),
        }
    }
    Some(peak)
}

/// Prints a packet's frames, bytes, flags, non-zero bytes and peak; returns the peak.
fn report(step: &str, packet: &Packet) -> u16 {
    assert_eq!(
        packet.pcm.len() % 4,
        0,
        "{step}: whole stereo 16-bit frames"
    );
    let peak = packet
        .pcm
        .as_chunks::<2>()
        .0
        .iter()
        .map(|sample| i16::from_le_bytes(*sample).unsigned_abs())
        .max()
        .unwrap_or(0);
    let nonzero = packet.pcm.iter().filter(|&&byte| byte != 0).count();
    eprintln!(
        "{step}: position {} frames {} bytes {} flags {} non-zero bytes {nonzero} peak {peak}",
        packet.position,
        packet.pcm.len() / 4,
        packet.pcm.len(),
        packet.flags,
    );
    peak
}

/// The guard for the bug the first Windows runs found: dropping the blob cleared its
/// variant, freeing Rust's memory with `CoTaskMemFree` (0xC0000374).
#[test]
fn step_1_builds_and_drops_the_activation_blob() {
    assert!(probe::activation_blob(std::process::id()));
}

#[test]
fn step_2_activates_and_releases_on_this_process() {
    check("activate", probe::activate_and_release(std::process::id()));
}

#[test]
fn step_2_activates_and_releases_on_another_process() {
    let sleeper = Sleeper::start();
    check(
        "activate another",
        probe::activate_and_release(sleeper.id()),
    );
}

#[test]
fn step_3_initializes_and_releases() {
    let sleeper = Sleeper::start();
    check("initialize", probe::initialize_and_release(sleeper.id()));
}

#[test]
fn step_4_captures_a_silent_process_tree() {
    let sleeper = Sleeper::start();
    if let Some(peak) = capture_peak("capture tree", sleeper.id()) {
        assert!(
            peak <= DITHER_PEAK,
            "ping plays nothing, yet peaked at {peak}"
        );
    }
}

#[test]
fn step_4_captures_this_process() {
    if let Some(peak) = capture_peak("capture self", std::process::id()) {
        assert!(
            peak <= DITHER_PEAK,
            "this process plays nothing, yet peaked at {peak}"
        );
    }
}
