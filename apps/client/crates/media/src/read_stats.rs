//! Reads the SDK's statistics reports into the plain structs of [`crate::stats`].
//!
//! The SDK parses libwebrtc's reports into typed structs with every field
//! defaulted, so a field libwebrtc leaves out reads as zero or empty here too.

use livekit::webrtc::stats::{
    InboundRtpStats, OutboundRtpStats, QualityLimitationReason, RtcStats,
};

use crate::stats::{
    AudioSource, InboundAudio, InboundVideo, OutboundAudio, OutboundVideo, VideoSource,
};

/// The `outbound-rtp` report of the video stream that has encoded the most
/// frames: with one layer, the only one.
pub fn outbound_video(reports: &[RtcStats]) -> Option<OutboundVideo> {
    reports
        .iter()
        .filter_map(|report| match report {
            RtcStats::OutboundRtp(stats) if stats.stream.kind == "video" => Some(stats),
            _ => None,
        })
        .max_by_key(|stats| stats.outbound.frames_encoded)
        .map(|stats| to_outbound_video(stats, reports))
}

fn to_outbound_video(stats: &OutboundRtpStats, reports: &[RtcStats]) -> OutboundVideo {
    OutboundVideo {
        frames_encoded: u64::from(stats.outbound.frames_encoded),
        key_frames_encoded: u64::from(stats.outbound.key_frames_encoded),
        frames_sent: u64::from(stats.outbound.frames_sent),
        bytes_sent: stats.sent.bytes_sent,
        frame_width: stats.outbound.frame_width,
        frame_height: stats.outbound.frame_height,
        frames_per_second: stats.outbound.frames_per_second,
        target_bitrate: stats.outbound.target_bitrate,
        total_encode_time: stats.outbound.total_encode_time,
        encoder_implementation: stats.outbound.encoder_implementation.clone(),
        power_efficient_encoder: stats.outbound.power_efficient_encoder,
        quality_limitation_reason: limitation(stats.outbound.quality_limitation_reason).into(),
        codec: codec(reports, &stats.stream.codec_id),
    }
}

/// The `media-source` report of a video track.
pub fn video_source(reports: &[RtcStats]) -> Option<VideoSource> {
    reports.iter().find_map(|report| match report {
        RtcStats::MediaSource(stats) if stats.source.kind == "video" => Some(VideoSource {
            frames: u64::from(stats.video.frames),
            frames_per_second: stats.video.frames_per_second,
            width: stats.video.width,
            height: stats.video.height,
        }),
        _ => None,
    })
}

/// The `inbound-rtp` report of a video stream.
pub fn inbound_video(reports: &[RtcStats]) -> Option<InboundVideo> {
    reports.iter().find_map(|report| match report {
        RtcStats::InboundRtp(stats) if stats.stream.kind == "video" => {
            Some(to_inbound_video(stats, reports))
        }
        _ => None,
    })
}

fn to_inbound_video(stats: &InboundRtpStats, reports: &[RtcStats]) -> InboundVideo {
    InboundVideo {
        frames_received: stats.inbound.frames_received,
        frames_decoded: u64::from(stats.inbound.frames_decoded),
        key_frames_decoded: u64::from(stats.inbound.key_frames_decoded),
        frames_dropped: u64::from(stats.inbound.frames_dropped),
        bytes_received: stats.inbound.bytes_received,
        packets_lost: stats.received.packets_lost,
        frame_width: stats.inbound.frame_width,
        frame_height: stats.inbound.frame_height,
        frames_per_second: stats.inbound.frames_per_second,
        total_decode_time: stats.inbound.total_decode_time,
        jitter_buffer_delay: stats.inbound.jitter_buffer_delay,
        jitter_buffer_emitted_count: stats.inbound.jitter_buffer_emitted_count,
        freeze_count: u64::from(stats.inbound.freeze_count),
        decoder_implementation: stats.inbound.decoder_implementation.clone(),
        power_efficient_decoder: stats.inbound.power_efficient_decoder,
        codec: codec(reports, &stats.stream.codec_id),
    }
}

/// The `outbound-rtp` report of an audio stream.
pub fn outbound_audio(reports: &[RtcStats]) -> Option<OutboundAudio> {
    reports.iter().find_map(|report| match report {
        RtcStats::OutboundRtp(stats) if stats.stream.kind == "audio" => Some(OutboundAudio {
            packets_sent: stats.sent.packets_sent,
            bytes_sent: stats.sent.bytes_sent,
            codec: codec(reports, &stats.stream.codec_id),
        }),
        _ => None,
    })
}

/// The `media-source` report of an audio track.
pub fn audio_source(reports: &[RtcStats]) -> Option<AudioSource> {
    reports.iter().find_map(|report| match report {
        RtcStats::MediaSource(stats) if stats.source.kind == "audio" => Some(AudioSource {
            audio_level: stats.audio.audio_level,
            total_samples_duration: stats.audio.total_samples_duration,
        }),
        _ => None,
    })
}

/// The `inbound-rtp` report of an audio stream.
pub fn inbound_audio(reports: &[RtcStats]) -> Option<InboundAudio> {
    reports.iter().find_map(|report| match report {
        RtcStats::InboundRtp(stats) if stats.stream.kind == "audio" => Some(InboundAudio {
            packets_received: stats.received.packets_received,
            packets_lost: stats.received.packets_lost,
            bytes_received: stats.inbound.bytes_received,
            audio_level: stats.inbound.audio_level,
            total_samples_received: stats.inbound.total_samples_received,
            concealed_samples: stats.inbound.concealed_samples,
            jitter: stats.received.jitter,
        }),
        _ => None,
    })
}

/// The MIME type of the `codec` report `id` names, or nothing.
fn codec(reports: &[RtcStats], id: &str) -> String {
    reports
        .iter()
        .find_map(|report| match report {
            RtcStats::Codec(stats) if stats.rtc.id == id => Some(stats.codec.mime_type.clone()),
            _ => None,
        })
        .unwrap_or_default()
}

const fn limitation(reason: QualityLimitationReason) -> &'static str {
    match reason {
        QualityLimitationReason::None => "none",
        QualityLimitationReason::Cpu => "cpu",
        QualityLimitationReason::Bandwidth => "bandwidth",
        QualityLimitationReason::Other => "other",
    }
}
