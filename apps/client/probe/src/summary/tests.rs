use proptest::prelude::*;

use super::*;

#[test]
fn nothing_to_summarize_is_no_summary() {
    assert_eq!(summarize(&[]), None);
    assert_eq!(summarize(&[f64::NAN, f64::INFINITY]), None);
}

#[test]
fn percentiles_interpolate_between_ranks() {
    let values: Vec<f64> = (0..=100).map(f64::from).collect();
    let summary = summarize(&values).unwrap();
    assert_eq!((summary.p5, summary.median, summary.p95), (5.0, 50.0, 95.0));
    let summary = summarize(&[10.0, 0.0]).unwrap();
    assert!((summary.median - 5.0).abs() < 1e-12);
    assert!((summary.p95 - 9.5).abs() < 1e-12);
}

fn values() -> impl Strategy<Value = Vec<f64>> {
    prop::collection::vec(-1e9..1e9f64, 1..200)
}

proptest! {
    #[test]
    fn percentiles_are_ordered_and_within_the_values(values in values()) {
        let summary = summarize(&values).unwrap();
        let min = values.iter().copied().fold(f64::INFINITY, f64::min);
        let max = values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        prop_assert_eq!(summary.count, values.len());
        prop_assert!(min <= summary.p5 && summary.p5 <= summary.median);
        prop_assert!(summary.median <= summary.p95 && summary.p95 <= max);
    }

    #[test]
    fn order_does_not_matter(mut values in values(), seed in any::<u64>()) {
        let before = summarize(&values);
        let len = values.len();
        values.rotate_left(usize::try_from(seed % len as u64).unwrap());
        values.reverse();
        prop_assert_eq!(summarize(&values), before);
    }

    #[test]
    fn the_median_of_an_odd_count_is_the_middle_value(mut values in values()) {
        if values.len() % 2 == 0 {
            values.pop();
        }
        prop_assume!(!values.is_empty());
        let median = summarize(&values).unwrap().median;
        let mut sorted = values.clone();
        sorted.sort_by(f64::total_cmp);
        prop_assert!(median.total_cmp(&sorted[sorted.len() / 2]).is_eq());
    }

    #[test]
    fn a_constant_run_summarizes_to_the_constant(value in -1e9..1e9f64, count in 1usize..100) {
        let summary = summarize(&vec![value; count]).unwrap();
        prop_assert_eq!((summary.p5, summary.median, summary.p95), (value, value, value));
    }

    #[test]
    fn values_that_are_not_finite_are_left_out(values in values(), junk in 0usize..5) {
        let mut mixed = values.clone();
        mixed.extend(std::iter::repeat_n(f64::NAN, junk));
        prop_assert_eq!(summarize(&mixed), summarize(&values));
    }
}
