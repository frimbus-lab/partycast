use proptest::prelude::*;

use super::*;

#[test]
fn the_first_reading_has_no_rate() {
    let mut rate = Rate::default();
    assert_eq!(rate.per_second(10.0, 1.0), None);
    assert_eq!(rate.per_second(70.0, 2.0), Some(60.0));
}

#[test]
fn a_total_that_restarts_has_no_rate_once() {
    let mut rate = Rate::default();
    rate.per_second(500.0, 1.0);
    assert_eq!(rate.per_second(20.0, 2.0), None);
    assert_eq!(rate.per_second(80.0, 3.0), Some(60.0));
}

#[test]
fn a_denominator_that_does_not_grow_has_no_ratio() {
    let mut ratio = RatioOfChanges::default();
    ratio.of(1.0, 10.0);
    assert_eq!(ratio.of(2.0, 10.0), None);
    assert_eq!(ratio.of(3.0, 20.0), Some(0.1));
}

proptest! {
    #[test]
    fn a_steady_total_has_its_steady_rate(
        start in 0u32..1_000_000, step in 0u32..100_000, period in 1u32..10, readings in 2usize..20,
    ) {
        let mut rate = Rate::default();
        let mut seen = Vec::new();
        for reading in 0..readings {
            let reading = u32::try_from(reading).unwrap();
            let value = f64::from(start) + f64::from(step) * f64::from(reading);
            let at = f64::from(period) * f64::from(reading);
            seen.push(rate.per_second(value, at));
        }
        prop_assert_eq!(seen[0], None);
        let expected = f64::from(step) / f64::from(period);
        for got in &seen[1..] {
            let got = got.expect("a rate after the first reading");
            prop_assert!((got - expected).abs() < 1e-6, "{got} != {expected}");
        }
    }

    #[test]
    fn a_rate_is_never_negative(readings in prop::collection::vec((0.0..1e9f64, 0.0..1e4f64), 1..30)) {
        let mut rate = Rate::default();
        for (value, at) in readings {
            if let Some(got) = rate.per_second(value, at) {
                prop_assert!(got >= 0.0 && got.is_finite());
            }
        }
    }

    #[test]
    fn a_ratio_is_the_quotient_of_the_steps(
        num_step in 0u32..10_000, den_step in 1u32..10_000, readings in 2u32..20,
    ) {
        let mut ratio = RatioOfChanges::default();
        prop_assert_eq!(ratio.of(0.0, 0.0), None);
        for reading in 1..readings {
            let got = ratio.of(
                f64::from(num_step) * f64::from(reading),
                f64::from(den_step) * f64::from(reading),
            );
            let expected = f64::from(num_step) / f64::from(den_step);
            prop_assert!((got.unwrap() - expected).abs() < 1e-9);
        }
    }
}
