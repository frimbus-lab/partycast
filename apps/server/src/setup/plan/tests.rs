use super::*;
use crate::setup::prompt::{Scripted, Unattended};

fn answers(hostname: &str) -> Answers {
    Answers {
        hostname: Some(hostname.into()),
        server_name: Some("Friends".into()),
        tls: Some("acme".into()),
        voice: Some(false),
        backups: Some(true),
        ..Answers::default()
    }
}

#[test]
fn asks_what_the_answers_leave_out() {
    let mut prompter = Scripted::replying(&[
        "Chat.Example.com.",
        "Friends",
        "",
        "host@example.com",
        "",
        "",
    ]);
    let plan = resolve(
        &Answers::default(),
        &mut prompter,
        "/usr/local/bin/partycast-server".into(),
        true,
    )
    .unwrap();
    assert_eq!(plan.hostname, "chat.example.com");
    assert_eq!(
        plan.tls,
        Tls::Acme {
            email: Some("host@example.com".into())
        }
    );
    assert!(plan.voice && plan.backups);
    assert_eq!(plan.origin(), "https://chat.example.com");
}

#[test]
fn unattended_needs_the_hostname_and_name() {
    let error = resolve(&Answers::default(), &mut Unattended, PathBuf::new(), false).unwrap_err();
    assert!(error.to_string().contains("Hostname"), "{error}");
    let plan = resolve(
        &answers("chat.example.com"),
        &mut Unattended,
        PathBuf::new(),
        false,
    )
    .unwrap();
    assert_eq!(plan.tls, Tls::Acme { email: None });
}

#[test]
fn refuses_what_is_not_a_hostname() {
    for bad in [
        "https://chat.example.com",
        "chat.example.com:8443",
        "203.0.113.5",
        "localhost",
        "chat example.com",
    ] {
        assert!(
            resolve(&answers(bad), &mut Unattended, PathBuf::new(), false).is_err(),
            "{bad}"
        );
    }
}

#[test]
fn voice_needs_livekit() {
    let mut wanted = answers("chat.example.com");
    wanted.voice = Some(true);
    assert!(resolve(&wanted, &mut Unattended, PathBuf::new(), false).is_err());
    assert!(
        resolve(&wanted, &mut Unattended, PathBuf::new(), true)
            .unwrap()
            .voice
    );
}

#[test]
fn proxy_modes() {
    let mut proxied = answers("chat.example.com");
    proxied.tls = Some("proxy".into());
    proxied.proxy = Some("cloudflare".into());
    let plan = resolve(&proxied, &mut Unattended, PathBuf::new(), false).unwrap();
    assert_eq!(plan.tls, Tls::Proxy { cloudflare: true });
    assert!(!plan.serves_https());
    proxied.proxy = Some("nginx".into());
    assert!(resolve(&proxied, &mut Unattended, PathBuf::new(), false).is_err());
    proxied.tls = Some("plain".into());
    assert!(resolve(&proxied, &mut Unattended, PathBuf::new(), false).is_err());
}

#[test]
fn flags_override_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("answers.toml");
    std::fs::write(
        &path,
        "hostname = \"a.example.com\"\nserver_name = \"A\"\nvoice = true\n",
    )
    .unwrap();
    let file = Answers::read(&path).unwrap();
    let flags = Answers {
        hostname: Some("b.example.com".into()),
        ..Answers::default()
    };
    let merged = file.overridden_by(flags);
    assert_eq!(merged.hostname.as_deref(), Some("b.example.com"));
    assert_eq!(
        (merged.server_name.as_deref(), merged.voice),
        (Some("A"), Some(true))
    );
    std::fs::write(&path, "hostnme = \"typo.example.com\"\n").unwrap();
    assert!(Answers::read(&path).is_err(), "unknown keys are errors");
}
