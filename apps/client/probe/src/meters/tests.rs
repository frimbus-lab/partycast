use proptest::prelude::*;

use super::*;

fn outbound(seconds: u32, fps: u32, bitrate: u32) -> OutboundVideo {
    let frames = u64::from(seconds) * u64::from(fps);
    OutboundVideo {
        frames_encoded: frames,
        frames_sent: frames,
        key_frames_encoded: 1,
        bytes_sent: u64::from(seconds) * u64::from(bitrate) / 8,
        total_encode_time: f64::from(seconds) * f64::from(fps) * 0.004,
        encoder_implementation: "OpenH264".into(),
        quality_limitation_reason: "none".into(),
        ..OutboundVideo::default()
    }
}

#[test]
fn the_first_second_has_names_but_no_rates() {
    let mut meter = ShareMeter::default();
    let sample = meter.sample(Some(&outbound(1, 60, 8_000_000)), None, 60, 1.0);
    assert!(!sample.metrics.contains_key("frames_encoded_per_second"));
    assert_eq!(sample.labels["encoder_implementation"], "OpenH264");
    assert_eq!(sample.labels["quality_limitation_reason"], "none");
}

#[test]
fn a_share_without_statistics_still_counts_captured_frames() {
    let mut meter = ShareMeter::default();
    meter.sample(None, None, 0, 0.0);
    let sample = meter.sample(None, None, 30, 1.0);
    assert_eq!(sample.metrics["frames_captured_per_second"], 30.0);
    assert!(sample.labels.is_empty());
}

proptest! {
    #[test]
    fn a_steady_share_reads_as_its_frame_rate_and_bitrate(
        fps in 1u32..240, bitrate in 100_000u32..100_000_000, seconds in 2u32..30,
    ) {
        let mut meter = ShareMeter::default();
        let mut last = Sample::default();
        for second in 1..=seconds {
            let captured = u64::from(second) * u64::from(fps);
            last = meter.sample(Some(&outbound(second, fps, bitrate)), None, captured, f64::from(second));
        }
        let near = |name: &str, expected: f64| (last.metrics[name] - expected).abs() <= expected * 1e-6 + 8.0;
        prop_assert!(near("frames_encoded_per_second", f64::from(fps)));
        prop_assert!(near("frames_captured_per_second", f64::from(fps)));
        prop_assert!(near("sent_bitrate_bps", f64::from(bitrate)));
        prop_assert!(near("encode_ms_per_frame", 4.0));
    }

    #[test]
    fn a_watched_stream_reads_as_its_decoded_rate(fps in 1u32..240, dropped in 0u32..10, seconds in 2u32..30) {
        let mut meter = VideoMeter::default();
        let mut last = Sample::default();
        for second in 1..=seconds {
            let inbound = InboundVideo {
                frames_decoded: u64::from(second * fps),
                frames_dropped: u64::from(second * dropped),
                jitter_buffer_delay: f64::from(second * fps) * 0.02,
                jitter_buffer_emitted_count: u64::from(second * fps),
                decoder_implementation: "FFmpeg".into(),
                ..InboundVideo::default()
            };
            let delivered = u64::from(second * fps);
            last = meter.sample(Some(&inbound), delivered, (1920, 1080), f64::from(second));
        }
        prop_assert!((last.metrics["frames_decoded_per_second"] - f64::from(fps)).abs() < 1e-6);
        prop_assert!((last.metrics["frames_delivered_per_second"] - f64::from(fps)).abs() < 1e-6);
        prop_assert!((last.metrics["frames_dropped_per_second"] - f64::from(dropped)).abs() < 1e-6);
        prop_assert!((last.metrics["jitter_buffer_ms_per_frame"] - 20.0).abs() < 1e-6);
        let total = last.metrics["frames_decoded_total"];
        prop_assert!(total.total_cmp(&f64::from(seconds * fps)).is_eq());
        prop_assert_eq!(&last.labels["decoder_implementation"], "FFmpeg");
    }

    #[test]
    fn voice_reads_as_its_packet_rate(packets in 1u32..100, seconds in 2u32..30) {
        let (mut microphone, mut heard) = (MicrophoneMeter::default(), HeardMeter::default());
        let (mut sent, mut received) = (Sample::default(), Sample::default());
        for second in 1..=seconds {
            let outbound = OutboundAudio { packets_sent: u64::from(second * packets), ..OutboundAudio::default() };
            let inbound = InboundAudio { packets_received: u64::from(second * packets), ..InboundAudio::default() };
            let level = AudioSource { audio_level: 0.5, ..AudioSource::default() };
            sent = microphone.sample(Some(&outbound), Some(&level), f64::from(second));
            received = heard.sample(Some(&inbound), f64::from(second));
        }
        prop_assert!((sent.metrics["packets_sent_per_second"] - f64::from(packets)).abs() < 1e-6);
        prop_assert!((received.metrics["packets_received_per_second"] - f64::from(packets)).abs() < 1e-6);
        prop_assert!(sent.metrics["audio_level"].total_cmp(&0.5).is_eq());
    }
}
