//! In-memory rate limits: a token bucket per limit and client.
//!
//! Limits reset when the server restarts, which is acceptable: they exist to
//! stop floods and scripts, not to meter use.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

/// Buckets kept before idle ones are swept.
const SWEEP_AT: usize = 10_000;
/// Most buckets ever kept. Past it, clients without a bucket are refused
/// until a sweep makes room, so a flood cannot grow memory without bound.
const MAX_BUCKETS: usize = 100_000;
/// Sweeps happen at most this often, so a flood cannot make every request
/// scan the whole map.
const SWEEP_INTERVAL: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Limit {
    /// Challenge and session requests, per client address.
    SignIn,
    /// Realtime connections, per client address.
    Connect,
    /// Invitation landing pages, per client address. Generous, because
    /// friends behind one router often open an invitation together.
    Landing,
    /// Marking channels read, per member.
    Read,
    /// Sent messages, per member.
    Message,
    /// Added and removed reactions, per member.
    Reaction,
    /// Other changes (edits, deletions, channels, roles, invitations), per member.
    Change,
    /// Uploaded pictures, per member: each is decoded, which is costly.
    Upload,
    /// Uploaded attachments, per member: each is written to disk.
    Attachment,
    /// Downloaded attachments, per member, generous enough for previews
    /// while scrolling.
    Download,
    /// Pairing relay connections, per client address: 10 a minute, so the
    /// 40 bits of a slot cannot be searched (ADR 0030).
    Pairing,
    /// Posted sibling messages, per member: 60 a minute.
    Inbox,
    /// Guests asking to watch a link, per client address: 10 a minute
    /// (voice.md §8).
    Watch,
}

impl Limit {
    /// Burst size, and the time to earn back one request.
    const fn rule(self) -> (u32, Duration) {
        match self {
            Self::SignIn => (20, Duration::from_secs(3)),
            Self::Connect | Self::Pairing | Self::Watch => (10, Duration::from_secs(6)),
            Self::Landing | Self::Inbox => (60, Duration::from_secs(1)),
            Self::Read => (60, Duration::from_millis(250)),
            Self::Message => (10, Duration::from_secs(1)),
            Self::Reaction => (30, Duration::from_millis(500)),
            Self::Change => (30, Duration::from_secs(2)),
            Self::Upload => (5, Duration::from_secs(20)),
            Self::Attachment => (10, Duration::from_secs(5)),
            Self::Download => (80, Duration::from_millis(250)),
        }
    }
}

/// Who a limit applies to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Client {
    /// An IPv4 address, or the /64 network of an IPv6 one: a single client
    /// usually controls a whole /64.
    Address(IpAddr),
    Member(u64),
}

impl Client {
    pub fn address(address: IpAddr) -> Self {
        match address {
            IpAddr::V6(v6) if v6.to_ipv4_mapped().is_none() => {
                let network = u128::from(v6) & !u128::from(u64::MAX);
                Self::Address(IpAddr::V6(network.into()))
            }
            IpAddr::V6(v6) => Self::Address(IpAddr::V4(
                v6.to_ipv4_mapped().unwrap_or(Ipv4Addr::UNSPECIFIED),
            )),
            IpAddr::V4(_) => Self::Address(address),
        }
    }
}

#[derive(Debug, Default)]
pub struct Limiter {
    state: Mutex<State>,
}

#[derive(Debug, Default)]
struct State {
    buckets: HashMap<(Limit, Client), Bucket>,
    swept_at: Option<Instant>,
}

#[derive(Debug, Clone, Copy)]
struct Bucket {
    /// Requests available, in units of `1 / interval`.
    tokens: f64,
    updated: Instant,
}

impl Limiter {
    /// Takes one request from the client's bucket, or returns how long until
    /// one is available.
    ///
    /// # Errors
    /// Returns the wait when the client is over the limit.
    pub fn check(&self, limit: Limit, client: Client) -> Result<(), Duration> {
        self.check_at(limit, client, Instant::now())
    }

    fn check_at(&self, limit: Limit, client: Client, now: Instant) -> Result<(), Duration> {
        let (burst, interval) = limit.rule();
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        state.sweep(now);
        let buckets = &mut state.buckets;
        if buckets.len() >= MAX_BUCKETS && !buckets.contains_key(&(limit, client)) {
            return Err(interval);
        }
        let bucket = buckets.entry((limit, client)).or_insert(Bucket {
            tokens: f64::from(burst),
            updated: now,
        });
        bucket.refill(limit, now);
        if bucket.tokens >= 1.0 {
            bucket.tokens -= 1.0;
            Ok(())
        } else {
            Err(bucket.wait(limit, now))
        }
    }
}

impl State {
    /// Drops idle buckets once there are many, at most every [`SWEEP_INTERVAL`].
    fn sweep(&mut self, now: Instant) {
        let due = self
            .swept_at
            .is_none_or(|at| now.saturating_duration_since(at) >= SWEEP_INTERVAL);
        if self.buckets.len() >= SWEEP_AT && due {
            self.buckets
                .retain(|&(limit, _), bucket| !bucket.is_full(limit, now));
            self.swept_at = Some(now);
        }
    }
}

impl Bucket {
    fn refill(&mut self, limit: Limit, now: Instant) {
        let (burst, interval) = limit.rule();
        let earned =
            now.saturating_duration_since(self.updated).as_secs_f64() / interval.as_secs_f64();
        self.tokens = (self.tokens + earned).min(f64::from(burst));
        self.updated = now;
    }

    /// How long until the bucket holds one request. Floating-point rounding
    /// can leave the plain estimate a few nanoseconds short, so it is checked
    /// against [`Bucket::refill`]: waiting exactly this long always succeeds.
    fn wait(self, limit: Limit, now: Instant) -> Duration {
        let (_, interval) = limit.rule();
        let mut wait = interval.mul_f64(1.0 - self.tokens);
        loop {
            let mut later = self;
            later.refill(limit, now + wait);
            if later.tokens >= 1.0 {
                return wait;
            }
            wait += Duration::from_nanos(1);
        }
    }

    fn is_full(mut self, limit: Limit, now: Instant) -> bool {
        self.refill(limit, now);
        self.tokens >= f64::from(limit.rule().0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ANA: Client = Client::Member(1);

    #[test]
    fn a_burst_is_allowed_then_requests_are_paced() {
        let limiter = Limiter::default();
        let start = Instant::now();
        for _ in 0..10 {
            assert!(limiter.check_at(Limit::Message, ANA, start).is_ok());
        }
        let wait = limiter.check_at(Limit::Message, ANA, start).unwrap_err();
        assert_eq!(wait, Duration::from_secs(1));
        let later = start + Duration::from_secs(1);
        assert!(limiter.check_at(Limit::Message, ANA, later).is_ok());
        assert!(limiter.check_at(Limit::Message, ANA, later).is_err());
    }

    #[test]
    fn limits_and_clients_are_independent() {
        let limiter = Limiter::default();
        let now = Instant::now();
        for _ in 0..10 {
            limiter.check_at(Limit::Message, ANA, now).unwrap();
        }
        assert!(
            limiter
                .check_at(Limit::Message, Client::Member(2), now)
                .is_ok()
        );
        assert!(limiter.check_at(Limit::Reaction, ANA, now).is_ok());
    }

    #[test]
    fn idle_buckets_are_swept_when_there_are_many() {
        let limiter = Limiter::default();
        let now = Instant::now();
        for id in 0..SWEEP_AT as u64 {
            limiter
                .check_at(Limit::Message, Client::Member(id), now)
                .unwrap();
        }
        let later = now + Duration::from_secs(60);
        limiter.check_at(Limit::Message, ANA, later).unwrap();
        assert_eq!(limiter.state.lock().unwrap().buckets.len(), 1);
    }

    #[test]
    fn an_ipv6_network_shares_one_bucket() {
        let one = Client::address("2001:db8:1:2::1".parse().unwrap());
        let other = Client::address("2001:db8:1:2:ffff::9".parse().unwrap());
        let mapped = Client::address("::ffff:203.0.113.7".parse().unwrap());
        assert_eq!(one, other);
        assert_eq!(mapped, Client::Address("203.0.113.7".parse().unwrap()));
    }

    #[test]
    fn a_full_map_refuses_new_clients_but_serves_known_ones() {
        let limiter = Limiter::default();
        let now = Instant::now();
        for id in 0..MAX_BUCKETS as u64 {
            limiter
                .check_at(Limit::Message, Client::Member(id), now)
                .unwrap();
        }
        let stranger = Client::Member(u64::MAX);
        assert!(limiter.check_at(Limit::Message, stranger, now).is_err());
        assert!(
            limiter
                .check_at(Limit::Message, Client::Member(1), now)
                .is_ok()
        );
    }
}

#[cfg(test)]
mod properties;
