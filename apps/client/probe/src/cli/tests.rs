use clap::CommandFactory;
use proptest::prelude::*;

use super::*;

fn parse(args: &[&str]) -> Result<Cli, clap::Error> {
    Cli::try_parse_from(std::iter::once("partycast-media-probe").chain(args.iter().copied()))
}

fn share(args: &[&str]) -> ShareArgs {
    let mut all = vec!["share"];
    all.extend_from_slice(args);
    match parse(&all).unwrap().command {
        Command::Share(share) => share,
        other => panic!("not share: {other:?}"),
    }
}

#[test]
fn the_definition_is_consistent() {
    Cli::command().debug_assert();
}

#[test]
fn share_defaults_to_the_high_preset_on_the_screen() {
    let args = share(&[]);
    assert_eq!(args.source, Source::Screen);
    assert_eq!(args.seconds, 60);
    assert_eq!(args.settings(), Ok(ShareSettings::partycast(12_000_000)));
    assert_eq!(args.connection.url, "ws://127.0.0.1:7880");
}

#[test]
fn share_takes_the_smoke_runs_settings() {
    let args = share(&[
        "--source",
        "pattern",
        "--seconds",
        "10",
        "--width",
        "640",
        "--height",
        "360",
        "--fps",
        "30",
        "--codec",
        "vp8",
    ]);
    let settings = args.settings().unwrap();
    assert_eq!(args.source, Source::Pattern);
    assert_eq!(
        settings.size,
        Size {
            width: 640,
            height: 360
        }
    );
    assert_eq!((settings.fps, settings.codec), (30, VideoCodec::Vp8));
}

#[test]
fn a_token_is_never_taken_on_the_command_line() {
    for flag in ["--token", "--secret", "--api-secret", "--api-key"] {
        assert!(parse(&["share", flag, "x"]).is_err(), "{flag}");
    }
}

#[test]
fn counts_out_of_range_are_refused() {
    assert!(parse(&["watch", "--max", "0"]).is_err());
    assert!(parse(&["watch", "--max", "17"]).is_err());
    assert!(parse(&["voice", "--seconds", "0"]).is_err());
    assert!(
        parse(&["measure", "--seconds", "5"]).is_err(),
        "measure needs --process"
    );
    assert!(parse(&["share", "--codec", "h265"]).is_err());
}

#[test]
fn without_a_token_file_the_development_key_signs() {
    let connection = Connection {
        url: String::new(),
        room: "r".into(),
        identity: None,
        token_file: None,
    };
    assert!(connection.token("me", 10).is_ok());
}

#[test]
fn a_missing_token_file_names_the_path_and_not_a_token() {
    let path =
        std::env::temp_dir().join(format!("partycast-probe-no-token-{}", std::process::id()));
    let connection = Connection {
        url: String::new(),
        room: "r".into(),
        identity: None,
        token_file: Some(path.clone()),
    };
    let error = connection.token("me", 10).unwrap_err().to_string();
    assert!(error.contains(&path.display().to_string()), "{error}");
}

proptest! {
    #[test]
    fn a_default_identity_is_plain_and_names_the_command(host in "\\PC{0,30}", pid in any::<u32>()) {
        let connection = Connection { url: String::new(), room: "r".into(), identity: None, token_file: None };
        let identity = connection.identity("watch", &host, pid);
        prop_assert!(identity.starts_with("watch-"));
        let ending = format!("-{pid}");
        prop_assert!(identity.ends_with(&ending));
        prop_assert!(identity.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'));
    }

    #[test]
    fn a_given_identity_is_kept(identity in "\\PC{1,30}", host in "[a-z]{0,8}") {
        let connection = Connection { url: String::new(), room: "r".into(), identity: Some(identity.clone()), token_file: None };
        prop_assert_eq!(connection.identity("share", &host, 1), identity);
    }

    #[test]
    fn share_sizes_are_checked_after_parsing(width in 0u32..9000, height in 0u32..5000) {
        let args = share(&["--width", &width.to_string(), "--height", &height.to_string()]);
        let valid = (16..=7680).contains(&width) && width % 2 == 0 && (16..=4320).contains(&height) && height % 2 == 0;
        prop_assert_eq!(args.settings().is_ok(), valid);
    }
}
