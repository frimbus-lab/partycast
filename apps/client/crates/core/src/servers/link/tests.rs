use partycast_identity::{PublicKey, SigningKey};
use proptest::prelude::*;

use super::*;

const FINGERPRINT: &str = "pc1-kzdvvj2umnduyauf35o36k6kw462mujv";

fn fingerprints() -> impl Strategy<Value = Fingerprint> {
    any::<[u8; 32]>().prop_map(|seed| PublicKey::of(&SigningKey::from_bytes(&seed)).fingerprint())
}

/// Origins as identity §2 writes them: DNS names, IPv4 addresses and `[::1]`,
/// with and without a port.
fn origins() -> impl Strategy<Value = Origin> {
    let dns = "[a-z][a-z0-9]{0,8}(\\.[a-z][a-z0-9-]{0,6}[a-z0-9])?";
    let host = prop_oneof![
        dns.prop_map(|name| name),
        (any::<u8>(), any::<u8>()).prop_map(|(a, b)| format!("127.0.{a}.{b}")),
        (1..=223_u8, any::<u8>()).prop_map(|(a, b)| format!("{a}.1.{b}.9")),
        Just("[::1]".to_owned()),
    ];
    let port = proptest::option::of(1..=65535_u16);
    (any::<bool>(), host, port).prop_filter_map("canonical", |(secure, host, port)| {
        let scheme = if secure { "https" } else { "http" };
        let port = port.map_or(String::new(), |port| format!(":{port}"));
        format!("{scheme}://{host}{port}").parse().ok()
    })
}

fn invitations() -> impl Strategy<Value = Invitation> {
    (origins(), "[A-Za-z0-9]{1,64}", fingerprints()).prop_map(|(origin, code, fingerprint)| {
        Invitation {
            origin,
            code,
            fingerprint,
        }
    })
}

proptest! {
    #[test]
    fn a_web_link_round_trips(invitation in invitations()) {
        let parsed: Invitation = invitation.web_link().parse().unwrap();
        prop_assert_eq!(parsed, invitation);
    }

    #[test]
    fn an_app_link_round_trips(invitation in invitations()) {
        if let Some(link) = invitation.app_link() {
            let parsed: Invitation = link.parse().unwrap();
            prop_assert_eq!(parsed, invitation);
        }
    }

    #[test]
    fn a_query_or_user_information_anywhere_is_refused(
        invitation in invitations(),
        at in any::<prop::sample::Index>(),
        mark in prop::sample::select(vec!['?', '@']),
    ) {
        let mut link = invitation.web_link();
        link.insert(at.index(link.len()), mark);
        prop_assert_eq!(link.parse::<Invitation>(), Err(LinkError::NotALink));
    }

    #[test]
    fn any_other_path_is_refused(invitation in invitations(), extra in "/[a-z0-9]{1,5}") {
        let link = format!("{}{extra}/i/{}#{}", invitation.origin, invitation.code, invitation.fingerprint);
        prop_assert!(link.parse::<Invitation>().is_err());
    }

    #[test]
    fn a_code_that_is_not_ascii_letters_and_digits_is_refused(
        origin in origins(),
        code in "[A-Za-z0-9]{0,10}[-_.~!$%][A-Za-z0-9]{0,10}",
    ) {
        let link = format!("{origin}/i/{code}#{FINGERPRINT}");
        prop_assert_eq!(link.parse::<Invitation>(), Err(LinkError::Code));
    }

    #[test]
    fn an_address_round_trips_in_any_case(origin in origins(), upper in any::<bool>()) {
        let typed = if upper { origin.as_str().to_ascii_uppercase() } else { origin.to_string() };
        prop_assert_eq!(parse_address(&typed), Ok(origin.clone()));
        prop_assert_eq!(parse_address(&format!(" {typed}/ ")), Ok(origin));
    }

    #[test]
    fn an_address_with_anything_after_the_origin_is_refused(
        origin in origins(),
        rest in "(/[a-z]{1,4}|\\?[a-z]{0,3}|#[a-z]{0,3}|//)",
    ) {
        prop_assert_eq!(parse_address(&format!("{origin}{rest}")), Err(LinkError::NotAnAddress));
    }
}

#[test]
fn a_link_from_the_specification_parses() {
    let link = format!("https://amigos.example.com/i/mfrggzdfmztwq2lk#{FINGERPRINT}");
    let invitation: Invitation = link.parse().unwrap();
    assert_eq!(invitation.origin().as_str(), "https://amigos.example.com");
    assert_eq!(invitation.code(), "mfrggzdfmztwq2lk");
    assert_eq!(invitation.fingerprint().as_str(), FINGERPRINT);
    let app = format!("partycast://amigos.example.com/i/mfrggzdfmztwq2lk#{FINGERPRINT}");
    assert_eq!(app.parse::<Invitation>(), Ok(invitation.clone()));
    assert_eq!(invitation.app_link(), Some(app));
}

#[test]
fn an_app_link_to_a_loopback_host_means_http() {
    let link = format!("partycast://127.0.0.1:8480/i/abc#{FINGERPRINT}");
    let invitation: Invitation = link.parse().unwrap();
    assert_eq!(invitation.origin().as_str(), "http://127.0.0.1:8480");
}

#[test]
fn links_the_specification_rejects_are_refused() {
    let refused = [
        format!("https://Amigos.example.com/i/abc#{FINGERPRINT}"),
        format!("http://amigos.example.com/i/abc#{FINGERPRINT}"),
        format!("https://amigos.example.com:443/i/abc#{FINGERPRINT}"),
        format!(
            "https://amigos.example.com/i/abc#{}",
            FINGERPRINT.to_uppercase()
        ),
        format!("https://amigos.example.com/i/#{FINGERPRINT}"),
        format!(
            "https://amigos.example.com/i/{}#{FINGERPRINT}",
            "a".repeat(65)
        ),
        format!("https://amigos.example.com/r/abc#{FINGERPRINT}"),
        format!("https://amigos.example.com/i/abc #{FINGERPRINT}"),
        "https://amigos.example.com/i/abc".to_owned(),
        format!("ftp://amigos.example.com/i/abc#{FINGERPRINT}"),
    ];
    for link in refused {
        assert!(link.parse::<Invitation>().is_err(), "{link} was accepted");
    }
}

#[test]
fn the_code_is_not_printed() {
    let link = format!("https://amigos.example.com/i/secretcode#{FINGERPRINT}");
    let invitation: Invitation = link.parse().unwrap();
    assert!(!format!("{invitation:?}").contains("secretcode"));
}

#[test]
fn typed_addresses_name_one_origin() {
    let typed = [
        ("amigos.example.com", "https://amigos.example.com"),
        ("amigos.example.com:8443", "https://amigos.example.com:8443"),
        (
            "https://amigos.example.com:443",
            "https://amigos.example.com",
        ),
        ("http://localhost:8480/", "http://localhost:8480"),
    ];
    for (text, origin) in typed {
        assert_eq!(
            parse_address(text).map(|o| o.to_string()),
            Ok(origin.to_owned())
        );
    }
    for text in [
        "",
        "http://amigos.example.com",
        "ana@amigos.example.com",
        "a b",
    ] {
        assert_eq!(parse_address(text), Err(LinkError::NotAnAddress), "{text}");
    }
}
