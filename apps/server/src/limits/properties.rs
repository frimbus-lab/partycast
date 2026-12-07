//! Bucket maths over generated request timings.

use proptest::prelude::*;

use super::*;

const ANA: Client = Client::Member(1);

fn limit() -> impl Strategy<Value = Limit> {
    use Limit::{Change, Connect, Landing, Message, Reaction, Read, SignIn, Watch};
    prop::sample::select(vec![
        SignIn, Connect, Landing, Read, Message, Reaction, Change, Watch,
    ])
}

/// Takes requests until one is refused, and returns its wait.
fn drain(limiter: &Limiter, limit: Limit, now: Instant) -> Duration {
    loop {
        if let Err(wait) = limiter.check_at(limit, ANA, now) {
            return wait;
        }
    }
}

/// The case that found the rounding bug: the plain estimate of the wait was
/// a few nanoseconds short, so retrying on time was refused.
#[test]
fn waiting_exactly_the_returned_time_is_enough_despite_rounding() {
    let (limiter, start) = (Limiter::default(), Instant::now());
    drain(&limiter, Limit::SignIn, start);
    let now = start + Duration::from_secs(3).mul_f64(0.132_010_150_414_043_43);
    let wait = drain(&limiter, Limit::SignIn, now);
    assert!(limiter.check_at(Limit::SignIn, ANA, now + wait).is_ok());
}

proptest! {
    #[test]
    fn grants_never_exceed_the_burst_plus_what_time_earns(
        limit in limit(),
        gaps in prop::collection::vec(0..2_000_u64, 1..300),
    ) {
        let (limiter, start) = (Limiter::default(), Instant::now());
        let (mut now, mut granted) = (start, 0_u32);
        for gap in gaps {
            now += Duration::from_millis(gap);
            granted += u32::from(limiter.check_at(limit, ANA, now).is_ok());
        }
        let (burst, interval) = limit.rule();
        let earned = now.duration_since(start).as_secs_f64() / interval.as_secs_f64();
        prop_assert!(f64::from(granted) <= f64::from(burst) + earned + 1e-9);
    }

    #[test]
    fn waiting_as_told_is_enough(
        limit in limit(),
        elapsed in 0.0..1.0_f64,
    ) {
        let (limiter, start) = (Limiter::default(), Instant::now());
        drain(&limiter, limit, start);
        let (_, interval) = limit.rule();
        let now = start + interval.mul_f64(elapsed);
        let wait = drain(&limiter, limit, now);
        prop_assert!(wait > Duration::ZERO && wait <= interval);
        prop_assert!(limiter.check_at(limit, ANA, now + wait).is_ok());
    }

    #[test]
    fn an_idle_client_gets_exactly_one_burst(
        limit in limit(),
        idle in 1.0..100.0_f64,
    ) {
        let (limiter, start) = (Limiter::default(), Instant::now());
        drain(&limiter, limit, start);
        let (burst, interval) = limit.rule();
        let later = start + interval.mul_f64(f64::from(burst) * idle);
        for _ in 0..burst {
            prop_assert!(limiter.check_at(limit, ANA, later).is_ok());
        }
        prop_assert!(limiter.check_at(limit, ANA, later).is_err());
    }

    #[test]
    fn an_ipv6_client_is_its_slash_64(network in any::<u64>(), one in any::<u64>(), other in any::<u64>()) {
        let address = |host: u64| IpAddr::from((u128::from(network) << 64 | u128::from(host)).to_be_bytes());
        prop_assume!(address(0).to_canonical().is_ipv6());
        prop_assert_eq!(Client::address(address(one)), Client::address(address(other)));
    }

    #[test]
    fn an_ipv4_mapped_client_is_its_ipv4_address(v4 in any::<std::net::Ipv4Addr>()) {
        let mapped = IpAddr::V6(v4.to_ipv6_mapped());
        prop_assert_eq!(Client::address(mapped), Client::address(IpAddr::V4(v4)));
    }
}
