//! The capture's steps one at a time, for the Windows CI tests that isolate them: build
//! the activation blob, activate and release, initialise and release, and one read. A
//! fault then points at one step instead of the whole capture.

use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};

use super::activation::ActivationBlob;
use super::loopback::{activate, initialize_for_probe};
use crate::failure::Failure;

/// Builds the activation blob, checks it points at its parameters with their size, and
/// drops it; calls nothing. Dropping it must not clear the variant (activation.rs).
pub fn activation_blob(pid: u32) -> bool {
    let blob = ActivationBlob::for_process_tree(pid);
    let moved = std::hint::black_box(blob);
    moved.is_consistent()
}

/// Initialises COM for this thread, as the helper's one thread does.
pub fn com() -> Result<(), Failure> {
    // SAFETY: initialising COM on the calling thread.
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
        .ok()
        .map_err(|_| Failure::ActivationFailed)
}

/// Activates a process-loopback client for `pid`, then releases it.
pub fn activate_and_release(pid: u32) -> Result<(), Failure> {
    com()?;
    // SAFETY: COM is initialised on this thread.
    let client = unsafe { activate(pid) }?;
    drop(client);
    Ok(())
}

/// Activates, initialises and starts a client for `pid`, then releases it unread.
pub fn initialize_and_release(pid: u32) -> Result<(), Failure> {
    com()?;
    // SAFETY: COM is initialised on this thread.
    unsafe { initialize_for_probe(pid) }
}
