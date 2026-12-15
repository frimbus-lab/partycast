use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

use crate::client_ip::AddressSet;
use crate::media::MediaFeatures;

use super::{Config, Sources, Storage, Variables};

/// What a server always needs.
const REQUIRED: &str = "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\n";

/// A configuration file and an environment, which a test changes step by
/// step. No test touches the environment of the process.
#[derive(Default)]
struct Host {
    file: Option<String>,
    variables: BTreeMap<String, String>,
}

impl Host {
    /// A host whose file holds [`REQUIRED`] and then `more`.
    fn with_file(more: &str) -> Self {
        Self {
            file: Some(format!("{REQUIRED}{more}")),
            variables: BTreeMap::new(),
        }
    }

    /// A host with no file, whose variables give [`REQUIRED`].
    fn with_variables() -> Self {
        let mut host = Self::default();
        host.set("PARTYCAST_ORIGIN", "https://a.example");
        host.set("PARTYCAST_DATA_DIR", "/data");
        host.set("PARTYCAST_SERVER_NAME", "n");
        host
    }

    fn set(&mut self, name: &str, value: &str) {
        self.variables.insert(name.to_owned(), value.to_owned());
    }

    fn sources(&self) -> Result<Sources, String> {
        let file = (self.file.as_deref()).map(|text| ("partycast.toml", text));
        let variables: Variables = self.variables.iter().collect();
        Sources::merged(file, &variables).map_err(|error| format!("{error:#}"))
    }

    fn load(&self) -> Result<Config, String> {
        Config::from_sources(&self.sources()?).map_err(|error| format!("{error:#}"))
    }

    fn storage(&self) -> Result<Storage, String> {
        Storage::from_sources(&self.sources()?).map_err(|error| format!("{error:#}"))
    }
}

#[test]
fn environment_overrides_file_and_ignores_the_config_path() {
    let mut host = Host::with_file("");
    host.set("PARTYCAST_CONFIG", "partycast.toml");
    assert_eq!(host.load().unwrap().server_name, "n");
    host.set("PARTYCAST_SERVER_NAME", "Env");
    assert_eq!(host.load().unwrap().server_name, "Env");
}

#[test]
fn the_file_is_read_from_its_path() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("partycast.toml");
    std::fs::write(&path, REQUIRED).unwrap();
    let variables = Variables::default();
    let sources = Sources::read(Some(&path), &variables).unwrap();
    assert_eq!(Config::from_sources(&sources).unwrap().server_name, "n");

    let absent = dir.path().join("absent.toml");
    let error = Sources::read(Some(&absent), &variables).map(|_| ());
    let error = format!("{:#}", error.unwrap_err());
    assert!(error.starts_with("cannot read "), "{error}");
    assert!(error.contains("absent.toml"), "{error}");
}

#[test]
fn livekit_modes_parse_and_secrets_stay_out_of_debug_output() {
    let mut host = Host::with_file(
        "[livekit]\nmode = \"external\"\nurl = \"http://livekit:7880\"\napi_key = \"k\"\n\
         api_secret = \"hunter2-hunter2-hunter2-hunter2-0\"",
    );
    host.set("PARTYCAST_MEDIA__VOICE", "true");
    let config = host.load().unwrap();
    let livekit = config.livekit();
    assert!(matches!(
        livekit,
        Ok(Some(super::LiveKitConfig::External(_)))
    ));
    assert!(!format!("{config:?}").contains("hunter2"));
    host.set("PARTYCAST_LIVEKIT__WEBHOOK_API_KEY", "hooks");
    assert!(host.load().is_err(), "a webhook key needs its secret");
    let secret = "hooks-throwaway-secret-0123456789";
    host.set("PARTYCAST_LIVEKIT__WEBHOOK_API_SECRET", secret);
    host.load().unwrap();
    host.set("PARTYCAST_LIVEKIT__URL", "https://livekit.example");
    assert!(host.load().is_err(), "the API client speaks plain HTTP");
    host.set("PARTYCAST_LIVEKIT__MODE", "managed");
    assert!(
        host.load().is_err(),
        "external-only keys are rejected in managed mode"
    );
}

#[test]
fn a_chat_only_server_reads_nothing_of_livekit() {
    let mut host = Host::with_file("[livekit]\nmode = \"carrier pigeon\"");
    let config = host.load().unwrap();
    assert_eq!(config.features(), MediaFeatures::CHAT_ONLY);
    assert!(config.livekit().unwrap().is_none());
    host.set("PARTYCAST_MEDIA__CAMERA", "true");
    assert!(host.load().is_err(), "a camera needs voice");
    host.set("PARTYCAST_MEDIA__VOICE", "true");
    let invalid = host.load().unwrap_err();
    assert!(invalid.contains("invalid [livekit] section"), "{invalid}");
    host.file = Some(REQUIRED.to_owned());
    let missing = host.load().unwrap_err();
    assert!(missing.contains("needs a [livekit] section"), "{missing}");
}

#[test]
fn download_url_must_be_https() {
    let mut host = Host::with_file("");
    assert_eq!(host.load().unwrap().download_url, None);
    host.set("PARTYCAST_DOWNLOAD_URL", "https://example.com/partycast");
    assert_eq!(
        host.load().unwrap().download_url.as_deref(),
        Some("https://example.com/partycast")
    );
    for bad in [
        "http://example.com",
        "javascript:alert(1)",
        "https://",
        "https://a b",
        "https:///no-host",
        "/releases",
        "github.com/frimbus-lab/partycast",
    ] {
        host.set("PARTYCAST_DOWNLOAD_URL", bad);
        assert!(host.load().is_err(), "{bad}");
    }
}

#[test]
fn update_checks_are_on_unless_turned_off() {
    let mut host = Host::with_file("");
    assert!(host.load().unwrap().update_check);
    host.set("PARTYCAST_UPDATE_CHECK", "false");
    assert!(!host.load().unwrap().update_check);
    host.set("PARTYCAST_UPDATE_CHECK", "maybe");
    assert!(host.load().is_err());
}

#[test]
fn unknown_keys_are_errors() {
    assert!(Host::with_file("listen_port = 1").load().is_err());
    let mut host = Host::with_file("");
    host.set("PARTYCAST_LISTEN_PORT", "1");
    assert!(host.load().is_err());
}

#[test]
fn backup_settings_come_from_nested_variables_and_the_passphrase_is_not_a_key() {
    let mut host = Host::with_variables();
    host.set("PARTYCAST_BACKUP__INTERVAL", "12h");
    host.set("PARTYCAST_BACKUP__KEEP", "3");
    host.set("PARTYCAST_BACKUP__DIR", "/backups");
    host.set("PARTYCAST_BACKUP_PASSPHRASE", "throwaway");
    host.set("PARTYCAST_BACKUP_PASSPHRASE_FILE", "/run/secrets/x");
    let config = host.load().unwrap();
    assert_eq!(config.backup.interval.0, Some(Duration::from_hours(12)));
    assert_eq!(config.backup.keep.get(), 3);
    assert_eq!(config.backup.dir.as_deref(), Some(Path::new("/backups")));
    host.set("PARTYCAST_BACKUP__KEEP", "0");
    assert!(host.load().is_err(), "keep must be at least 1");
}

#[test]
fn storage_needs_only_the_data_directory() {
    let mut host = Host::default();
    host.set("PARTYCAST_DATA_DIR", "/data");
    host.set("PARTYCAST_LISTEN", "not an address");
    let storage = host.storage().unwrap();
    assert_eq!(storage.data_dir, Path::new("/data"));
    assert_eq!(storage.backup.interval, crate::backup::Interval::default());
}

/// A host whose file turns voice on with an external LiveKit, whose keys
/// the environment gives.
fn voice_host() -> Host {
    Host::with_file(
        "[media]\nvoice = true\n[livekit]\nmode = \"external\"\nurl = \"http://livekit:7880\"",
    )
}

#[test]
fn livekit_api_keys_must_be_named_and_secrets_long() {
    let mut host = voice_host();
    let long = "a".repeat(super::MIN_SECRET_BYTES);
    host.set("PARTYCAST_LIVEKIT__API_KEY", "server");
    host.set("PARTYCAST_LIVEKIT__API_SECRET", "");
    assert!(
        host.load().unwrap_err().contains("api_secret is shorter"),
        "an unset secret"
    );
    host.set("PARTYCAST_LIVEKIT__API_SECRET", &long[1..]);
    assert!(host.load().is_err(), "one byte short");
    host.set("PARTYCAST_LIVEKIT__API_SECRET", &long);
    host.load().unwrap();
    host.set("PARTYCAST_LIVEKIT__API_KEY", " ");
    assert!(host.load().unwrap_err().contains("api_key is empty"));
}

#[test]
fn livekit_webhook_keys_must_be_named_and_secrets_long() {
    let mut host = voice_host();
    let long = "a".repeat(super::MIN_SECRET_BYTES);
    host.set("PARTYCAST_LIVEKIT__API_KEY", "server");
    host.set("PARTYCAST_LIVEKIT__API_SECRET", &long);
    host.set("PARTYCAST_LIVEKIT__WEBHOOK_API_KEY", "hooks");
    host.set("PARTYCAST_LIVEKIT__WEBHOOK_API_SECRET", "short");
    let short = host.load().unwrap_err();
    assert!(short.contains("webhook_api_secret is shorter"), "{short}");
    host.set("PARTYCAST_LIVEKIT__WEBHOOK_API_SECRET", &long);
    host.load().unwrap();
    host.set("PARTYCAST_LIVEKIT__WEBHOOK_API_KEY", "");
    assert!(
        host.load()
            .unwrap_err()
            .contains("webhook_api_key is empty")
    );
}

#[test]
fn livekit_secrets_padded_with_nul_characters_are_refused() {
    // HS256 pads its key with zero bytes: `a` and 31 NULs is the key `a`.
    // Only a file can write one; variables cannot hold a NUL.
    let long = "a".repeat(super::MIN_SECRET_BYTES);
    let padded = format!("a{}", r"\u0000".repeat(super::MIN_SECRET_BYTES - 1));
    let load = |api: &str, webhook: &str| {
        Host::with_file(&format!(
            "[media]\nvoice = true\n[livekit]\nmode = \"external\"\n\
             url = \"http://livekit:7880\"\napi_key = \"server\"\napi_secret = \"{api}\"\n\
             webhook_api_key = \"hooks\"\nwebhook_api_secret = \"{webhook}\""
        ))
        .load()
    };
    let api = load(&padded, &long).unwrap_err();
    assert!(
        api.contains("livekit.api_secret contains a NUL character"),
        "{api}"
    );
    let webhook = load(&long, &padded).unwrap_err();
    assert!(
        webhook.contains("livekit.webhook_api_secret contains a NUL character"),
        "{webhook}"
    );
    load(&long, &long).unwrap();
}

#[test]
fn client_address_settings_come_from_variables() {
    let mut host = Host::with_variables();
    assert_eq!(host.load().unwrap().trusted_proxies, AddressSet::private());
    host.set("PARTYCAST_TRUSTED_PROXIES", "172.18.0.0/16, ::1");
    host.set("PARTYCAST_CLIENT_IP_HEADER", "CF-Connecting-IP");
    let missing = host.load().unwrap_err();
    assert!(
        missing.contains("needs client_ip_header_sources"),
        "{missing}"
    );
    for sources in ["[cloudflare]", "cloudflare", "[\"cloudflare\"]"] {
        host.set("PARTYCAST_CLIENT_IP_HEADER_SOURCES", sources);
        let config = host.load().unwrap();
        assert_eq!(config.trusted_proxies, "172.18.0.0/16,::1".parse().unwrap());
        assert_eq!(
            config.client_ip_header_sources,
            Some(AddressSet::cloudflare()),
            "{sources}"
        );
    }
    host.set("PARTYCAST_CLIENT_IP_HEADER", "X-Forwarded-For");
    let needless = host.load().unwrap_err();
    assert!(
        needless.contains("does not apply to X-Forwarded-For"),
        "{needless}"
    );
}

#[test]
fn client_address_settings_check_each_other() {
    let mut host = Host::with_file(
        "trusted_proxies = [\"loopback\"]\nclient_ip_header_sources = [\"cloudflare\"]",
    );
    assert!(
        host.load()
            .unwrap_err()
            .contains("needs a client_ip_header")
    );
    host.set("PARTYCAST_CLIENT_IP_HEADER", "not a header");
    assert!(host.load().unwrap_err().contains("is not a header name"));
    host.set("PARTYCAST_CLIENT_IP_HEADER", "CF-Connecting-IP");
    assert_eq!(
        host.load().unwrap().trusted_proxies,
        "loopback".parse().unwrap()
    );
    host.set(
        "PARTYCAST_CLIENT_IP_HEADER_SOURCES",
        "cloudflare, 10.0.0.1/8",
    );
    assert!(
        host.load()
            .unwrap_err()
            .contains("bits set past its prefix")
    );
}

#[test]
fn empty_address_lists_are_errors() {
    let mut host = Host::with_variables();
    host.set("PARTYCAST_TRUSTED_PROXIES", "");
    assert!(host.load().unwrap_err().contains("the list is empty"));
    host.set("PARTYCAST_TRUSTED_PROXIES", "loopback");
    host.set("PARTYCAST_CLIENT_IP_HEADER", "CF-Connecting-IP");
    host.set("PARTYCAST_CLIENT_IP_HEADER_SOURCES", "");
    assert!(host.load().unwrap_err().contains("the list is empty"));
}

#[test]
fn a_server_configured_with_open_refuses_to_start_and_says_why() {
    let mut host = Host::with_file("access = [\"invite\", \"request\", \"password\"]");
    assert_eq!(host.load().unwrap().access.len(), 3);
    for open in ["[\"invite\", \"open\"]", "[invite, open]"] {
        host.set("PARTYCAST_ACCESS", open);
        let error = host.load().expect_err("open is refused");
        assert!(
            error.contains("`open`") && error.contains("`request`"),
            "{error}"
        );
    }
}

#[test]
fn watch_links_are_off_by_default_and_need_screen_sharing() {
    let mut host = Host::with_file(
        "[livekit]\nmode = \"external\"\nurl = \"http://livekit:7880\"\napi_key = \"k\"\n\
         api_secret = \"hunter2-hunter2-hunter2-hunter2-0\"",
    );
    host.set("PARTYCAST_MEDIA__VOICE", "true");
    assert!(!host.load().unwrap().features().watch_links);
    host.set("PARTYCAST_MEDIA__WATCH_LINKS", "true");
    let config = host.load().unwrap();
    assert!(config.features().watch_links);
    assert_eq!(config.media.watch_guests(), 10);
    host.set("PARTYCAST_MEDIA__WATCH_GUESTS", "51");
    assert!(host.load().is_err(), "at most 50 guests");
    host.set("PARTYCAST_MEDIA__WATCH_GUESTS", "50");
    host.set("PARTYCAST_MEDIA__SCREEN_SHARE", "false");
    assert!(host.load().is_err(), "watch links need screen sharing");
}
