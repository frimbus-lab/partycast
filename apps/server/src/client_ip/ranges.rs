//! Sets of address ranges, as `trusted_proxies` and
//! `client_ip_header_sources` are written: CIDR ranges, single addresses and
//! named presets.

use std::net::IpAddr;
use std::str::FromStr;

use serde::Deserialize;

/// An address range such as `10.0.0.0/8` or `2606:4700::/32`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cidr {
    network: IpAddr,
    prefix: u8,
}

impl Cidr {
    /// Whether `address` is in the range. An IPv4 address never matches an
    /// IPv6 range, so callers canonicalize IPv4-mapped addresses first.
    pub fn contains(&self, address: IpAddr) -> bool {
        let (network, width) = bits(self.network);
        let (address, address_width) = bits(address);
        width == address_width && high_bits(network ^ address, width - self.prefix) == 0
    }
}

/// The address as an integer, and how many bits it has.
fn bits(address: IpAddr) -> (u128, u8) {
    match address {
        IpAddr::V4(v4) => (u32::from(v4).into(), 32),
        IpAddr::V6(v6) => (u128::from(v6), 128),
    }
}

/// `value` without its lowest `count` bits.
fn high_bits(value: u128, count: u8) -> u128 {
    value.checked_shr(count.into()).unwrap_or(0)
}

/// The lowest `count` bits of `value`.
fn low_bits(value: u128, count: u8) -> u128 {
    value & 1u128.checked_shl(count.into()).unwrap_or(0).wrapping_sub(1)
}

impl FromStr for Cidr {
    type Err = String;

    /// `address/prefix`, or a single address. Bits past the prefix must be
    /// zero, which catches typos such as `10.0.0.1/8`.
    fn from_str(text: &str) -> Result<Self, String> {
        let invalid = || format!("`{text}` is not an address or a CIDR range");
        let (address, prefix) = text
            .split_once('/')
            .map_or((text, None), |(a, p)| (a, Some(p)));
        let network: IpAddr = address.parse().map_err(|_| invalid())?;
        let (value, width) = bits(network);
        let prefix = prefix
            .map_or(Ok(width), str::parse)
            .map_err(|_| invalid())?;
        if prefix > width {
            return Err(invalid());
        }
        if low_bits(value, width - prefix) != 0 {
            return Err(format!("`{text}` has bits set past its prefix"));
        }
        Ok(Self { network, prefix }.canonical())
    }
}

impl Cidr {
    /// An IPv4-mapped range such as `::ffff:10.0.0.0/104` as the IPv4 range
    /// it stands for, since addresses are matched in canonical form. A
    /// shorter prefix than `/96` would have bits set past it.
    fn canonical(self) -> Self {
        match self.network {
            IpAddr::V6(v6) if self.prefix >= 96 => v6.to_ipv4_mapped().map_or(self, |v4| Self {
                network: IpAddr::V4(v4),
                prefix: self.prefix - 96,
            }),
            _ => self,
        }
    }
}

/// Loopback addresses: a proxy on this host, outside any container.
pub(super) const LOOPBACK: &[&str] = &["127.0.0.0/8", "::1/128"];

/// Private networks, where a proxy in front of this server usually runs (a
/// Docker network, a LAN, a cloud VPC). Link-local addresses are left out:
/// no documented proxy setup uses them.
pub(super) const PRIVATE: &[&str] = &["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"];

/// Cloudflare's published edge ranges, from <https://www.cloudflare.com/ips/>
/// (also `https://api.cloudflare.com/client/v4/ips`), as of 2026-11-28.
/// Cloudflare changes them rarely and announces changes in advance; compare
/// this list with the published one before each release.
pub(super) const CLOUDFLARE: &[&str] = &[
    "173.245.48.0/20",
    "103.21.244.0/22",
    "103.22.200.0/22",
    "103.31.4.0/22",
    "141.101.64.0/18",
    "108.162.192.0/18",
    "190.93.240.0/20",
    "188.114.96.0/20",
    "197.234.240.0/22",
    "198.41.128.0/17",
    "162.158.0.0/15",
    "104.16.0.0/13",
    "104.24.0.0/14",
    "172.64.0.0/13",
    "131.0.72.0/22",
    "2400:cb00::/32",
    "2606:4700::/32",
    "2803:f800::/32",
    "2405:b500::/32",
    "2405:8100::/32",
    "2a06:98c0::/29",
    "2c0f:f248::/32",
];

/// A set of address ranges, written as a list or as one comma-separated
/// string (handy in an environment variable). Each item is a CIDR range, a
/// single address, or a preset: `loopback`, `private` (loopback and private
/// networks) or `cloudflare`. It may not be empty.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(try_from = "Written")]
pub struct AddressSet(Vec<Cidr>);

impl AddressSet {
    /// Loopback and private networks.
    pub fn private() -> Self {
        Self::of(&[LOOPBACK, PRIVATE].concat())
    }

    /// Cloudflare's published edge ranges.
    pub fn cloudflare() -> Self {
        Self::of(CLOUDFLARE)
    }

    fn of(ranges: &[&str]) -> Self {
        Self(
            ranges
                .iter()
                .filter_map(|range| range.parse().ok())
                .collect(),
        )
    }

    /// The set a preset name stands for.
    fn preset(name: &str) -> Option<Self> {
        match name {
            "loopback" => Some(Self::of(LOOPBACK)),
            "private" => Some(Self::private()),
            "cloudflare" => Some(Self::cloudflare()),
            _ => None,
        }
    }

    pub fn contains(&self, address: IpAddr) -> bool {
        self.0.iter().any(|range| range.contains(address))
    }
}

impl FromStr for AddressSet {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, String> {
        Self::try_from(Written::One(text.to_owned()))
    }
}

/// An [`AddressSet`] as written in the configuration.
#[derive(Deserialize)]
#[serde(untagged)]
enum Written {
    One(String),
    Many(Vec<String>),
}

impl TryFrom<Written> for AddressSet {
    type Error = String;

    fn try_from(written: Written) -> Result<Self, String> {
        let items = match written {
            Written::One(text) => text.split(',').map(str::to_owned).collect(),
            Written::Many(items) => items,
        };
        let mut ranges = Vec::new();
        for item in items
            .iter()
            .map(|item| item.trim())
            .filter(|item| !item.is_empty())
        {
            match Self::preset(item) {
                Some(preset) => ranges.extend(preset.0),
                None => ranges.push(item.parse().map_err(|error: String| {
                    format!("{error}; use a range, an address, or loopback, private or cloudflare")
                })?),
            }
        }
        if ranges.is_empty() {
            // Such as an empty variable, which is easy to create by accident.
            return Err("the list is empty; name a range, an address or a preset".to_owned());
        }
        Ok(Self(ranges))
    }
}
