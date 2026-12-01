//! Does the server's hostname lead to this machine?

use std::net::IpAddr;

use crate::client_ip::AddressSet;

/// What the hostname resolves to, compared with the public address.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// It resolves to this machine's public address.
    Matches,
    /// Every address is Cloudflare's: a proxied record.
    Cloudflare,
    /// It resolves, but not to this machine.
    Elsewhere(Vec<IpAddr>),
    /// It does not resolve.
    Missing(String),
    /// It resolves, but this machine's public address is unknown.
    Unchecked(Vec<IpAddr>),
}

/// Compares what `host` resolved to with this machine's `public` address.
pub fn judge(resolved: Result<Vec<IpAddr>, String>, public: Option<IpAddr>) -> Verdict {
    let addresses = match resolved {
        Ok(addresses) if !addresses.is_empty() => addresses,
        Ok(_) => return Verdict::Missing("no addresses".into()),
        Err(error) => return Verdict::Missing(error),
    };
    let cloudflare = AddressSet::cloudflare();
    if addresses
        .iter()
        .all(|address| cloudflare.contains(*address))
    {
        return Verdict::Cloudflare;
    }
    match public {
        Some(public) if addresses.contains(&public) => Verdict::Matches,
        Some(_) => Verdict::Elsewhere(addresses),
        None => Verdict::Unchecked(addresses),
    }
}

impl Verdict {
    /// Whether the name is fine, and one plain sentence saying why or what
    /// to do, for `host` and the `public` address. `proxied` is true behind
    /// a reverse proxy or CDN.
    pub fn explain(&self, host: &str, public: Option<IpAddr>, proxied: bool) -> (bool, String) {
        let target = public.map_or_else(
            || "this machine's public address".into(),
            |ip| ip.to_string(),
        );
        match self {
            Self::Matches => (true, format!("{host} resolves to this machine ({target}).")),
            Self::Cloudflare if proxied => (
                true,
                format!("{host} resolves to Cloudflare, which proxies it."),
            ),
            Self::Elsewhere(found) if proxied => (
                true,
                format!(
                    "{host} resolves to {}, not this machine; fine if your proxy runs there.",
                    list(found)
                ),
            ),
            Self::Unchecked(found) => (
                true,
                format!(
                    "{host} resolves to {}; this machine's public address is unknown, so \
                     whether that is this machine was not checked.",
                    list(found)
                ),
            ),
            failing => (false, failing.fix(host, &target)),
        }
    }

    /// What to do about a name that does not lead here.
    fn fix(&self, host: &str, target: &str) -> String {
        let record =
            format!("Create an A record for {host} pointing to {target} at your DNS provider");
        match self {
            Self::Cloudflare => format!(
                "{host} resolves to Cloudflare's proxy, which this server's own certificate \
                 cannot be obtained through. Set the record to \"DNS only\" (grey cloud), or \
                 choose \"behind a reverse proxy\" instead."
            ),
            Self::Elsewhere(found) => format!(
                "{host} resolves to {}, not this machine ({target}). {record}, and remove the \
                 others; changes can take a while to spread.",
                list(found)
            ),
            Self::Missing(error) => format!("{host} does not resolve ({error}). {record}."),
            _ => String::new(),
        }
    }
}

fn list(addresses: &[IpAddr]) -> String {
    addresses
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join(", ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ips(list: &[&str]) -> Vec<IpAddr> {
        list.iter().map(|ip| ip.parse().unwrap()).collect()
    }

    #[test]
    fn matches_the_public_address() {
        let public = "203.0.113.5".parse().ok();
        let verdict = judge(Ok(ips(&["203.0.113.5", "2001:db8::1"])), public);
        assert_eq!(verdict, Verdict::Matches);
        assert!(verdict.explain("chat.example.com", public, false).0);
    }

    #[test]
    fn another_address_fails_unless_proxied() {
        let public = "203.0.113.5".parse().ok();
        let verdict = judge(Ok(ips(&["198.51.100.1"])), public);
        assert!(matches!(verdict, Verdict::Elsewhere(_)));
        let (ok, text) = verdict.explain("chat.example.com", public, false);
        assert!(!ok);
        assert!(text.contains("203.0.113.5"), "{text}");
        assert!(verdict.explain("chat.example.com", public, true).0);
    }

    #[test]
    fn cloudflare_is_recognized() {
        let verdict = judge(Ok(ips(&["104.16.0.1"])), "203.0.113.5".parse().ok());
        assert_eq!(verdict, Verdict::Cloudflare);
        assert!(!verdict.explain("h", None, false).0);
        assert!(verdict.explain("h", None, true).0);
    }

    #[test]
    fn a_missing_name_says_which_record_to_create() {
        let public = "203.0.113.5".parse().ok();
        let verdict = judge(Err("not found".into()), public);
        let (ok, text) = verdict.explain("chat.example.com", public, false);
        assert!(!ok);
        assert!(text.contains("A record for chat.example.com pointing to 203.0.113.5"));
        assert!(matches!(judge(Ok(vec![]), None), Verdict::Missing(_)));
        assert!(matches!(
            judge(Ok(ips(&["198.51.100.1"])), None),
            Verdict::Unchecked(_)
        ));
    }
}
