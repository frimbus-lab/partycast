//! WebRTC statistics as plain structs, and the arithmetic that turns their
//! running totals into rates.
//!
//! Each struct holds the fields of one W3C statistics report
//! (<https://www.w3.org/TR/webrtc-stats/>) that `PartyCast` reads, as libwebrtc
//! reports them: counters are totals since the stream began, times are seconds.
//! The `sdk` feature fills them (`read_stats`); without it they are just data.

use serde::Serialize;

/// The sender's `outbound-rtp` report for one video stream.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct OutboundVideo {
    pub frames_encoded: u64,
    pub key_frames_encoded: u64,
    pub frames_sent: u64,
    pub bytes_sent: u64,
    pub frame_width: u32,
    pub frame_height: u32,
    pub frames_per_second: f64,
    /// What the bandwidth estimate lets the encoder aim for, in bits per second.
    pub target_bitrate: f64,
    /// Seconds spent encoding, over all frames.
    pub total_encode_time: f64,
    /// The encoder libwebrtc chose, such as `OpenH264` or `NVENC`: whether the
    /// graphics card encodes.
    pub encoder_implementation: String,
    pub power_efficient_encoder: bool,
    /// `none`, `cpu`, `bandwidth` or `other`.
    pub quality_limitation_reason: String,
    /// The codec's MIME type, such as `video/H264`, when the report names it.
    pub codec: String,
}

/// The sender's `media-source` report for a video track: what reached the
/// encoder from capture.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct VideoSource {
    pub frames: u64,
    pub frames_per_second: f64,
    pub width: u32,
    pub height: u32,
}

/// The receiver's `inbound-rtp` report for one video stream.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct InboundVideo {
    pub frames_received: u64,
    pub frames_decoded: u64,
    pub key_frames_decoded: u64,
    pub frames_dropped: u64,
    pub bytes_received: u64,
    pub packets_lost: i64,
    pub frame_width: u32,
    pub frame_height: u32,
    pub frames_per_second: f64,
    /// Seconds spent decoding, over all frames.
    pub total_decode_time: f64,
    /// Seconds frames waited in the jitter buffer, summed over
    /// `jitter_buffer_emitted_count` frames.
    pub jitter_buffer_delay: f64,
    pub jitter_buffer_emitted_count: u64,
    pub freeze_count: u64,
    /// The decoder libwebrtc chose, such as `FFmpeg` or `VideoToolbox`.
    pub decoder_implementation: String,
    pub power_efficient_decoder: bool,
    pub codec: String,
}

/// The sender's `outbound-rtp` report for an audio stream.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct OutboundAudio {
    pub packets_sent: u64,
    pub bytes_sent: u64,
    pub codec: String,
}

/// The sender's `media-source` report for an audio track.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct AudioSource {
    /// From 0 (silence) to 1 (full scale).
    pub audio_level: f64,
    pub total_samples_duration: f64,
}

/// The receiver's `inbound-rtp` report for an audio stream.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct InboundAudio {
    pub packets_received: u64,
    pub packets_lost: i64,
    pub bytes_received: u64,
    /// From 0 (silence) to 1 (full scale).
    pub audio_level: f64,
    pub total_samples_received: u64,
    /// Samples the receiver made up to hide lost or late packets.
    pub concealed_samples: u64,
    /// Seconds.
    pub jitter: f64,
}

/// The change per second of a running total, read once a second or so.
#[derive(Debug, Clone, Copy, Default)]
pub struct Rate {
    last: Option<(f64, f64)>,
}

impl Rate {
    /// The total's change per second since the previous reading, `value` read at
    /// `at` seconds. `None` for the first reading, for a total that went down (a
    /// new stream under the same name), and when no time passed.
    pub fn per_second(&mut self, value: f64, at: f64) -> Option<f64> {
        let previous = self.last.replace((value, at));
        let (last_value, last_at) = previous?;
        let elapsed = at - last_at;
        (value >= last_value && elapsed > 0.0).then(|| (value - last_value) / elapsed)
    }
}

/// The change of one running total over the change of another, such as encode
/// time per encoded frame.
#[derive(Debug, Clone, Copy, Default)]
pub struct RatioOfChanges {
    last: Option<(f64, f64)>,
}

impl RatioOfChanges {
    /// How much `numerator` grew per unit `denominator` grew since the previous
    /// reading. `None` for the first reading, when either total went down, and
    /// when `denominator` did not grow.
    pub fn of(&mut self, numerator: f64, denominator: f64) -> Option<f64> {
        let previous = self.last.replace((numerator, denominator));
        let (last_numerator, last_denominator) = previous?;
        let grown = denominator - last_denominator;
        (numerator >= last_numerator && grown > 0.0).then(|| (numerator - last_numerator) / grown)
    }
}

#[cfg(test)]
mod tests;
