//! Windows only: process loopback for real, one step per test, so a fault points at its
//! step (nextest runs each test in its own process). Hosted CI runners have no sound
//! card; with the Windows Audio service running, activation still succeeds there, and a
//! capture of a silent process delivers nothing or silence. `CAPTURE_REQUIRE_LOOPBACK=1`
//! (set by CI; not `PARTYCAST_*`, which the server reads as configuration) makes a
//! refused activation fail the test instead of being reported; a crash is never
//! acceptable either way.
#![cfg(windows)]

use std::process::{Child, Command};
use std::time::Duration;

use partycast_capture::Loopback;
use partycast_capture::failure::Failure;
use partycast_capture::probe;
use partycast_capture::pump::Capture;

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

/// Another process to capture: a console process that sleeps, killed when dropped.
struct Sleeper(Child);

impl Sleeper {
    fn start() -> Sleeper {
        let child = Command::new("cmd.exe")
            .args(["/C", "ping", "-n", "30", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .spawn()
            .expect("cmd.exe starts");
        Sleeper(child)
    }
}

impl Drop for Sleeper {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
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
        probe::activate_and_release(sleeper.0.id()),
    );
}

#[test]
fn step_3_initializes_and_releases() {
    let sleeper = Sleeper::start();
    check("initialize", probe::initialize_and_release(sleeper.0.id()));
}

#[test]
fn step_4_captures_another_process() {
    let sleeper = Sleeper::start();
    let mut capture = match Loopback::start(sleeper.0.id()) {
        Ok(capture) => capture,
        Err(failure) => return check("capture", Err(failure)),
    };
    for _ in 0..5 {
        match capture.next(Duration::from_millis(100)) {
            Ok(Some(packet)) => assert!(
                packet.pcm.iter().all(|&byte| byte == 0),
                "ping plays nothing"
            ),
            Ok(None) => {}
            Err(failure) => panic!("the capture failed: {failure}"),
        }
    }
}

#[test]
fn step_4_captures_this_process() {
    let mut capture = match Loopback::start(std::process::id()) {
        Ok(capture) => capture,
        Err(failure) => return check("capture self", Err(failure)),
    };
    for _ in 0..5 {
        match capture.next(Duration::from_millis(100)) {
            Ok(Some(packet)) => assert!(
                packet.pcm.iter().all(|&byte| byte == 0),
                "this process plays nothing"
            ),
            Ok(None) => {}
            Err(failure) => panic!("the capture failed: {failure}"),
        }
    }
}
