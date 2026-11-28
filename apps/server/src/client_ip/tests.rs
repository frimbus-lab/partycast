use std::net::IpAddr;

use axum::http::{HeaderMap, HeaderName, HeaderValue};
use proptest::prelude::*;

use super::ranges::{CLOUDFLARE, LOOPBACK, PRIVATE};
use super::{AddressSet, ClientIpPolicy, X_FORWARDED_FOR};

const CF_CONNECTING_IP: HeaderName = HeaderName::from_static("cf-connecting-ip");
/// A Cloudflare edge address, as Coolify's Traefik sees it.
const EDGE: &str = "104.16.0.1";
/// The reverse proxy on the Docker network.
const PROXY: &str = "10.0.1.5";
/// Someone who reaches the reverse proxy directly, bypassing the CDN.
const ATTACKER: &str = "203.0.113.9";

fn ip(text: &str) -> IpAddr {
    text.parse().unwrap()
}

fn set(text: &str) -> AddressSet {
    text.parse().unwrap()
}

/// `X-Forwarded-For` as the trusted proxies deliver it.
fn policy() -> ClientIpPolicy {
    ClientIpPolicy {
        header: Some(X_FORWARDED_FOR),
        proxies: AddressSet::private(),
        sources: None,
    }
}

/// `CF-Connecting-IP`, believed only from Cloudflare's edge.
fn behind_cloudflare() -> ClientIpPolicy {
    ClientIpPolicy {
        header: Some(CF_CONNECTING_IP),
        sources: Some(AddressSet::cloudflare()),
        ..policy()
    }
}

fn headers(pairs: &[(&HeaderName, &str)]) -> HeaderMap {
    let mut map = HeaderMap::new();
    for (name, value) in pairs {
        map.append(*name, HeaderValue::from_str(value).unwrap());
    }
    map
}

fn forwarded(chain: &str) -> HeaderMap {
    headers(&[(&X_FORWARDED_FOR, chain)])
}

#[test]
fn without_a_header_the_connection_is_the_client() {
    let forged = forwarded("198.51.100.2");
    let policy = ClientIpPolicy {
        header: None,
        ..policy()
    };
    assert_eq!(policy.resolve(ip(PROXY), &forged), ip(PROXY));
}

#[test]
fn a_direct_client_cannot_name_another_address() {
    let forged = headers(&[
        (&X_FORWARDED_FOR, "198.51.100.2"),
        (&CF_CONNECTING_IP, "198.51.100.3"),
    ]);
    assert_eq!(policy().resolve(ip(ATTACKER), &forged), ip(ATTACKER));
    assert_eq!(
        behind_cloudflare().resolve(ip(ATTACKER), &forged),
        ip(ATTACKER)
    );
}

#[test]
fn a_trusted_proxy_names_the_address_it_saw() {
    let chain = forwarded("198.51.100.2");
    assert_eq!(policy().resolve(ip(PROXY), &chain), ip("198.51.100.2"));
    assert_eq!(
        policy().resolve(ip("127.0.0.1"), &chain),
        ip("198.51.100.2")
    );
}

#[test]
fn forged_addresses_before_the_proxied_one_are_ignored() {
    let chain = forwarded(&format!("198.51.100.2, 10.9.9.9, {ATTACKER}"));
    assert_eq!(policy().resolve(ip(PROXY), &chain), ip(ATTACKER));
}

#[test]
fn the_walk_skips_every_trusted_hop() {
    let chain = forwarded("198.51.100.2, 192.168.1.1, 10.0.0.2");
    assert_eq!(policy().resolve(ip(PROXY), &chain), ip("198.51.100.2"));
    let lines = headers(&[
        (&X_FORWARDED_FOR, "198.51.100.2"),
        (&X_FORWARDED_FOR, "10.0.0.2"),
    ]);
    assert_eq!(policy().resolve(ip(PROXY), &lines), ip("198.51.100.2"));
    let all_trusted = forwarded("192.168.1.7, 10.0.0.2");
    assert_eq!(policy().resolve(ip(PROXY), &all_trusted), ip("192.168.1.7"));
}

#[test]
fn an_address_that_does_not_parse_ends_the_walk() {
    let chain = forwarded("198.51.100.2, unknown, 10.0.0.2");
    assert_eq!(policy().resolve(ip(PROXY), &chain), ip("10.0.0.2"));
    assert_eq!(
        policy().resolve(ip(PROXY), &forwarded("unknown")),
        ip(PROXY)
    );
    assert_eq!(policy().resolve(ip(PROXY), &HeaderMap::new()), ip(PROXY));
}

#[test]
fn empty_and_trailing_forwarded_entries_end_the_walk() {
    for chain in ["198.51.100.2,", "198.51.100.2, ,", ""] {
        assert_eq!(
            policy().resolve(ip(PROXY), &forwarded(chain)),
            ip(PROXY),
            "{chain:?}"
        );
    }
    let gap = forwarded("198.51.100.2,, 10.0.0.2");
    assert_eq!(policy().resolve(ip(PROXY), &gap), ip("10.0.0.2"));
}

#[test]
fn a_cdn_header_counts_when_the_cdn_delivered_the_request() {
    let request = headers(&[
        (&X_FORWARDED_FOR, EDGE),
        (&CF_CONNECTING_IP, "198.51.100.2"),
    ]);
    assert_eq!(
        behind_cloudflare().resolve(ip(PROXY), &request),
        ip("198.51.100.2")
    );
}

#[test]
fn a_cdn_header_forged_past_the_cdn_is_ignored() {
    let request = headers(&[
        (&X_FORWARDED_FOR, &format!("{EDGE}, {ATTACKER}")),
        (&CF_CONNECTING_IP, "198.51.100.2"),
    ]);
    assert_eq!(
        behind_cloudflare().resolve(ip(PROXY), &request),
        ip(ATTACKER)
    );
    let unproven = headers(&[(&CF_CONNECTING_IP, "198.51.100.2")]);
    assert_eq!(behind_cloudflare().resolve(ip(PROXY), &unproven), ip(PROXY));
}

#[test]
fn a_cdn_header_that_does_not_parse_leaves_the_edge() {
    let request = headers(&[(&X_FORWARDED_FOR, EDGE), (&CF_CONNECTING_IP, "nobody")]);
    assert_eq!(behind_cloudflare().resolve(ip(PROXY), &request), ip(EDGE));
}

#[test]
fn ipv6_peers_and_hops_are_matched() {
    let chain = forwarded("2001:db8::1");
    assert_eq!(policy().resolve(ip("fd00::5"), &chain), ip("2001:db8::1"));
    assert_eq!(policy().resolve(ip("::1"), &chain), ip("2001:db8::1"));
    assert_eq!(
        policy().resolve(ip("2001:db8::9"), &chain),
        ip("2001:db8::9")
    );
    let request = headers(&[
        (&X_FORWARDED_FOR, "2606:4700::1"),
        (&CF_CONNECTING_IP, "2001:db8::7"),
    ]);
    assert_eq!(
        behind_cloudflare().resolve(ip("fd00::5"), &request),
        ip("2001:db8::7")
    );
}

#[test]
fn ipv4_mapped_addresses_count_as_ipv4() {
    let chain = forwarded("::ffff:198.51.100.2");
    assert_eq!(
        policy().resolve(ip("::ffff:10.0.1.5"), &chain),
        ip("198.51.100.2")
    );
    assert_eq!(
        policy().resolve(ip("::ffff:203.0.113.9"), &chain),
        ip(ATTACKER)
    );
}

#[test]
fn ranges_parse_strictly() {
    assert!(set("10.0.0.0/8").contains(ip("10.255.0.1")));
    assert!(!set("10.0.0.0/8").contains(ip("11.0.0.1")));
    assert!(set("192.0.2.4").contains(ip("192.0.2.4")));
    assert!(!set("192.0.2.4").contains(ip("192.0.2.5")));
    assert!(set("0.0.0.0/0").contains(ip("198.51.100.2")));
    assert!(
        !set("0.0.0.0/0").contains(ip("2001:db8::1")),
        "families never mix"
    );
    assert!(set("::/0").contains(ip("2001:db8::1")));
    assert!(set("2a06:98c0::/29").contains(ip("2a06:98c7:ffff::1")));
    assert!(!set("2a06:98c0::/29").contains(ip("2a06:98c8::1")));
    assert!(
        set("::ffff:10.0.0.0/104").contains(ip("10.1.2.3")),
        "mapped ranges are IPv4"
    );
    assert!(set("::ffff:192.0.2.4").contains(ip("192.0.2.4")));
    assert!("::ffff:0:0/95".parse::<AddressSet>().is_err());
    for bad in [
        "10.0.0.1/8",
        "10.0.0.0/33",
        "::/129",
        "10.0.0.0/",
        "10.0.0.0/x",
        "example.com",
        "lan",
    ] {
        assert!(bad.parse::<AddressSet>().is_err(), "{bad}");
    }
}

#[test]
fn sets_combine_presets_ranges_and_addresses() {
    let mixed = set(" loopback, 172.18.0.0/16 ,2001:db8::1,");
    assert!(mixed.contains(ip("127.0.0.1")) && mixed.contains(ip("::1")));
    assert!(mixed.contains(ip("172.18.3.4")) && !mixed.contains(ip("172.19.0.1")));
    assert!(mixed.contains(ip("2001:db8::1")));
    assert!(!mixed.contains(ip("10.0.0.1")), "loopback is not private");
    assert!(set("private").contains(ip("fd00::1")) && set("private").contains(ip("::1")));
    assert!(!set("private").contains(ip("169.254.1.1")) && !set("private").contains(ip("fe80::1")));
    assert!(
        set("cloudflare").contains(ip("172.64.0.1"))
            && !set("cloudflare").contains(ip("172.16.0.1"))
    );
    for empty in ["", " , "] {
        let error = empty.parse::<AddressSet>().unwrap_err();
        assert!(error.contains("the list is empty"), "{error}");
    }
    let error = "lan".parse::<AddressSet>().unwrap_err();
    assert!(error.contains("loopback, private or cloudflare"), "{error}");
}

#[test]
fn every_preset_range_parses() {
    for range in [LOOPBACK, PRIVATE, CLOUDFLARE].concat() {
        assert!(range.parse::<AddressSet>().is_ok(), "{range}");
    }
}

/// `forged`, then `last`, as an `X-Forwarded-For` value.
fn chain_ending_in(forged: &[IpAddr], last: &str) -> String {
    let mut chain: Vec<String> = forged.iter().map(ToString::to_string).collect();
    chain.push(last.to_owned());
    chain.join(", ")
}

fn any_address() -> impl Strategy<Value = IpAddr> {
    any::<IpAddr>().prop_map(|address| address.to_canonical())
}

proptest! {
    /// Whatever a client writes, it is known by the address the trusted
    /// proxy saw, unless that address is the CDN's.
    #[test]
    fn forged_headers_never_move_a_client(
        forged in prop::collection::vec(any_address(), 0..6),
        claimed in any_address(),
    ) {
        let chain = chain_ending_in(&forged, ATTACKER);
        let claimed = claimed.to_string();
        let request = headers(&[(&X_FORWARDED_FOR, &chain), (&CF_CONNECTING_IP, &claimed)]);
        prop_assert_eq!(policy().resolve(ip(PROXY), &request), ip(ATTACKER));
        prop_assert_eq!(behind_cloudflare().resolve(ip(PROXY), &request), ip(ATTACKER));
        prop_assert_eq!(behind_cloudflare().resolve(ip(ATTACKER), &request), ip(ATTACKER));
    }

    /// Through Cloudflare's edge, the client is whoever Cloudflare says,
    /// whatever was forged before the request reached it.
    #[test]
    fn through_the_cdn_its_header_names_the_client(
        forged in prop::collection::vec(any_address(), 0..6),
        client in any_address(),
    ) {
        let chain = chain_ending_in(&forged, EDGE);
        let client_text = client.to_string();
        let request = headers(&[(&X_FORWARDED_FOR, &chain), (&CF_CONNECTING_IP, &client_text)]);
        prop_assert_eq!(behind_cloudflare().resolve(ip(PROXY), &request), client);
    }
}
