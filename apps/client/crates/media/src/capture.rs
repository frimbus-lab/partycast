//! Capturing the primary screen with the SDK's `DesktopCapturer`, as the SDK's
//! own screen-sharing example does: frames arrive as BGRA in processor memory,
//! are converted to I420, scaled to fit the share's box, and given to the share.
//!
//! This is the stock path whose cost the media probe measures. A capture that
//! stays on the graphics card (Windows Graphics Capture to a Direct3D texture)
//! is the planned replacement on Windows (`docs/research/rust-client-plan.md`).

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use livekit::webrtc::desktop_capturer::{
    CaptureError, DesktopCaptureSourceType, DesktopCapturer, DesktopCapturerOptions, DesktopFrame,
};
use livekit::webrtc::native::yuv_helper;
use livekit::webrtc::prelude::{I420Buffer, VideoFrame, VideoRotation};
use livekit::webrtc::video_source::native::NativeVideoSource;

use crate::MediaError;
use crate::settings::{Size, fit_within};

/// A running capture of the primary screen. Stopping it, or dropping it, ends
/// the capture thread.
#[derive(Debug)]
pub struct ScreenCapture {
    stop: Sender<()>,
    thread: Option<JoinHandle<()>>,
}

/// Where captured frames go.
struct Target {
    source: NativeVideoSource,
    bounds: Size,
    frames: Arc<AtomicU64>,
    started: Instant,
}

impl ScreenCapture {
    /// Starts capturing the first screen the system lists, `fps` times a second,
    /// into `source`, scaled to fit within `bounds`. `frames` counts the frames
    /// given to the source.
    ///
    /// # Errors
    /// [`MediaError::Capture`] when the system offers no screen capturer, as
    /// when the screen-recording permission is missing.
    pub fn start(
        source: NativeVideoSource,
        bounds: Size,
        fps: u32,
        frames: Arc<AtomicU64>,
    ) -> Result<Self, MediaError> {
        let (stop, stopped) = mpsc::channel();
        let (ready, started) = mpsc::channel();
        let target = Target {
            source,
            bounds,
            frames,
            started: Instant::now(),
        };
        let period = Duration::from_secs(1) / fps.max(1);
        let thread = thread::spawn(move || capture(target, period, &stopped, &ready));
        match started.recv() {
            Ok(Ok(())) => Ok(Self {
                stop,
                thread: Some(thread),
            }),
            Ok(Err(reason)) => Err(MediaError::Capture(reason)),
            Err(_) => Err(MediaError::Capture("the capture thread ended")),
        }
    }

    /// Stops capturing and waits for the capture thread.
    pub fn stop(mut self) {
        self.end();
    }

    fn end(&mut self) {
        // The thread may have ended already; then there is nothing to tell it.
        let _ = self.stop.send(());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for ScreenCapture {
    fn drop(&mut self) {
        self.end();
    }
}

/// The capture thread: asks the capturer for a frame each `period` until told
/// to stop. The capturer belongs to this thread, where the SDK's example keeps
/// it too.
fn capture(
    target: Target,
    period: Duration,
    stop: &Receiver<()>,
    ready: &Sender<Result<(), &'static str>>,
) {
    let Some(mut capturer) = screen_capturer() else {
        let _ = ready.send(Err("no screen capturer; on macOS, allow screen recording"));
        return;
    };
    let screen = capturer.get_source_list().into_iter().next();
    capturer.start_capture(screen, move |frame| target.give(frame));
    let _ = ready.send(Ok(()));
    let mut next = Instant::now();
    loop {
        next += period;
        match stop.recv_timeout(next.saturating_duration_since(Instant::now())) {
            Err(RecvTimeoutError::Timeout) => capturer.capture_frame(),
            Ok(()) | Err(RecvTimeoutError::Disconnected) => break,
        }
    }
}

fn screen_capturer() -> Option<DesktopCapturer> {
    let mut options = DesktopCapturerOptions::new(DesktopCaptureSourceType::Screen);
    options.set_include_cursor(true);
    // The system picker would ask the person each time; the probe captures the
    // first screen without asking.
    #[cfg(target_os = "macos")]
    options.set_sck_system_picker(false);
    DesktopCapturer::new(options)
}

impl Target {
    /// Converts one captured frame and gives it to the share.
    fn give(&self, frame: Result<DesktopFrame, CaptureError>) {
        let Ok(frame) = frame else {
            return;
        };
        let (Ok(width), Ok(height)) = (u32::try_from(frame.width()), u32::try_from(frame.height()))
        else {
            return;
        };
        if width < 2 || height < 2 {
            return;
        }
        let mut full = to_i420(&frame, width, height);
        let fitted = fit_within(Size { width, height }, self.bounds);
        let buffer = if fitted == (Size { width, height }) {
            full
        } else {
            full.scale(side(fitted.width), side(fitted.height))
        };
        self.push(buffer);
    }

    fn push(&self, buffer: I420Buffer) {
        let frame = VideoFrame {
            rotation: VideoRotation::VideoRotation0,
            timestamp_us: i64::try_from(self.started.elapsed().as_micros()).unwrap_or(i64::MAX),
            frame_metadata: None,
            buffer,
        };
        if self.source.capture_frame(&frame) {
            self.frames.fetch_add(1, Ordering::Relaxed);
        }
    }
}

/// A BGRA frame of `width` by `height` as I420, which encoders take.
fn to_i420(frame: &DesktopFrame, width: u32, height: u32) -> I420Buffer {
    let mut buffer = I420Buffer::new(width, height);
    let (stride_y, stride_u, stride_v) = buffer.strides();
    let (y, u, v) = buffer.data_mut();
    yuv_helper::argb_to_i420(
        frame.data(),
        frame.stride(),
        y,
        stride_y,
        u,
        stride_u,
        v,
        stride_v,
        frame.width(),
        frame.height(),
    );
    buffer
}

/// A fitted side as libyuv takes it. Fitted sides are at most the box's, which
/// the share settings hold to 7680, so they fit.
fn side(side: u32) -> i32 {
    i32::try_from(side).unwrap_or(i32::MAX & !1)
}
