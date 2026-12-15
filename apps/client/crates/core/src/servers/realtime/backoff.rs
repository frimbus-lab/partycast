//! Delays between reconnect attempts: exponential and capped, with "full
//! jitter" (a uniform delay up to the ceiling), so clients that lost the same
//! server spread out instead of coming back in waves. A small floor keeps a
//! run of instant failures from spinning. The same numbers as the Electron
//! client's.

use std::time::Duration;

pub const BACKOFF_BASE: Duration = Duration::from_secs(1);
pub const BACKOFF_CAP: Duration = Duration::from_secs(30);
pub const BACKOFF_FLOOR: Duration = Duration::from_millis(250);

/// The delay before reconnect attempt `attempt` (0 is the first), given
/// `random` in `[0, 1)`; values outside it are clamped.
pub fn backoff_delay(attempt: u32, random: f64) -> Duration {
    let ceiling = BACKOFF_BASE
        .saturating_mul(1 << attempt.min(16))
        .min(BACKOFF_CAP);
    let random = if random.is_nan() {
        1.0
    } else {
        random.clamp(0.0, 1.0)
    };
    ceiling.mul_f64(random).max(BACKOFF_FLOOR)
}

/// A number in `[0, 1)` from the operating system's random source, or 1 if
/// it gives none, which waits the longest.
pub fn jitter() -> f64 {
    let mut bytes = [0_u8; 8];
    getrandom::fill(&mut bytes).map_or(1.0, |()| fraction(u64::from_le_bytes(bytes)))
}

/// The top 53 bits of `bits` as a number in `[0, 1)`, every value equally
/// likely.
#[expect(clippy::cast_precision_loss, reason = "53 bits fit an f64 exactly")]
fn fraction(bits: u64) -> f64 {
    (bits >> 11) as f64 / (1_u64 << 53) as f64
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    proptest! {
        #[test]
        fn a_delay_stays_within_its_bounds(attempt in any::<u32>(), random in 0.0..1.0_f64) {
            let delay = backoff_delay(attempt, random);
            prop_assert!(delay >= BACKOFF_FLOOR && delay <= BACKOFF_CAP);
        }

        #[test]
        fn a_later_attempt_never_waits_less(attempt in 0..40_u32, random in 0.0..1.0_f64) {
            prop_assert!(backoff_delay(attempt + 1, random) >= backoff_delay(attempt, random));
        }

        #[test]
        fn the_ceiling_doubles_until_the_cap(attempt in 0..10_u32) {
            let ceiling = backoff_delay(attempt, 1.0);
            let expected = BACKOFF_BASE.saturating_mul(1 << attempt).min(BACKOFF_CAP);
            prop_assert_eq!(ceiling, expected);
        }

        #[test]
        fn jitter_is_a_fraction(_round in 0..32_u8) {
            let random = jitter();
            prop_assert!((0.0..1.0).contains(&random));
        }
    }
}
