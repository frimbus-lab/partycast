//! Linux and macOS: no process loopback yet (ADR 0027 leaves `PipeWire` and
//! `ScreenCaptureKit` for later), so every capture is `unsupported`.

use std::time::Duration;

use crate::args::Target;
use crate::failure::Failure;
use crate::pump::{Capture, Packet};

/// A capture that cannot exist here.
#[derive(Debug)]
pub enum Never {}

impl Capture for Never {
    fn next(&mut self, _timeout: Duration) -> Result<Option<Packet>, Failure> {
        match *self {}
    }
}

/// Always `unsupported`.
pub fn open(_target: Target) -> Result<(u32, Never), Failure> {
    Err(Failure::Unsupported)
}
