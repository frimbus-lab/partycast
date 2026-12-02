use std::sync::Arc;

use figment::providers::Format;

use rustls::pki_types::ServerName;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;

use super::acme::{challenge_certificate, renewal_time, wait_until_renewal};
use super::listener::{ACME_TLS_ALPN, Certificates, TlsListener, server_config};
use super::x509::Validity;
use super::*;

fn origin(text: &str) -> Origin {
    text.parse().unwrap()
}

fn config() -> TlsConfig {
    toml_config("")
}

fn toml_config(extra: &str) -> TlsConfig {
    figment::Figment::from(figment::providers::Toml::string(extra))
        .extract()
        .unwrap()
}

#[test]
fn defaults_to_lets_encrypt_on_443() {
    let config = config();
    assert_eq!(config.listen.to_string(), "[::]:443");
    assert_eq!(config.acme_directory, acme::LETS_ENCRYPT);
    config
        .validate(&origin("https://chat.example.com"))
        .unwrap();
}

#[test]
fn needs_an_https_domain_name_on_the_default_port() {
    for refused in [
        "http://localhost:8480",
        "https://chat.example.com:8443",
        "https://203.0.113.5",
    ] {
        let Ok(origin) = refused.parse::<Origin>() else {
            continue;
        };
        assert!(config().validate(&origin).is_err(), "{refused}");
    }
    assert_eq!(
        host(&origin("https://chat.example.com")).as_deref(),
        Some("chat.example.com")
    );
}

#[test]
fn refuses_a_plain_directory_or_a_bad_address() {
    let https = origin("https://chat.example.com");
    let plain = toml_config("acme_directory = \"http://ca.example\"");
    assert!(plain.validate(&https).is_err());
    let email = toml_config("acme_email = \"not an address\"");
    assert!(email.validate(&https).is_err());
    let email = toml_config("acme_email = \"host@example.com\"");
    email.validate(&https).unwrap();
}

#[test]
fn renews_when_a_third_of_the_lifetime_remains() {
    let ninety_days = Validity {
        not_before: 0,
        not_after: 90 * 86_400,
    };
    assert_eq!(renewal_time(ninety_days), 60 * 86_400);
    assert_eq!(
        wait_until_renewal(ninety_days, 0),
        std::time::Duration::from_hours(12)
    );
    assert_eq!(
        wait_until_renewal(ninety_days, 61 * 86_400),
        std::time::Duration::from_mins(1)
    );
}

fn self_signed(host: &str) -> (Arc<rustls::sign::CertifiedKey>, rustls::RootCertStore) {
    let key = rcgen::KeyPair::generate().unwrap();
    let params = rcgen::CertificateParams::new(vec![host.into()]).unwrap();
    let certificate = params.self_signed(&key).unwrap();
    let stored = store::parse(certificate.pem().as_bytes(), key.serialize_pem().as_bytes());
    let mut roots = rustls::RootCertStore::empty();
    roots.add(certificate.der().clone()).unwrap();
    (stored.unwrap().key, roots)
}

fn connector(roots: rustls::RootCertStore, alpn: &[u8]) -> TlsConnector {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
    config.alpn_protocols = vec![alpn.to_vec()];
    TlsConnector::from(Arc::new(config))
}

async fn serve_hello(certificates: Arc<Certificates>) -> std::net::SocketAddr {
    let config = server_config(certificates).unwrap();
    let listener = TlsListener::bind("127.0.0.1:0".parse().unwrap(), config)
        .await
        .unwrap();
    let address = axum::serve::Listener::local_addr(&listener).unwrap();
    let router = axum::Router::new().route("/", axum::routing::get(|| async { "hello" }));
    tokio::spawn(async move { axum::serve(listener, router).await });
    address
}

#[tokio::test]
async fn serves_https_with_the_current_certificate() {
    let (key, roots) = self_signed("chat.example.com");
    let certificates = Arc::new(Certificates::default());
    certificates.set_current(key);
    let address = serve_hello(certificates).await;
    let tcp = TcpStream::connect(address).await.unwrap();
    let name = ServerName::try_from("chat.example.com").unwrap();
    let mut tls = connector(roots, b"http/1.1")
        .connect(name, tcp)
        .await
        .unwrap();
    tls.write_all(b"GET / HTTP/1.1\r\nHost: chat.example.com\r\nConnection: close\r\n\r\n")
        .await
        .unwrap();
    let mut answer = String::new();
    tls.read_to_string(&mut answer).await.unwrap();
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert!(answer.ends_with("hello"), "{answer}");
}

#[tokio::test]
async fn answers_a_validation_with_the_challenge_certificate_only() {
    let (current, _) = self_signed("chat.example.com");
    let challenge = challenge_certificate("chat.example.com", &[7; 32]).unwrap();
    let mut roots = rustls::RootCertStore::empty();
    roots.add(challenge.cert[0].clone()).unwrap();
    let certificates = Arc::new(Certificates::default());
    certificates.set_current(current);
    let address = serve_hello(Arc::clone(&certificates)).await;
    let name = ServerName::try_from("chat.example.com").unwrap();
    // Without a challenge, a validation finds no certificate.
    let tcp = TcpStream::connect(address).await.unwrap();
    let refused = connector(roots.clone(), ACME_TLS_ALPN)
        .connect(name.clone(), tcp)
        .await
        .unwrap_err();
    assert!(!refused.to_string().contains("Certificate"), "{refused}");
    certificates.set_challenge(Some(challenge));
    let tcp = TcpStream::connect(address).await.unwrap();
    // The challenge certificate arrives: its acmeIdentifier extension is
    // critical, which only an ACME validator accepts (RFC 8737 §3).
    let error = connector(roots, ACME_TLS_ALPN)
        .connect(name, tcp)
        .await
        .unwrap_err();
    assert!(
        error.to_string().contains("UnsupportedCriticalExtension"),
        "{error}"
    );
}

#[test]
fn the_challenge_certificate_carries_the_digest() {
    let digest = [0xab; 32];
    let key = challenge_certificate("chat.example.com", &digest).unwrap();
    let der = key.cert[0].as_ref();
    // id-pe-acmeIdentifier (1.3.6.1.5.5.7.1.31), then the digest as an OCTET STRING.
    let oid = [0x06, 0x08, 0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x01, 0x1f];
    assert!(der.windows(oid.len()).any(|window| window == oid));
    let mut value = vec![0x04, 0x20];
    value.extend_from_slice(&digest);
    assert!(der.windows(value.len()).any(|window| window == value));
}

#[tokio::test]
async fn the_acme_client_trusts_an_extra_ca() {
    use instant_acme::HttpClient;
    let router = axum::Router::new().fallback(|| async { "directory" });
    let (address, _, pem) = crate::hosting::test_support::https(router, "localhost").await;
    let dir = tempfile::tempdir().unwrap();
    let ca = dir.path().join("ca.pem");
    std::fs::write(&ca, pem).unwrap();
    let url = format!("https://localhost:{}/dir", address.port());
    let request = || {
        hyper::Request::get(url.as_str())
            .body(instant_acme::BodyWrapper::default())
            .unwrap()
    };
    let trusting = super::client::AcmeHttp::new(Some(&ca)).unwrap();
    let answer = trusting.request(request()).await.unwrap();
    assert_eq!(answer.parts.status, 200);
    let untrusted = super::client::AcmeHttp::new(None).unwrap();
    assert!(untrusted.request(request()).await.is_err());
    assert!(super::client::AcmeHttp::new(Some(&dir.path().join("missing.pem"))).is_err());
    assert_eq!(format!("{trusting:?}"), "AcmeHttp");
}

#[tokio::test]
async fn starting_tls_binds_and_keeps_retrying_an_unreachable_ca() {
    let dir = tempfile::tempdir().unwrap();
    let config =
        toml_config("listen = \"127.0.0.1:0\"\nacme_directory = \"https://127.0.0.1:1/dir\"");
    let started = start(&config, &origin("https://chat.example.com"), dir.path())
        .await
        .unwrap();
    // The first attempt fails at once and is retried later; serving goes on.
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(!started.renewal.is_finished());
    assert!(axum::serve::Listener::local_addr(&started.listener).is_ok());
    started.renewal.abort();
    let bad = start(&config, &origin("http://localhost:8480"), dir.path()).await;
    assert!(bad.is_err());
}
