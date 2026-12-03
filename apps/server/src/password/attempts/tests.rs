use std::net::IpAddr;

use super::*;

fn address(text: &str) -> Client {
    Client::address(text.parse::<IpAddr>().unwrap())
}

fn attempts(limits: &Attempts, client: Client, at: Instant, count: usize) {
    for _ in 0..count {
        limits.record_at(client, at);
    }
}

#[test]
fn five_attempts_in_fifteen_minutes_make_the_address_wait() {
    let limits = Attempts::default();
    let ana = address("203.0.113.7");
    let start = Instant::now();
    for minute in 0..5 {
        let at = start + Duration::from_mins(minute);
        assert_eq!(limits.check_at(ana, at), Ok(()));
        limits.record_at(ana, at);
    }
    let now = start + Duration::from_mins(5);
    assert_eq!(limits.check_at(ana, now), Err(Duration::from_mins(10)));
    // The first attempt leaves the window at minute 15.
    assert_eq!(limits.check_at(ana, start + WINDOW), Ok(()));
}

#[test]
fn addresses_are_counted_apart() {
    let limits = Attempts::default();
    let now = Instant::now();
    attempts(&limits, address("203.0.113.7"), now, PER_WINDOW);
    assert!(limits.check_at(address("203.0.113.7"), now).is_err());
    assert_eq!(limits.check_at(address("198.51.100.1"), now), Ok(()));
}

#[test]
fn twenty_in_a_day_lock_the_address_out_for_a_day() {
    let limits = Attempts::default();
    let ana = address("2001:db8::1");
    let start = Instant::now();
    for round in 0..4 {
        let at = start + WINDOW * round;
        assert_eq!(limits.check_at(ana, at), Ok(()), "round {round}");
        attempts(&limits, ana, at, PER_WINDOW);
    }
    let locked = start + WINDOW * 3;
    let after_window = locked + WINDOW;
    assert_eq!(
        limits.check_at(ana, after_window),
        Err(Duration::from_mins(24 * 60 - 15))
    );
    assert!(
        limits
            .check_at(ana, locked + Duration::from_secs(DAY.as_secs() - 1))
            .is_err()
    );
    assert_eq!(limits.check_at(ana, locked + DAY), Ok(()));
    // The lockout cleared the count: five more are allowed.
    attempts(&limits, ana, locked + DAY, PER_WINDOW - 1);
    assert_eq!(limits.check_at(ana, locked + DAY), Ok(()));
}

#[test]
fn attempts_older_than_a_day_are_forgotten() {
    let limits = Attempts::default();
    let ana = address("203.0.113.7");
    let start = Instant::now();
    attempts(&limits, ana, start, PER_WINDOW - 1);
    let later = start + DAY;
    attempts(&limits, ana, later, PER_WINDOW - 1);
    assert_eq!(limits.check_at(ana, later), Ok(()));
}

#[test]
fn a_full_table_refuses_new_addresses_until_records_expire() {
    let limits = Attempts::default();
    let now = Instant::now();
    for id in 0..MAX_CLIENTS as u64 {
        limits.record_at(Client::Member(id), now);
    }
    let stranger = address("203.0.113.7");
    assert_eq!(limits.check_at(stranger, now), Err(WINDOW));
    assert_eq!(limits.check_at(Client::Member(1), now), Ok(()));
    assert_eq!(limits.check_at(stranger, now + DAY), Ok(()));
    assert_eq!(limits.records.lock().unwrap().len(), 0);
}

#[test]
fn taking_an_attempt_checks_and_counts_it() {
    let limits = Attempts::default();
    let ana = address("203.0.113.7");
    for _ in 0..PER_WINDOW {
        assert_eq!(limits.take(ana), Ok(()));
    }
    assert!(limits.take(ana).is_err());
    assert_eq!(limits.records.lock().unwrap()[&ana].at.len(), PER_WINDOW);
}
