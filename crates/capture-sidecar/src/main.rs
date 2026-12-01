//! `partycast-capture --window <handle> --app-pid <pid>`: see the library's docs. It
//! stops when its standard input closes, which is how the app asks it to, and which
//! also happens when the app is gone.

use std::io::{self, Read};
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

fn main() -> ExitCode {
    let stop = Arc::new(AtomicBool::new(false));
    watch_input(Arc::clone(&stop));
    let mut out = io::stdout().lock();
    ExitCode::from(partycast_capture::run(
        std::env::args().skip(1),
        &mut out,
        &stop,
    ))
}

/// Sets `stop` once standard input reaches its end or fails; what it carries is ignored.
fn watch_input(stop: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        let mut input = io::stdin().lock();
        let mut buffer = [0_u8; 64];
        while matches!(input.read(&mut buffer), Ok(read) if read > 0) {}
        stop.store(true, Ordering::Relaxed);
    });
}
