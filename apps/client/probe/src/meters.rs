//! Turns one reading of a stream's statistics into that second's sample: totals
//! become rates per second, and the names that say whether hardware was used
//! become labels. This needs no SDK, so it is tested here with made-up readings.

use partycast_client_media::stats::{
    AudioSource, InboundAudio, InboundVideo, OutboundAudio, OutboundVideo, Rate, RatioOfChanges,
    VideoSource,
};

use crate::record::Sample;

/// A reading's counter as the `f64` the arithmetic takes. Counters of a run are
/// far below 2^53, where `f64` is exact.
#[expect(clippy::cast_precision_loss, reason = "counters stay far below 2^53")]
pub fn count(value: u64) -> f64 {
    value as f64
}

/// The sending side of a share.
#[derive(Debug, Default)]
pub struct ShareMeter {
    captured: Rate,
    encoded: Rate,
    sent: Rate,
    key_frames: Rate,
    bytes: Rate,
    encode_time: RatioOfChanges,
}

impl ShareMeter {
    /// The sample for a reading at `at` seconds, with `captured` frames given
    /// to the share so far.
    pub fn sample(
        &mut self,
        outbound: Option<&OutboundVideo>,
        source: Option<&VideoSource>,
        captured: u64,
        at: f64,
    ) -> Sample {
        let mut sample = Sample::default();
        sample.metric(
            "frames_captured_per_second",
            self.captured.per_second(count(captured), at),
        );
        if let Some(source) = source {
            sample.metric("source_frames_per_second", Some(source.frames_per_second));
            sample.metric("source_width", Some(f64::from(source.width)));
            sample.metric("source_height", Some(f64::from(source.height)));
        }
        if let Some(outbound) = outbound {
            self.outbound(&mut sample, outbound, at);
        }
        sample
    }

    fn outbound(&mut self, sample: &mut Sample, outbound: &OutboundVideo, at: f64) {
        let encoded = count(outbound.frames_encoded);
        let sent = count(outbound.frames_sent);
        let keys = count(outbound.key_frames_encoded);
        let bytes = count(outbound.bytes_sent);
        let encode_ms = outbound.total_encode_time * 1000.0;
        let rates = [
            (
                "frames_encoded_per_second",
                self.encoded.per_second(encoded, at),
            ),
            ("frames_sent_per_second", self.sent.per_second(sent, at)),
            (
                "key_frames_per_second",
                self.key_frames.per_second(keys, at),
            ),
            (
                "sent_bitrate_bps",
                self.bytes.per_second(bytes, at).map(|b| b * 8.0),
            ),
            (
                "encode_ms_per_frame",
                self.encode_time.of(encode_ms, encoded),
            ),
        ];
        for (name, value) in rates {
            sample.metric(name, value);
        }
        sample.metric("key_frames_total", Some(keys));
        describe_outbound(sample, outbound);
    }
}

/// What a share's reading says by itself, without an earlier one.
fn describe_outbound(sample: &mut Sample, outbound: &OutboundVideo) {
    let now = [
        ("target_bitrate_bps", outbound.target_bitrate),
        ("encoder_frames_per_second", outbound.frames_per_second),
        ("frame_width", f64::from(outbound.frame_width)),
        ("frame_height", f64::from(outbound.frame_height)),
    ];
    for (name, value) in now {
        sample.metric(name, Some(value));
    }
    let efficient = outbound.power_efficient_encoder.to_string();
    let labels = [
        (
            "encoder_implementation",
            outbound.encoder_implementation.as_str(),
        ),
        (
            "quality_limitation_reason",
            outbound.quality_limitation_reason.as_str(),
        ),
        ("power_efficient_encoder", efficient.as_str()),
        ("codec", outbound.codec.as_str()),
    ];
    for (name, value) in labels {
        sample.label(name, value);
    }
}

/// The receiving side of one watched video stream.
#[derive(Debug, Default)]
pub struct VideoMeter {
    delivered: Rate,
    decoded: Rate,
    dropped: Rate,
    bytes: Rate,
    freezes: Rate,
    decode_time: RatioOfChanges,
    jitter_buffer: RatioOfChanges,
}

impl VideoMeter {
    /// The sample for a reading at `at` seconds, with `delivered` decoded frames
    /// handed to this member so far, the last of `size`.
    pub fn sample(
        &mut self,
        inbound: Option<&InboundVideo>,
        delivered: u64,
        size: (u32, u32),
        at: f64,
    ) -> Sample {
        let mut sample = Sample::default();
        let rate = self.delivered.per_second(count(delivered), at);
        sample.metric("frames_delivered_per_second", rate);
        sample.metric(
            "delivered_width",
            Some(f64::from(size.0)).filter(|width| *width > 0.0),
        );
        sample.metric(
            "delivered_height",
            Some(f64::from(size.1)).filter(|height| *height > 0.0),
        );
        if let Some(inbound) = inbound {
            self.inbound(&mut sample, inbound, at);
        }
        sample
    }

    fn inbound(&mut self, sample: &mut Sample, inbound: &InboundVideo, at: f64) {
        let decoded = count(inbound.frames_decoded);
        let dropped = count(inbound.frames_dropped);
        let bytes = count(inbound.bytes_received);
        let freezes = count(inbound.freeze_count);
        let rates = [
            (
                "frames_decoded_per_second",
                self.decoded.per_second(decoded, at),
            ),
            (
                "frames_dropped_per_second",
                self.dropped.per_second(dropped, at),
            ),
            (
                "received_bitrate_bps",
                self.bytes.per_second(bytes, at).map(|b| b * 8.0),
            ),
            ("freezes_per_second", self.freezes.per_second(freezes, at)),
        ];
        for (name, value) in rates {
            sample.metric(name, value);
        }
        sample.metric("frames_decoded_total", Some(decoded));
        self.per_frame(sample, inbound);
        describe_inbound(sample, inbound);
    }

    /// Time spent decoding, and waiting in the jitter buffer, per frame.
    fn per_frame(&mut self, sample: &mut Sample, inbound: &InboundVideo) {
        let decoded = count(inbound.frames_decoded);
        let decode_ms = inbound.total_decode_time * 1000.0;
        let decode = self.decode_time.of(decode_ms, decoded);
        sample.metric("decode_ms_per_frame", decode);
        let emitted = count(inbound.jitter_buffer_emitted_count);
        let buffered_ms = inbound.jitter_buffer_delay * 1000.0;
        let buffered = self.jitter_buffer.of(buffered_ms, emitted);
        sample.metric("jitter_buffer_ms_per_frame", buffered);
    }
}

/// What a watched stream's reading says by itself, without an earlier one.
fn describe_inbound(sample: &mut Sample, inbound: &InboundVideo) {
    sample.metric("frame_width", Some(f64::from(inbound.frame_width)));
    sample.metric("frame_height", Some(f64::from(inbound.frame_height)));
    let efficient = inbound.power_efficient_decoder.to_string();
    let labels = [
        (
            "decoder_implementation",
            inbound.decoder_implementation.as_str(),
        ),
        ("power_efficient_decoder", efficient.as_str()),
        ("codec", inbound.codec.as_str()),
    ];
    for (name, value) in labels {
        sample.label(name, value);
    }
}

/// The microphone's sending side.
#[derive(Debug, Default)]
pub struct MicrophoneMeter {
    packets: Rate,
}

impl MicrophoneMeter {
    pub fn sample(
        &mut self,
        outbound: Option<&OutboundAudio>,
        source: Option<&AudioSource>,
        at: f64,
    ) -> Sample {
        let mut sample = Sample::default();
        if let Some(outbound) = outbound {
            let packets = self.packets.per_second(count(outbound.packets_sent), at);
            sample.metric("packets_sent_per_second", packets);
            sample.label("codec", &outbound.codec);
        }
        sample.metric("audio_level", source.map(|source| source.audio_level));
        sample
    }
}

/// One heard audio stream.
#[derive(Debug, Default)]
pub struct HeardMeter {
    packets: Rate,
    concealed: Rate,
}

impl HeardMeter {
    pub fn sample(&mut self, inbound: Option<&InboundAudio>, at: f64) -> Sample {
        let mut sample = Sample::default();
        if let Some(inbound) = inbound {
            let packets = self.packets.per_second(count(inbound.packets_received), at);
            sample.metric("packets_received_per_second", packets);
            let concealed = self
                .concealed
                .per_second(count(inbound.concealed_samples), at);
            sample.metric("concealed_samples_per_second", concealed);
            sample.metric("audio_level", Some(inbound.audio_level));
            sample.metric("jitter_ms", Some(inbound.jitter * 1000.0));
        }
        sample
    }
}

#[cfg(test)]
mod tests;
