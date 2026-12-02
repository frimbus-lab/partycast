//! The helper's main loop, apart from any system API: it reads packets from a capture,
//! writes them as `audio` frames, sends a heartbeat when there is nothing to send, and
//! stops when asked (the app closed the helper's input) or when the app stops reading.

use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use crate::failure::Failure;
use crate::frame::{BLOCK_ALIGN, Frame, MAX_PCM};

/// How long one wait for audio lasts, which bounds how long a stop takes.
pub const WAIT: Duration = Duration::from_millis(100);
/// A heartbeat goes out when nothing else has for this long.
pub const HEARTBEAT: Duration = Duration::from_millis(500);

/// Samples captured: `pcm` holds whole blocks of the format the hello names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Packet {
    /// Sample frames since the capture began.
    pub position: u64,
    pub flags: u32,
    pub pcm: Vec<u8>,
}

/// A running capture.
pub trait Capture {
    /// Waits up to `timeout` for the next packet: `None` when none came.
    fn next(&mut self, timeout: Duration) -> Result<Option<Packet>, Failure>;
}

/// How the loop ended: asked to stop, or its reader went away.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ended {
    Stopped,
    ReaderGone,
}

/// Sends what `capture` reads to `out` until `stop` is set, the reader goes away, or the
/// capture fails, which it reports in a `failure` frame before returning it.
pub fn pump(
    capture: &mut impl Capture,
    out: &mut impl Write,
    stop: &AtomicBool,
    now: impl Fn() -> Instant,
) -> Result<Ended, Failure> {
    let mut last_sent = now();
    while !stop.load(Ordering::Relaxed) {
        let sent = match capture.next(WAIT) {
            Ok(Some(packet)) => send_packet(&packet, out),
            Ok(None) if now().duration_since(last_sent) >= HEARTBEAT => {
                Frame::Heartbeat.write_to(out)
            }
            Ok(None) => continue,
            Err(failure) => {
                // The reader may already be gone; the failure is returned either way.
                let _ = Frame::Failure(failure).write_to(out);
                return Err(failure);
            }
        };
        if sent.is_err() {
            return Ok(Ended::ReaderGone);
        }
        last_sent = now();
    }
    Ok(Ended::Stopped)
}

/// Writes a packet as `audio` frames of at most `MAX_PCM` bytes each, positions following.
fn send_packet(packet: &Packet, out: &mut impl Write) -> std::io::Result<()> {
    let mut position = packet.position;
    let mut flags = packet.flags;
    for pcm in packet.pcm.chunks(MAX_PCM) {
        Frame::Audio {
            position,
            flags,
            pcm: pcm.to_vec(),
        }
        .write_to(out)?;
        position += (pcm.len() / BLOCK_ALIGN) as u64;
        // Only the first frame of a packet follows a gap.
        flags &= !crate::frame::FLAG_DISCONTINUITY;
    }
    Ok(())
}
