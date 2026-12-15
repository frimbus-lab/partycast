//! The report `--bench-scroll` writes: how smoothly the demo list scrolled from one
//! end to the other on the computer it ran on. The app measures; this turns the
//! measurements into the report, so the arithmetic is tested without a window.

use std::time::Duration;

use serde::Serialize;

/// The report, as written to `chat-bench-<UTC time>.json`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Report {
    pub messages: usize,
    pub frames: usize,
    /// From the start of the process to the first frame drawn, in milliseconds.
    pub first_frame_ms: f64,
    pub median_frame_ms: f64,
    pub p95_frame_ms: f64,
    pub slowest_frame_ms: f64,
}

impl Report {
    /// The report for a scroll of `messages` messages whose frames were drawn at
    /// `frames` (times since the process started, in order), the first of them the
    /// first frame of the window.
    pub fn new(messages: usize, first_frame: Duration, frames: &[Duration]) -> Self {
        let mut intervals: Vec<Duration> = frames
            .windows(2)
            .map(|pair| pair[1].saturating_sub(pair[0]))
            .collect();
        intervals.sort_unstable();
        Self {
            messages,
            frames: frames.len(),
            first_frame_ms: milliseconds(first_frame),
            median_frame_ms: milliseconds(percentile(&intervals, 50)),
            p95_frame_ms: milliseconds(percentile(&intervals, 95)),
            slowest_frame_ms: milliseconds(intervals.last().copied().unwrap_or_default()),
        }
    }
}

/// The nearest-rank percentile of sorted `values`; zero for none.
fn percentile(sorted: &[Duration], percent: usize) -> Duration {
    if sorted.is_empty() {
        return Duration::ZERO;
    }
    let rank = (sorted.len() * percent).div_ceil(100).max(1);
    sorted[rank - 1]
}

fn milliseconds(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1000.0
}

/// The report's file name for a run that ended at `unix_seconds`, in UTC.
pub fn file_name(unix_seconds: i64) -> String {
    let stamp = jiff::Timestamp::from_second(unix_seconds).map_or_else(
        |_| unix_seconds.to_string(),
        |at| at.strftime("%Y%m%dT%H%M%SZ").to_string(),
    );
    format!("chat-bench-{stamp}.json")
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use proptest::prelude::*;

    use super::{Report, file_name, percentile};

    fn ms(values: &[u64]) -> Vec<Duration> {
        values
            .iter()
            .map(|value| Duration::from_millis(*value))
            .collect()
    }

    #[test]
    fn intervals_between_frames_are_measured() {
        let report = Report::new(10, Duration::from_millis(250), &ms(&[250, 266, 282, 330]));
        assert_eq!(report.frames, 4);
        assert!((report.first_frame_ms - 250.0).abs() < 1e-9);
        assert!((report.median_frame_ms - 16.0).abs() < 1e-9);
        assert!((report.p95_frame_ms - 48.0).abs() < 1e-9);
        assert!((report.slowest_frame_ms - 48.0).abs() < 1e-9);
    }

    #[test]
    fn the_file_is_named_after_the_utc_time() {
        assert_eq!(file_name(1_767_225_600), "chat-bench-20260101T000000Z.json");
    }

    proptest! {
        #[test]
        fn a_percentile_is_one_of_the_values_and_grows_with_the_percent(
            mut values in prop::collection::vec(0u64..10_000, 1..200),
        ) {
            values.sort_unstable();
            let sorted = ms(&values);
            let median = percentile(&sorted, 50);
            let p95 = percentile(&sorted, 95);
            prop_assert!(sorted.contains(&median));
            prop_assert!(median <= p95 && p95 <= *sorted.last().unwrap());
        }
    }
}
