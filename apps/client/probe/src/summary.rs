//! The median and the 5th and 95th percentiles of a run's per-second samples.

use serde::Serialize;

/// How a metric was spread over a run.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Summary {
    /// How many seconds had a value.
    pub count: usize,
    pub p5: f64,
    pub median: f64,
    pub p95: f64,
}

/// Summarizes `values`, ignoring any that are not finite. `None` when no value
/// is left.
pub fn summarize(values: &[f64]) -> Option<Summary> {
    let mut sorted: Vec<f64> = values
        .iter()
        .copied()
        .filter(|value| value.is_finite())
        .collect();
    if sorted.is_empty() {
        return None;
    }
    sorted.sort_by(f64::total_cmp);
    Some(Summary {
        count: sorted.len(),
        p5: percentile(&sorted, 5.0),
        median: percentile(&sorted, 50.0),
        p95: percentile(&sorted, 95.0),
    })
}

/// The `p`th percentile (0 to 100) of sorted, non-empty `sorted`, interpolated
/// linearly between the two nearest ranks, as spreadsheets and `NumPy` do by
/// default.
fn percentile(sorted: &[f64], p: f64) -> f64 {
    let last = sorted.len() - 1;
    #[expect(
        clippy::cast_precision_loss,
        reason = "a run has far fewer than 2^52 samples"
    )]
    let rank = p / 100.0 * last as f64;
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "rank is between 0 and last, both small and not negative"
    )]
    let below = rank.floor() as usize;
    let above = (below + 1).min(last);
    #[expect(clippy::cast_precision_loss, reason = "as above")]
    let fraction = rank - below as f64;
    sorted[below] + (sorted[above] - sorted[below]) * fraction
}

#[cfg(test)]
mod tests;
