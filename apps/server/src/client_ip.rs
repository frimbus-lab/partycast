//! Which address a request comes from, for rate limits. Behind a reverse
//! proxy the connection comes from the proxy, so the client's address must
//! come from a header, and only proxies the host trusts may supply it
//! (ADR 0017).

mod ranges;

use std::net::IpAddr;

use anyhow::Context;
use axum::http::header::{HeaderMap, HeaderName};

pub use ranges::AddressSet;

use crate::Config;

/// `X-Forwarded-For`, which each proxy appends the address it saw to.
const X_FORWARDED_FOR: HeaderName = HeaderName::from_static("x-forwarded-for");

/// How to find a request's client address, from `client_ip_header`,
/// `trusted_proxies` and `client_ip_header_sources`.
#[derive(Debug, Clone)]
pub struct ClientIpPolicy {
    /// Absent: the connection's address, always.
    header: Option<HeaderName>,
    proxies: AddressSet,
    /// Who may hand a request with `header` to the proxies; absent for
    /// `X-Forwarded-For`, which needs no such list.
    sources: Option<AddressSet>,
}

impl ClientIpPolicy {
    /// # Errors
    /// Fails when `client_ip_header` is not a header name, or when
    /// `client_ip_header_sources` is missing for a header other than
    /// `X-Forwarded-For` or given for one that needs none.
    pub fn new(config: &Config) -> anyhow::Result<Self> {
        let header = (config.client_ip_header.as_deref())
            .map(|name| {
                HeaderName::from_bytes(name.as_bytes())
                    .with_context(|| format!("client_ip_header `{name}` is not a header name"))
            })
            .transpose()?;
        let sources = config.client_ip_header_sources.clone();
        match (&header, &sources) {
            (Some(name), None) if *name != X_FORWARDED_FOR => anyhow::bail!(
                "client_ip_header `{name}` needs client_ip_header_sources: the addresses \
                 allowed to send it to your proxy, such as `cloudflare` (or use X-Forwarded-For)"
            ),
            (None, Some(_)) => anyhow::bail!("client_ip_header_sources needs a client_ip_header"),
            (Some(name), Some(_)) if *name == X_FORWARDED_FOR => anyhow::bail!(
                "client_ip_header_sources does not apply to X-Forwarded-For; \
                 list every proxy in trusted_proxies instead"
            ),
            _ => {}
        }
        let proxies = config.trusted_proxies.clone();
        Ok(Self {
            header,
            proxies,
            sources,
        })
    }

    /// The client's address, for a request that arrived from `peer`.
    ///
    /// Headers count only when `peer` is a trusted proxy. The server then
    /// walks `X-Forwarded-For` from the right, past every trusted proxy, to
    /// the address that handed the request to them. That address is the
    /// client, unless it is one of the header sources, such as a CDN: then
    /// the client is the address in the configured header.
    pub fn resolve(&self, peer: IpAddr, headers: &HeaderMap) -> IpAddr {
        let peer = peer.to_canonical();
        let Some(header) = &self.header else {
            return peer;
        };
        if !self.proxies.contains(peer) {
            return peer;
        }
        let entry = self.entry_hop(peer, headers);
        match &self.sources {
            Some(sources) if sources.contains(entry) => {
                last_address(headers, header).unwrap_or(entry)
            }
            _ => entry,
        }
    }

    /// The address that handed the request to the trusted proxies: the
    /// rightmost `X-Forwarded-For` address outside them. When every address
    /// is trusted, the leftmost; an address that does not parse ends the
    /// walk, since no proxy wrote it.
    fn entry_hop(&self, peer: IpAddr, headers: &HeaderMap) -> IpAddr {
        let mut hop = peer;
        for address in forwarded_for(headers) {
            let Some(address) = address else { break };
            hop = address;
            if !self.proxies.contains(address) {
                break;
            }
        }
        hop
    }
}

/// The addresses in `X-Forwarded-For`, rightmost first, across every line of
/// the header; `None` for one that does not parse.
fn forwarded_for(headers: &HeaderMap) -> impl Iterator<Item = Option<IpAddr>> + '_ {
    let lines = headers.get_all(X_FORWARDED_FOR).iter().rev();
    lines
        .flat_map(|line| line.to_str().unwrap_or_default().rsplit(','))
        .map(parse)
}

/// The last address in `header`, such as `CF-Connecting-IP`. A proxy that
/// adds a value appends it, so the last one is the newest.
fn last_address(headers: &HeaderMap, header: &HeaderName) -> Option<IpAddr> {
    let line = headers.get_all(header).iter().next_back()?;
    parse(line.to_str().ok()?.rsplit(',').next()?)
}

fn parse(text: &str) -> Option<IpAddr> {
    text.trim()
        .parse()
        .ok()
        .map(|address: IpAddr| address.to_canonical())
}

#[cfg(test)]
mod tests;
