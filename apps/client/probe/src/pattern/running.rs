//! The thread that gives pattern frames to a share at a steady rate.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use livekit::webrtc::prelude::{I420Buffer, VideoBuffer, VideoFrame, VideoRotation};
use partycast_client_media::publish::Share;
use partycast_client_media::settings::Size;

use super::{Planes, draw};

/// Gives frames of the pattern to a share until stopped or dropped.
#[derive(Debug)]
pub struct PatternSource {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl PatternSource {
    /// Starts giving `share` frames of `size`, `fps` a second; `frames` counts
    /// the frames the share took.
    pub fn start(share: Share, size: Size, fps: u32, frames: Arc<AtomicU64>) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = Arc::clone(&stop);
        let period = Duration::from_secs(1) / fps.max(1);
        let thread = thread::spawn(move || {
            let started = Instant::now();
            let mut next = started;
            for frame in 0_u64.. {
                if stopped.load(Ordering::Relaxed) {
                    break;
                }
                if share.push(&picture(size, frame, started)) {
                    frames.fetch_add(1, Ordering::Relaxed);
                }
                next += period;
                thread::sleep(next.saturating_duration_since(Instant::now()));
            }
        });
        Self {
            stop,
            thread: Some(thread),
        }
    }

    /// Stops the frames and waits for the thread.
    pub fn stop(mut self) {
        self.end();
    }

    fn end(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for PatternSource {
    fn drop(&mut self) {
        self.end();
    }
}

fn picture(size: Size, frame: u64, started: Instant) -> VideoFrame<I420Buffer> {
    let mut buffer = I420Buffer::new(size.width, size.height);
    let (stride_y, stride_u, stride_v) = buffer.strides();
    let wide = |value: u32| usize::try_from(value).unwrap_or(0);
    let (width, height) = (wide(buffer.width()), wide(buffer.height()));
    let (y, u, v) = buffer.data_mut();
    let mut planes = Planes {
        y,
        stride_y: wide(stride_y),
        u,
        stride_u: wide(stride_u),
        v,
        stride_v: wide(stride_v),
    };
    draw(&mut planes, width, height, frame);
    VideoFrame {
        rotation: VideoRotation::VideoRotation0,
        timestamp_us: i64::try_from(started.elapsed().as_micros()).unwrap_or(i64::MAX),
        frame_metadata: None,
        buffer,
    }
}
