use proptest::prelude::*;

use super::*;

/// Days since 1970-01-01 of a date, counted day by day from the calendar's
/// rules: the independent reckoning the conversion is checked against.
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let leap = |year: i64| (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let mut days = 0;
    for earlier in 1970..year {
        days += if leap(earlier) { 366 } else { 365 };
    }
    let lengths = [
        31,
        if leap(year) { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    days += lengths[..month as usize - 1].iter().sum::<i64>();
    days + i64::from(day) - 1
}

#[test]
fn known_moments() {
    assert_eq!(Utc::from_unix(0).rfc3339(), "1970-01-01T00:00:00Z");
    assert_eq!(
        Utc::from_unix(951_782_400).rfc3339(),
        "2000-02-29T00:00:00Z"
    );
    assert_eq!(Utc::from_unix(1_797_368_462).compact(), "20261215T210102Z");
}

proptest! {
    #[test]
    fn dates_agree_with_counting_days(seconds in 0u64..8_000_000_000) {
        let utc = Utc::from_unix(seconds);
        let days = days_from_civil(utc.year, utc.month, utc.day);
        let rebuilt = days * 86_400
            + i64::from(utc.hour) * 3600 + i64::from(utc.minute) * 60 + i64::from(utc.second);
        prop_assert_eq!(rebuilt, i64::try_from(seconds).unwrap());
        prop_assert!((1..=12).contains(&utc.month) && (1..=31).contains(&utc.day));
    }

    #[test]
    fn compact_names_sort_as_time_does(a in 0u64..8_000_000_000, b in 0u64..8_000_000_000) {
        let (first, second) = (Utc::from_unix(a).compact(), Utc::from_unix(b).compact());
        prop_assert_eq!(first.cmp(&second), a.cmp(&b));
    }
}
