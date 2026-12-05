//! The checks that need the whole configuration: TLS, the network, media
//! and updates.

use std::net::{IpAddr, SocketAddr};

use super::media;
use super::report::Finding;
use crate::Config;
use crate::config::{LiveKitConfig, ManagedLiveKit};
use crate::hosting::firewall::{self, MediaPorts};
use crate::hosting::host::Host;
use crate::hosting::network::Network;
use crate::hosting::{dns, nat, probe};
use crate::tls::{self, x509::Validity};

/// A certificate's verdict at `now`, for `check`.
pub fn judge_certificate(check: &str, validity: Option<Validity>, now: i64) -> Finding {
    const FIX: &str = "check that the hostname resolves here and port 443 reaches this machine; \
                       the server retries, and its log says what the CA answered";
    let Some(validity) = validity else {
        return Finding::fail(check, "no certificate yet", FIX);
    };
    let days = (validity.not_after - now).div_euclid(86_400);
    let (year, month, day) = crate::backup::civil_from_days(validity.not_after.div_euclid(86_400));
    let until = format!("{year:04}-{month:02}-{day:02}");
    if days < 0 {
        Finding::fail(check, format!("expired on {until}"), FIX)
    } else if days < 14 {
        Finding::warn(
            check,
            format!("expires on {until}, in {days} days, and was not renewed"),
            FIX,
        )
    } else {
        Finding::pass(check, format!("valid until {until} ({days} days)"))
    }
}

/// The stored certificate, and the one the listener serves.
pub fn certificate(config: &Config, now: i64) -> Vec<Finding> {
    let Some(tls_config) = &config.tls else {
        return vec![Finding::skip(
            "certificate",
            "behind a reverse proxy; `partycast-server probe <hostname>` checks its certificate from outside",
        )];
    };
    let host = tls::host(&config.origin).unwrap_or_default();
    let stored = match tls::store::Store::new(&config.data_dir).load() {
        Ok(stored) => judge_certificate("certificate", stored.map(|stored| stored.validity), now),
        Err(error) => Finding::fail(
            "certificate",
            format!("{error:#}"),
            "delete keys/tls-certificate.pem and keys/tls-key.pem and restart; the server gets a new one",
        ),
    };
    let address = SocketAddr::new(IpAddr::from([127, 0, 0, 1]), tls_config.listen.port());
    let served = match probe::served_certificate(address, &host) {
        Ok(validity) => judge_certificate("https", Some(validity), now),
        Err(error) => Finding::fail(
            "https",
            format!("no trusted certificate served on {address}: {error:#}"),
            "is the server running? `journalctl -u partycast-server -n 50`",
        ),
    };
    vec![stored, served]
}

/// How the internet sees this machine, and where the hostname leads.
pub fn network(config: &Config, network: &dyn Network) -> (Vec<Finding>, Option<IpAddr>) {
    let reachability = network
        .observe()
        .map_or(nat::Reachability::Unknown, |seen| nat::classify(&seen));
    let public = reachability.public();
    let address = if reachability.is_reachable() {
        Finding::pass("address", reachability.explain())
    } else {
        Finding::warn(
            "address",
            reachability.explain(),
            "host on a machine with a public IPv4 address, or forward the ports",
        )
    };
    let host = tls::host(&config.origin).unwrap_or_else(|| config.origin.as_str().to_owned());
    let resolved = network.resolve(&host).map_err(|error| format!("{error:#}"));
    let (ok, text) = dns::judge(resolved, public).explain(&host, public, config.tls.is_none());
    let dns = if ok {
        Finding::pass("dns", text)
    } else {
        Finding::fail("dns", text.clone(), text)
    };
    (vec![address, dns], public)
}

/// LiveKit, its ports and the firewall.
pub fn media(config: &Config, host: &dyn Host, public: Option<IpAddr>) -> Vec<Finding> {
    let livekit = match config.livekit() {
        Ok(Some(livekit)) => livekit,
        Ok(None) => {
            let rules = firewall::required(config.tls.is_some(), None);
            return vec![
                Finding::skip("livekit", "voice is off"),
                media::firewall_rules(host, &rules),
            ];
        }
        Err(error) => {
            return vec![Finding::fail(
                "livekit",
                format!("{error:#}"),
                "fix [livekit]",
            )];
        }
    };
    let mut findings = vec![media::livekit(&livekit, host)];
    match &livekit {
        LiveKitConfig::Managed(managed) => {
            findings.extend(managed_media(config, managed, host, public));
        }
        LiveKitConfig::External(_) => findings.push(Finding::skip(
            "media-path",
            "an external LiveKit's media address and ports are in its own configuration, not \
             this one; from another computer, run `partycast-server probe <hostname> \
             --media-host <LiveKit's public hostname>`",
        )),
    }
    findings
}

/// The ports of the LiveKit this server runs, and the firewall's rules.
fn managed_media(
    config: &Config,
    managed: &ManagedLiveKit,
    host: &dyn Host,
    public: Option<IpAddr>,
) -> Vec<Finding> {
    let ports = MediaPorts {
        rtc_tcp: managed.rtc_tcp_port,
        rtc_udp: managed.rtc_udp_port,
        turn_udp: managed.turn_udp_port,
    };
    // LiveKit advertises `node_ip` when it is set, so that is the address
    // members' media goes to.
    let mut findings = media::ports(ports, managed.node_ip.or(public));
    let rules = firewall::required(config.tls.is_some(), Some(ports));
    findings.push(media::firewall_rules(host, &rules));
    findings
}

/// Whether a newer release is out.
pub async fn updates(config: &Config) -> Finding {
    use crate::updates::{GitHub, ReleaseSource, version};
    if !config.update_check {
        return Finding::skip("updates", "update checks are off (update_check = false)");
    }
    let latest = match GitHub::new() {
        Ok(github) => github.latest().await,
        Err(error) => Err(error),
    };
    let current = version::current();
    match latest {
        Ok(Some(latest)) if version::is_update(&current, &latest) => Finding::warn(
            "updates",
            format!("{latest} is available; this is {current}"),
            "read its release notes, then `partycast-server self-update`",
        ),
        Ok(_) => Finding::pass("updates", format!("{current} is the newest release")),
        Err(error) => Finding::warn(
            "updates",
            format!("cannot reach GitHub Releases: {error:#}"),
            "check outbound HTTPS, or set update_check = false",
        ),
    }
}

#[cfg(test)]
mod tests;
