//! The capture's steps one at a time, for the Windows CI tests that isolate them: build
//! the activation blob, activate and release, initialise and release, and one read. A
//! fault then points at one step instead of the whole capture.

use windows::Win32::Media::Audio::AUDIOCLIENT_ACTIVATION_PARAMS;
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};

use super::loopback::{activate, blob_variant, initialize_for_probe, loopback_params};
use crate::failure::Failure;

/// Builds the activation parameters alone and returns their size; no blob, no call.
pub fn parameters_size(pid: u32) -> usize {
    let params = std::hint::black_box(loopback_params(pid));
    size_of_val(&params)
}

/// Builds the activation parameters and their blob, and checks the blob points at them
/// with their size; calls nothing.
pub fn activation_blob(pid: u32) -> bool {
    let params = loopback_params(pid);
    let variant = blob_variant(&params);
    // SAFETY: `blob_variant` wrote the blob arm; it is read while `params` lives.
    let blob = unsafe { variant.Anonymous.Anonymous.Anonymous.blob };
    blob.pBlobData.cast_const() == std::ptr::from_ref(&params).cast::<u8>()
        && blob.cbSize as usize == size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>()
        && size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() == 12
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
