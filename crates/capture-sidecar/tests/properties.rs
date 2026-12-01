//! Properties of the framing (docs/spec/capture.md) and of the pump loop, with a fake
//! capture: frames round-trip, truncated frames wait, oversized ones fail from their
//! header, and audio leaves in bounded frames whose positions follow on.

use std::io::{self, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use partycast_capture::failure::Failure;
use partycast_capture::frame::{
    BLOCK_ALIGN, FLAG_DISCONTINUITY, Frame, FrameError, HEADER_LEN, MAX_PAYLOAD, MAX_PCM, decode,
};
use partycast_capture::pump::{Capture, Ended, Packet, pump};
use proptest::prelude::*;

fn failure() -> impl Strategy<Value = Failure> {
    proptest::sample::select(Failure::all().to_vec())
}

fn pcm(max_blocks: usize) -> impl Strategy<Value = Vec<u8>> {
    (0..=max_blocks)
        .prop_flat_map(|blocks| proptest::collection::vec(any::<u8>(), blocks * BLOCK_ALIGN))
}

fn frame() -> impl Strategy<Value = Frame> {
    prop_oneof![
        (any::<u32>(), any::<u16>(), any::<u16>(), any::<u32>()).prop_map(
            |(sample_rate, channels, format, pid)| Frame::Hello {
                sample_rate,
                channels,
                format,
                pid
            }
        ),
        (any::<u64>(), any::<u32>(), pcm(MAX_PCM / BLOCK_ALIGN)).prop_map(
            |(position, flags, pcm)| Frame::Audio {
                position,
                flags,
                pcm
            }
        ),
        Just(Frame::Heartbeat),
        failure().prop_map(Frame::Failure),
    ]
}

proptest! {
    #[test]
    fn frames_round_trip(frame in frame()) {
        let bytes = frame.encode();
        prop_assert!(bytes.len() <= HEADER_LEN + MAX_PAYLOAD);
        prop_assert_eq!(decode(&bytes), Ok(Some((frame, bytes.len()))));
    }

    #[test]
    fn a_stream_decodes_frame_by_frame(frames in proptest::collection::vec(frame(), 1..6)) {
        let stream: Vec<u8> = frames.iter().flat_map(Frame::encode).collect();
        let mut rest = stream.as_slice();
        let mut read = Vec::new();
        while let Some((frame, used)) = decode(rest).expect("valid") {
            read.push(frame);
            rest = &rest[used..];
        }
        prop_assert!(rest.is_empty());
        prop_assert_eq!(read, frames);
    }

    #[test]
    fn a_truncated_frame_waits_for_the_rest(frame in frame(), cut in any::<prop::sample::Index>()) {
        let bytes = frame.encode();
        let cut = cut.index(bytes.len());
        prop_assert_eq!(decode(&bytes[..cut]), Ok(None));
    }

    #[test]
    fn an_oversized_header_fails_at_once(length in (u32::try_from(MAX_PAYLOAD).expect("small") + 1)..=u32::MAX, kind in 1_u8..=4) {
        let mut header = vec![b'P', b'C', 1, kind];
        header.extend_from_slice(&length.to_le_bytes());
        prop_assert_eq!(decode(&header), Err(FrameError::TooLong(usize::try_from(length).expect("32 bits fit"))));
    }

    #[test]
    fn arbitrary_bytes_never_panic(bytes in proptest::collection::vec(any::<u8>(), 0..64)) {
        let _ = decode(&bytes);
    }

    #[test]
    fn packets_leave_in_bounded_frames_that_follow_on(blocks in 0_usize..40_000, position in 0_u64..1 << 40) {
        let packet = Packet { position, flags: FLAG_DISCONTINUITY, pcm: vec![7; blocks * BLOCK_ALIGN] };
        let frames = run_with(vec![Ok(Some(packet))]).1;
        let mut expected = position;
        let mut total = 0;
        for (index, frame) in frames.iter().enumerate() {
            let Frame::Audio { position, flags, pcm } = frame else { panic!("{frame:?}") };
            prop_assert!(pcm.len() <= MAX_PCM);
            prop_assert_eq!(*position, expected);
            prop_assert_eq!(*flags, if index == 0 { FLAG_DISCONTINUITY } else { 0 });
            expected += (pcm.len() / BLOCK_ALIGN) as u64;
            total += pcm.len();
        }
        prop_assert_eq!(total, blocks * BLOCK_ALIGN);
    }
}

/// A capture that plays back a script, then asks the pump to stop.
struct Scripted<'a> {
    steps: std::vec::IntoIter<Result<Option<Packet>, Failure>>,
    stop: &'a AtomicBool,
}

impl Capture for Scripted<'_> {
    fn next(&mut self, _timeout: Duration) -> Result<Option<Packet>, Failure> {
        self.steps.next().unwrap_or_else(|| {
            self.stop.store(true, Ordering::Relaxed);
            Ok(None)
        })
    }
}

/// Pumps a script with a clock that moves 300 ms each time it is read.
fn run_with(steps: Vec<Result<Option<Packet>, Failure>>) -> (Result<Ended, Failure>, Vec<Frame>) {
    let stop = AtomicBool::new(false);
    let mut capture = Scripted {
        steps: steps.into_iter(),
        stop: &stop,
    };
    let mut out = Vec::new();
    let start = Instant::now();
    let ticks = std::cell::Cell::new(0_u32);
    let now = || {
        ticks.set(ticks.get() + 1);
        start + Duration::from_millis(300) * ticks.get()
    };
    let ended = pump(&mut capture, &mut out, &stop, now);
    (ended, frames_of(&out))
}

fn frames_of(mut bytes: &[u8]) -> Vec<Frame> {
    let mut frames = Vec::new();
    while let Some((frame, used)) = decode(bytes).expect("valid output") {
        frames.push(frame);
        bytes = &bytes[used..];
    }
    assert_eq!(bytes, [0_u8; 0]);
    frames
}

#[test]
fn quiet_captures_send_heartbeats_now_and_then() {
    let (ended, frames) = run_with(vec![Ok(None), Ok(None), Ok(None), Ok(None)]);
    assert_eq!(ended, Ok(Ended::Stopped));
    // Each idle read is 300 ms after the last send: every other one sends a heartbeat.
    assert_eq!(frames, vec![Frame::Heartbeat, Frame::Heartbeat]);
}

#[test]
fn a_failure_is_reported_last() {
    let packet = Packet {
        position: 0,
        flags: 0,
        pcm: vec![1; 8],
    };
    let (ended, frames) = run_with(vec![Ok(Some(packet)), Err(Failure::TargetExited), Ok(None)]);
    assert_eq!(ended, Err(Failure::TargetExited));
    assert_eq!(frames.last(), Some(&Frame::Failure(Failure::TargetExited)));
    assert_eq!(frames.len(), 2);
}

/// A reader that went away.
struct Gone;

impl Write for Gone {
    fn write(&mut self, _bytes: &[u8]) -> io::Result<usize> {
        Err(io::ErrorKind::BrokenPipe.into())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[test]
fn stops_when_nobody_reads() {
    let stop = AtomicBool::new(false);
    let packet = Packet {
        position: 0,
        flags: 0,
        pcm: vec![1; 8],
    };
    let mut capture = Scripted {
        steps: vec![Ok(Some(packet))].into_iter(),
        stop: &stop,
    };
    assert_eq!(
        pump(&mut capture, &mut Gone, &stop, Instant::now),
        Ok(Ended::ReaderGone)
    );
    let mut failing = Scripted {
        steps: vec![Err(Failure::StreamFailed)].into_iter(),
        stop: &stop,
    };
    assert_eq!(
        pump(&mut failing, &mut Gone, &stop, Instant::now),
        Err(Failure::StreamFailed)
    );
}

#[test]
fn failure_codes_are_stable() {
    for failure in Failure::all() {
        assert_eq!(Failure::from_code(failure.code()), Some(failure));
        assert_ne!(failure.to_string(), "");
    }
    assert_eq!(Failure::from_code(0), None);
    assert_eq!(Failure::BadArguments.exit_code(), 2);
    assert_eq!(Failure::TargetExited.exit_code(), 1);
}
