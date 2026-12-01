//! Windows only: a test binary that links the process-loopback code (and so loads its
//! system libraries) but never calls it, to tell a fault at load or exit from one in a
//! call (bisecting the heap corruption `windows_loopback` showed).
#![cfg(windows)]

use partycast_capture::probe;

#[test]
fn linking_the_audio_code_is_harmless() {
    let activate: fn(u32) -> Result<(), partycast_capture::failure::Failure> =
        probe::activate_and_release;
    assert!(!std::hint::black_box(activate as *const ()).is_null());
}
