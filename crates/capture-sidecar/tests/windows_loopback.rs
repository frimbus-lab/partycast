//! Windows only: activates process loopback for real, on this test's own process, as far
//! as the machine allows. Hosted CI runners have no sound card; with the Windows Audio
//! service running, activation still succeeds there, and a capture of a silent process
//! delivers nothing or silence. `PARTYCAST_REQUIRE_LOOPBACK=1` (set by CI) makes a
//! failed activation fail the test instead of being reported.
#![cfg(windows)]

use std::time::Duration;

use partycast_capture::Loopback;
use partycast_capture::pump::Capture;

#[test]
fn activates_process_loopback_on_this_process() {
    let required = std::env::var("PARTYCAST_REQUIRE_LOOPBACK").is_ok_and(|value| value == "1");
    let mut capture = match Loopback::start(std::process::id()) {
        Ok(capture) => capture,
        Err(failure) if !required => {
            eprintln!("process loopback could not start here: {failure}");
            return;
        }
        Err(failure) => panic!("process loopback could not start: {failure}"),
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
