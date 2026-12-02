use std::path::PathBuf;

use proptest::prelude::*;

use super::*;
use crate::setup::plan::{Plan, Tls};

fn plan(tls: Tls, voice: bool, backups: bool) -> Plan {
    Plan {
        hostname: "chat.example.com".into(),
        server_name: "Amigos \"do\" sábado\\".into(),
        tls,
        voice,
        backups,
        binary: "/usr/local/bin/partycast-server".into(),
        livekit: PathBuf::from(hosting::LIVEKIT_BINARY),
    }
}

fn load(toml: &str) -> crate::Config {
    use figment::providers::{Format, Toml};
    figment::Figment::from(Toml::string(toml))
        .extract()
        .unwrap()
}

#[test]
fn every_combination_is_a_valid_configuration() {
    for tls in [
        Tls::Acme {
            email: Some("a@example.com".into()),
        },
        Tls::Acme { email: None },
        Tls::Proxy { cloudflare: false },
        Tls::Proxy { cloudflare: true },
    ] {
        for (voice, backups) in [(false, false), (true, true)] {
            let toml = config(&plan(tls.clone(), voice, backups));
            check(&toml).unwrap_or_else(|error| panic!("{error:#}\n{toml}"));
        }
    }
}

#[test]
fn the_configuration_says_what_was_chosen() {
    let config = load(&super::config(&plan(Tls::Acme { email: None }, true, true)));
    assert_eq!(config.server_name, "Amigos \"do\" sábado\\");
    assert_eq!(config.origin.as_str(), "https://chat.example.com");
    assert!(config.tls.is_some() && config.features().voice);
    assert_eq!(
        config.backup.passphrase_file.as_deref(),
        Some(std::path::Path::new(hosting::PASSPHRASE_FILE))
    );
    assert_eq!(config.listen.to_string(), "127.0.0.1:8480");
    let proxied = load(&super::config(&plan(
        Tls::Proxy { cloudflare: true },
        false,
        false,
    )));
    assert!(proxied.tls.is_none() && proxied.client_ip_header_sources.is_some());
}

#[test]
fn the_unit_binds_443_only_when_it_serves_https() {
    let unit = unit(&plan(Tls::Acme { email: None }, false, false));
    assert!(unit.contains("AmbientCapabilities=CAP_NET_BIND_SERVICE\n"));
    assert!(unit.contains("User=partycast\n") && unit.contains("ProtectSystem=strict\n"));
    assert!(unit.contains("ReadWritePaths=/var/lib/partycast\n"));
    assert!(unit.contains("ExecStart=/usr/local/bin/partycast-server serve\n"));
    let proxied = super::unit(&plan(Tls::Proxy { cloudflare: false }, false, false));
    assert!(
        proxied.contains("AmbientCapabilities=\n") && proxied.contains("CapabilityBoundingSet=\n")
    );
}

#[test]
fn passphrases_are_long_and_differ() {
    let (first, second) = (passphrase().unwrap(), passphrase().unwrap());
    assert_ne!(first, second);
    assert_eq!(first.len(), 32 + 7);
    assert!(
        first
            .chars()
            .all(|c| c == '-' || c.is_ascii_lowercase() || c.is_ascii_digit())
    );
}

proptest! {
    #[test]
    fn any_text_survives_quoting(text in "\\PC*|[\\x00-\\x1f\"\\\\]*") {
        use figment::providers::{Format, Toml};
        let toml = format!("value = {}", quote(&text));
        let read: String = figment::Figment::from(Toml::string(&toml)).extract_inner("value").unwrap();
        prop_assert_eq!(read, text);
    }
}
