#![allow(
    clippy::result_large_err,
    reason = "figment::Jail fixes the closure's error type"
)]
use std::path::Path;
use std::time::Duration;

use figment::Jail;

use crate::client_ip::AddressSet;
use crate::media::MediaFeatures;

use super::{Config, Storage};

#[test]
fn environment_overrides_file_and_ignores_the_config_path() {
    Jail::expect_with(|jail| {
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"data\"\nserver_name = \"File\"",
        )?;
        jail.set_env("PARTYCAST_CONFIG", "partycast.toml");
        jail.set_env("PARTYCAST_SERVER_NAME", "Env");
        let config = Config::load(Some("partycast.toml".as_ref())).map_err(|e| e.to_string())?;
        assert_eq!(config.server_name, "Env");
        Ok(())
    });
}

#[test]
fn livekit_modes_parse_and_secrets_stay_out_of_debug_output() {
    Jail::expect_with(|jail| {
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\n[livekit]\nmode = \"external\"\n\
             url = \"http://livekit:7880\"\napi_key = \"k\"\napi_secret = \"hunter2-hunter2-hunter2-hunter2-0\"",
        )?;
        jail.set_env("PARTYCAST_MEDIA__VOICE", "true");
        let load = || Config::load(Some("partycast.toml".as_ref())).map_err(|e| e.to_string());
        let config = load()?;
        let livekit = config.livekit();
        assert!(matches!(
            livekit,
            Ok(Some(super::LiveKitConfig::External(_)))
        ));
        assert!(!format!("{config:?}").contains("hunter2"));
        jail.set_env("PARTYCAST_LIVEKIT__WEBHOOK_API_KEY", "hooks");
        assert!(load().is_err(), "a webhook key needs its secret");
        let secret = "hooks-throwaway-secret-0123456789";
        jail.set_env("PARTYCAST_LIVEKIT__WEBHOOK_API_SECRET", secret);
        load()?;
        jail.set_env("PARTYCAST_LIVEKIT__URL", "https://livekit.example");
        assert!(load().is_err(), "the API client speaks plain HTTP");
        jail.set_env("PARTYCAST_LIVEKIT__MODE", "managed");
        assert!(
            load().is_err(),
            "external-only keys are rejected in managed mode"
        );
        Ok(())
    });
}

#[test]
fn a_chat_only_server_reads_nothing_of_livekit() {
    Jail::expect_with(|jail| {
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\n\
             [livekit]\nmode = \"carrier pigeon\"",
        )?;
        let load = || Config::load(Some("partycast.toml".as_ref()));
        let config = load().map_err(|e| e.to_string())?;
        assert_eq!(config.features(), MediaFeatures::CHAT_ONLY);
        assert!(config.livekit().map_err(|e| e.to_string())?.is_none());
        jail.set_env("PARTYCAST_MEDIA__CAMERA", "true");
        assert!(load().is_err(), "a camera needs voice");
        jail.set_env("PARTYCAST_MEDIA__VOICE", "true");
        assert!(load().is_err(), "voice reads [livekit], which is invalid");
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"",
        )?;
        let missing = load().map_err(|e| format!("{e:#}")).unwrap_err();
        assert!(missing.contains("needs a [livekit] section"), "{missing}");
        Ok(())
    });
}

#[test]
fn download_url_must_be_https() {
    Jail::expect_with(|jail| {
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"",
        )?;
        let load = || Config::load(Some("partycast.toml".as_ref()));
        assert_eq!(load().map_err(|e| e.to_string())?.download_url, None);
        jail.set_env("PARTYCAST_DOWNLOAD_URL", "https://example.com/partycast");
        let config = load().map_err(|e| e.to_string())?;
        assert_eq!(
            config.download_url.as_deref(),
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
            jail.set_env("PARTYCAST_DOWNLOAD_URL", bad);
            assert!(load().is_err(), "{bad}");
        }
        Ok(())
    });
}

#[test]
fn update_checks_are_on_unless_turned_off() {
    Jail::expect_with(|jail| {
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"",
        )?;
        let load = || Config::load(Some("partycast.toml".as_ref())).map_err(|e| e.to_string());
        assert!(load()?.update_check);
        jail.set_env("PARTYCAST_UPDATE_CHECK", "false");
        assert!(!load()?.update_check);
        jail.set_env("PARTYCAST_UPDATE_CHECK", "maybe");
        assert!(load().is_err());
        Ok(())
    });
}

#[test]
fn unknown_keys_are_errors() {
    Jail::expect_with(|jail| {
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\nlisten_port = 1",
        )?;
        assert!(Config::load(Some("partycast.toml".as_ref())).is_err());
        Ok(())
    });
}

#[test]
fn backup_settings_come_from_nested_variables_and_the_passphrase_is_not_a_key() {
    Jail::expect_with(|jail| {
        jail.set_env("PARTYCAST_ORIGIN", "https://a.example");
        jail.set_env("PARTYCAST_DATA_DIR", "/data");
        jail.set_env("PARTYCAST_SERVER_NAME", "n");
        jail.set_env("PARTYCAST_BACKUP__INTERVAL", "12h");
        jail.set_env("PARTYCAST_BACKUP__KEEP", "3");
        jail.set_env("PARTYCAST_BACKUP__DIR", "/backups");
        jail.set_env("PARTYCAST_BACKUP_PASSPHRASE", "throwaway");
        jail.set_env("PARTYCAST_BACKUP_PASSPHRASE_FILE", "/run/secrets/x");
        let config = Config::load(None).map_err(|e| format!("{e:#}"))?;
        assert_eq!(config.backup.interval.0, Some(Duration::from_hours(12)));
        assert_eq!(config.backup.keep.get(), 3);
        assert_eq!(config.backup.dir.as_deref(), Some(Path::new("/backups")));
        jail.set_env("PARTYCAST_BACKUP__KEEP", "0");
        assert!(Config::load(None).is_err(), "keep must be at least 1");
        Ok(())
    });
}

#[test]
fn storage_needs_only_the_data_directory() {
    Jail::expect_with(|jail| {
        jail.set_env("PARTYCAST_DATA_DIR", "/data");
        jail.set_env("PARTYCAST_LISTEN", "not an address");
        let storage = Storage::load(None).map_err(|e| format!("{e:#}"))?;
        assert_eq!(storage.data_dir, Path::new("/data"));
        assert_eq!(storage.backup.interval, crate::backup::Interval::default());
        Ok(())
    });
}

/// Loads `partycast.toml`, which turns voice on with an external LiveKit
/// whose keys the environment gives.
fn load_voice(jail: &mut Jail) -> impl Fn() -> Result<Config, String> + use<> {
    jail.create_file(
        "partycast.toml",
        "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\n\
         [media]\nvoice = true\n[livekit]\nmode = \"external\"\nurl = \"http://livekit:7880\"",
    )
    .unwrap();
    || Config::load(Some("partycast.toml".as_ref())).map_err(|e| format!("{e:#}"))
}

#[test]
fn livekit_api_keys_must_be_named_and_secrets_long() {
    Jail::expect_with(|jail| {
        let load = load_voice(jail);
        let long = "a".repeat(super::MIN_SECRET_BYTES);
        jail.set_env("PARTYCAST_LIVEKIT__API_KEY", "server");
        jail.set_env("PARTYCAST_LIVEKIT__API_SECRET", "");
        assert!(
            load().unwrap_err().contains("api_secret is shorter"),
            "an unset secret"
        );
        jail.set_env("PARTYCAST_LIVEKIT__API_SECRET", &long[1..]);
        assert!(load().is_err(), "one byte short");
        jail.set_env("PARTYCAST_LIVEKIT__API_SECRET", &long);
        load()?;
        jail.set_env("PARTYCAST_LIVEKIT__API_KEY", " ");
        assert!(load().unwrap_err().contains("api_key is empty"));
        Ok(())
    });
}

#[test]
fn livekit_webhook_keys_must_be_named_and_secrets_long() {
    Jail::expect_with(|jail| {
        let load = load_voice(jail);
        let long = "a".repeat(super::MIN_SECRET_BYTES);
        jail.set_env("PARTYCAST_LIVEKIT__API_KEY", "server");
        jail.set_env("PARTYCAST_LIVEKIT__API_SECRET", &long);
        jail.set_env("PARTYCAST_LIVEKIT__WEBHOOK_API_KEY", "hooks");
        jail.set_env("PARTYCAST_LIVEKIT__WEBHOOK_API_SECRET", "short");
        assert!(
            load()
                .unwrap_err()
                .contains("webhook_api_secret is shorter")
        );
        jail.set_env("PARTYCAST_LIVEKIT__WEBHOOK_API_SECRET", &long);
        load()?;
        jail.set_env("PARTYCAST_LIVEKIT__WEBHOOK_API_KEY", "");
        assert!(load().unwrap_err().contains("webhook_api_key is empty"));
        Ok(())
    });
}

#[test]
fn livekit_secrets_padded_with_nul_characters_are_refused() {
    // HS256 pads its key with zero bytes: `a` and 31 NULs is the key `a`.
    // Only a file can write one; variables cannot hold a NUL.
    Jail::expect_with(|jail| {
        let long = "a".repeat(super::MIN_SECRET_BYTES);
        let padded = format!("a{}", r"\u0000".repeat(super::MIN_SECRET_BYTES - 1));
        let write = |jail: &mut Jail, api: &str, webhook: &str| {
            jail.create_file(
                "partycast.toml",
                &format!(
                    "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\n\
                     [media]\nvoice = true\n[livekit]\nmode = \"external\"\n\
                     url = \"http://livekit:7880\"\napi_key = \"server\"\napi_secret = \"{api}\"\n\
                     webhook_api_key = \"hooks\"\nwebhook_api_secret = \"{webhook}\""
                ),
            )
            .unwrap();
            Config::load(Some("partycast.toml".as_ref())).map_err(|e| format!("{e:#}"))
        };
        assert!(
            write(jail, &padded, &long)
                .unwrap_err()
                .contains("livekit.api_secret contains a NUL character")
        );
        assert!(
            write(jail, &long, &padded)
                .unwrap_err()
                .contains("livekit.webhook_api_secret contains a NUL character")
        );
        write(jail, &long, &long)?;
        Ok(())
    });
}

#[test]
fn client_address_settings_come_from_variables() {
    Jail::expect_with(|jail| {
        jail.set_env("PARTYCAST_ORIGIN", "https://a.example");
        jail.set_env("PARTYCAST_DATA_DIR", "/data");
        jail.set_env("PARTYCAST_SERVER_NAME", "n");
        let load = || Config::load(None).map_err(|e| format!("{e:#}"));
        assert_eq!(load()?.trusted_proxies, AddressSet::private());
        jail.set_env("PARTYCAST_TRUSTED_PROXIES", "172.18.0.0/16, ::1");
        jail.set_env("PARTYCAST_CLIENT_IP_HEADER", "CF-Connecting-IP");
        let missing = load().unwrap_err();
        assert!(
            missing.contains("needs client_ip_header_sources"),
            "{missing}"
        );
        jail.set_env("PARTYCAST_CLIENT_IP_HEADER_SOURCES", "[cloudflare]");
        let config = load()?;
        assert_eq!(config.trusted_proxies, "172.18.0.0/16,::1".parse().unwrap());
        assert_eq!(
            config.client_ip_header_sources,
            Some(AddressSet::cloudflare())
        );
        jail.set_env("PARTYCAST_CLIENT_IP_HEADER", "X-Forwarded-For");
        assert!(
            load()
                .unwrap_err()
                .contains("does not apply to X-Forwarded-For")
        );
        Ok(())
    });
}

#[test]
fn client_address_settings_check_each_other() {
    Jail::expect_with(|jail| {
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\n\
             trusted_proxies = [\"loopback\"]\nclient_ip_header_sources = [\"cloudflare\"]",
        )?;
        let load = || Config::load(Some("partycast.toml".as_ref())).map_err(|e| format!("{e:#}"));
        assert!(load().unwrap_err().contains("needs a client_ip_header"));
        jail.set_env("PARTYCAST_CLIENT_IP_HEADER", "not a header");
        assert!(load().unwrap_err().contains("is not a header name"));
        jail.set_env("PARTYCAST_CLIENT_IP_HEADER", "CF-Connecting-IP");
        assert_eq!(load()?.trusted_proxies, "loopback".parse().unwrap());
        jail.set_env(
            "PARTYCAST_CLIENT_IP_HEADER_SOURCES",
            "cloudflare, 10.0.0.1/8",
        );
        assert!(load().unwrap_err().contains("bits set past its prefix"));
        Ok(())
    });
}

#[test]
fn empty_address_lists_are_errors() {
    Jail::expect_with(|jail| {
        jail.set_env("PARTYCAST_ORIGIN", "https://a.example");
        jail.set_env("PARTYCAST_DATA_DIR", "/data");
        jail.set_env("PARTYCAST_SERVER_NAME", "n");
        let load = || Config::load(None).map_err(|e| format!("{e:#}"));
        jail.set_env("PARTYCAST_TRUSTED_PROXIES", "");
        assert!(load().unwrap_err().contains("the list is empty"));
        jail.set_env("PARTYCAST_TRUSTED_PROXIES", "loopback");
        jail.set_env("PARTYCAST_CLIENT_IP_HEADER", "CF-Connecting-IP");
        jail.set_env("PARTYCAST_CLIENT_IP_HEADER_SOURCES", "");
        assert!(load().unwrap_err().contains("the list is empty"));
        Ok(())
    });
}

#[test]
fn a_server_configured_with_open_refuses_to_start_and_says_why() {
    Jail::expect_with(|jail| {
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\n\
             access = [\"invite\", \"request\", \"password\"]",
        )?;
        let load = || Config::load(Some("partycast.toml".as_ref()));
        assert_eq!(load().map_err(|e| e.to_string())?.access.len(), 3);
        jail.set_env("PARTYCAST_ACCESS", "[\"invite\", \"open\"]");
        let error = format!("{:#}", load().expect_err("open is refused"));
        assert!(
            error.contains("`open`") && error.contains("`request`"),
            "{error}"
        );
        Ok(())
    });
}

#[test]
fn watch_links_are_off_by_default_and_need_screen_sharing() {
    Jail::expect_with(|jail| {
        jail.create_file(
            "partycast.toml",
            "origin = \"https://a.example\"\ndata_dir = \"d\"\nserver_name = \"n\"\n[livekit]\n\
             mode = \"external\"\nurl = \"http://livekit:7880\"\napi_key = \"k\"\n\
             api_secret = \"hunter2-hunter2-hunter2-hunter2-0\"",
        )?;
        jail.set_env("PARTYCAST_MEDIA__VOICE", "true");
        let load = || Config::load(Some("partycast.toml".as_ref()));
        assert!(!load().map_err(|e| e.to_string())?.features().watch_links);
        jail.set_env("PARTYCAST_MEDIA__WATCH_LINKS", "true");
        let config = load().map_err(|e| e.to_string())?;
        assert!(config.features().watch_links);
        assert_eq!(config.media.watch_guests(), 10);
        jail.set_env("PARTYCAST_MEDIA__WATCH_GUESTS", "51");
        assert!(load().is_err(), "at most 50 guests");
        jail.set_env("PARTYCAST_MEDIA__WATCH_GUESTS", "50");
        jail.set_env("PARTYCAST_MEDIA__SCREEN_SHARE", "false");
        assert!(load().is_err(), "watch links need screen sharing");
        Ok(())
    });
}
