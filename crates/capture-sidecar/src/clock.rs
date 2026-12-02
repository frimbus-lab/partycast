//! The position of each packet on the capture's sample clock. Windows delivers no
//! packets while the application is silent, so counting samples alone would pull later
//! sound earlier; each packet's capture time, from the performance counter in 100 ns
//! units, moves the position past such a gap, and the app plays it as silence.

use crate::frame::SAMPLE_RATE;

/// 100 ns units in a second, the unit of the capture times Windows reports.
const TICKS_PER_SECOND: u64 = 10_000_000;
/// Gaps shorter than this (20 ms) are timing jitter, not silence.
pub const MIN_GAP_FRAMES: u64 = SAMPLE_RATE as u64 / 50;

/// Places packets on the sample clock.
#[derive(Debug, Default, Clone)]
pub struct SampleClock {
    /// Where the next packet starts if it follows on.
    position: u64,
    /// When the next packet would be captured if it followed on, in 100 ns ticks.
    next_tick: Option<u64>,
}

impl SampleClock {
    /// Where a packet of `frames` sample frames, captured at `tick` if known, starts.
    pub fn place(&mut self, frames: u32, tick: Option<u64>) -> u64 {
        let gap = match (self.next_tick, tick) {
            (Some(expected), Some(actual)) if actual > expected => {
                (actual - expected) * u64::from(SAMPLE_RATE) / TICKS_PER_SECOND
            }
            _ => 0,
        };
        let start = if gap >= MIN_GAP_FRAMES {
            self.position + gap
        } else {
            self.position
        };
        self.position = start + u64::from(frames);
        self.next_tick =
            tick.map(|tick| tick + u64::from(frames) * TICKS_PER_SECOND / u64::from(SAMPLE_RATE));
        start
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 10 ms of samples, and of ticks.
    const PACKET: u32 = 480;
    const PACKET_TICKS: u64 = 100_000;

    #[test]
    fn packets_that_follow_on_count_up() {
        let mut clock = SampleClock::default();
        assert_eq!(clock.place(PACKET, Some(1_000)), 0);
        assert_eq!(clock.place(PACKET, Some(1_000 + PACKET_TICKS)), 480);
        // A little late is jitter.
        assert_eq!(
            clock.place(PACKET, Some(1_000 + 2 * PACKET_TICKS + 50_000)),
            960
        );
    }

    #[test]
    fn a_silent_stretch_moves_the_position_on() {
        let mut clock = SampleClock::default();
        clock.place(PACKET, Some(0));
        // Half a second without packets: 24,000 frames of silence.
        assert_eq!(
            clock.place(PACKET, Some(PACKET_TICKS + 5_000_000)),
            480 + 24_000
        );
    }

    #[test]
    fn without_capture_times_it_only_counts() {
        let mut clock = SampleClock::default();
        clock.place(PACKET, None);
        assert_eq!(clock.place(PACKET, Some(99_999_999)), 480);
        // Early packets never move it back.
        assert_eq!(clock.place(PACKET, Some(0)), 960);
    }
}
