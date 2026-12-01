//! The system's side of the capture: Windows process loopback, or, elsewhere, a helper
//! that says it cannot capture one application's sound.

#[cfg(not(windows))]
mod unsupported;
#[cfg(windows)]
pub mod win32;

#[cfg(not(windows))]
pub use unsupported::open;
#[cfg(windows)]
pub use win32::{Loopback, open};
