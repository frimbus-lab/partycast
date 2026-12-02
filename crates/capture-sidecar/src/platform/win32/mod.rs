//! Windows: find the process tree behind the window, then capture its sound with process
//! loopback (Windows 10 2004 and later). Built and checked on Windows CI; the rules it
//! applies (`resolve`, `clock`, `pump`) are tested on every platform.

#![allow(unsafe_code)]

mod activation;
mod loopback;
pub mod probe;
mod system;

use crate::args::Target;
use crate::failure::Failure;
use crate::resolve::target_process;

pub use loopback::Loopback;

/// Starts capturing the sound of `target`'s window: the process it captures, and the
/// capture.
pub fn open(target: Target) -> Result<(u32, Loopback), Failure> {
    let system = system::Win32::snapshot()?;
    let pid = target_process(&system, target.window, target.app_pid)?;
    Ok((pid, Loopback::start(pid)?))
}

/// What a Windows error means for the person: refused, not supported here, or failed.
fn failure_of(error: &windows::core::Error, otherwise: Failure) -> Failure {
    use windows::Win32::Foundation::{E_ACCESSDENIED, E_NOTIMPL};
    match error.code() {
        E_ACCESSDENIED => Failure::AccessDenied,
        E_NOTIMPL => Failure::Unsupported,
        _ => otherwise,
    }
}
