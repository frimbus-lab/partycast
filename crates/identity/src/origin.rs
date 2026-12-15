use std::fmt;
use std::str::FromStr;

use crate::IdentityError;

/// A server's canonical web origin, `scheme://host[:port]` (identity spec §2).
///
/// Only one spelling of each origin is accepted, so comparisons are byte
/// equality. `http` is allowed only for loopback hosts.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct Origin(String);

impl Origin {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for Origin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl fmt::Debug for Origin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Origin({})", self.0)
    }
}

impl FromStr for Origin {
    type Err = IdentityError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let (scheme, authority) = text
            .split_once("://")
            .ok_or(IdentityError::MalformedOrigin)?;
        let default_port = match scheme {
            "https" => "443",
            "http" => "80",
            _ => return Err(IdentityError::MalformedOrigin),
        };
        let (host, port) = split_authority(authority);
        let loopback = host_kind(host).ok_or(IdentityError::MalformedOrigin)?;
        let port_ok = port.is_none_or(|port| is_port(port) && port != default_port);
        if !port_ok || (scheme == "http" && !loopback) {
            return Err(IdentityError::MalformedOrigin);
        }
        Ok(Self(text.to_owned()))
    }
}

impl Origin {
    /// The origin an app link's `host[:port]` denotes (joining §1): `http` for a
    /// loopback host, `https` otherwise. Only an authority that yields a canonical
    /// origin is accepted.
    ///
    /// # Errors
    /// Returns [`IdentityError::MalformedOrigin`] unless the authority yields a
    /// canonical origin.
    pub fn from_app_authority(authority: &str) -> Result<Self, IdentityError> {
        let (host, _) = split_authority(authority);
        let scheme = if host_kind(host) == Some(true) {
            "http"
        } else {
            "https"
        };
        format!("{scheme}://{authority}").parse()
    }

    /// The `host[:port]` part of the origin, after `://`.
    pub(crate) fn authority(&self) -> &str {
        self.0
            .split_once("://")
            .map_or("", |(_, authority)| authority)
    }

    /// Whether an app link (`partycast://host[:port]`) names this origin: true
    /// unless it is an `https` origin on a loopback host, which app links read as `http`.
    pub(crate) fn has_app_authority(&self) -> bool {
        Self::from_app_authority(self.authority()).is_ok_and(|origin| origin == *self)
    }
}

fn split_authority(authority: &str) -> (&str, Option<&str>) {
    if authority.starts_with('[') {
        split_bracketed(authority)
    } else {
        authority
            .split_once(':')
            .map_or((authority, None), |(host, port)| (host, Some(port)))
    }
}

/// Splits `[::1]` or `[::1]:port`; any other authority is returned whole.
fn split_bracketed(authority: &str) -> (&str, Option<&str>) {
    match authority.strip_prefix("[::1]") {
        Some("") => ("[::1]", None),
        Some(rest) => match rest.strip_prefix(':') {
            Some(port) => ("[::1]", Some(port)),
            None => (authority, None),
        },
        None => (authority, None),
    }
}

/// `Some(is_loopback)` for an accepted host: `[::1]`, a dotted-quad IPv4 address,
/// or a lowercase DNS name whose last label is not numeric.
fn host_kind(host: &str) -> Option<bool> {
    if host == "[::1]" {
        return Some(true);
    }
    if let Some(first) = ipv4_first_octet(host) {
        return Some(first == 127);
    }
    is_dns_name(host).then_some(host == "localhost")
}

fn ipv4_first_octet(host: &str) -> Option<u8> {
    let octets: Vec<&str> = host.split('.').collect();
    let decimal = |o: &&str| {
        let digits = !o.is_empty() && o.len() <= 3 && o.bytes().all(|b| b.is_ascii_digit());
        digits && (*o == "0" || !o.starts_with('0')) && o.parse::<u8>().is_ok()
    };
    if octets.len() != 4 || !octets.iter().all(decimal) {
        return None;
    }
    octets[0].parse().ok()
}

/// Letters, digits and hyphens, 1–63 per label, no hyphen at either end. A last
/// label that looks like a number would be read as an IPv4 address by URL parsers.
fn is_dns_name(host: &str) -> bool {
    let label = |l: &str| {
        let valid = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-';
        (1..=63).contains(&l.len())
            && l.bytes().all(valid)
            && !l.starts_with('-')
            && !l.ends_with('-')
    };
    let last = host.rsplit('.').next().unwrap_or_default();
    let numeric = last.bytes().all(|b| b.is_ascii_digit()) || last.starts_with("0x");
    host.len() <= 253 && host.split('.').all(label) && !numeric
}

/// 1–65535 in decimal: digits only, without a sign or leading zeros.
fn is_port(port: &str) -> bool {
    let digits = !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit());
    digits && !port.starts_with('0') && port.parse::<u16>().is_ok()
}
