use std::fs;
use std::path::Path;

use super::{BaseThemes, Color, Library, Role, Scheme, Theme, ThemeError};

fn bases() -> BaseThemes {
    let library = Library::built_in().unwrap();
    let find = |id: &str| {
        library
            .themes()
            .iter()
            .find(|theme| theme.id == id)
            .unwrap()
            .clone()
    };
    BaseThemes {
        dark: find("partycast-dark"),
        light: find("partycast-light"),
    }
}

fn parse(text: &str) -> Result<Theme, ThemeError> {
    Theme::parse(text, Some(&bases()))
}

fn refused(text: &str) -> (String, String) {
    match parse(text) {
        Err(ThemeError::Invalid { key, problem }) => (key, problem),
        other => panic!("expected a refusal that names a key, got {other:?}"),
    }
}

const MINIMAL: &str = r#"{ "format": 1, "id": "mine", "name": "Mine", "scheme": "dark" }"#;

fn with(extra: &str) -> String {
    MINIMAL.replacen(" }", &format!(", {extra} }}"), 1)
}

#[test]
fn every_theme_file_the_app_ships_is_built_in() {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../desktop/themes");
    let mut files: Vec<String> = fs::read_dir(directory)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter_map(|name| name.strip_suffix(".json").map(str::to_owned))
        .collect();
    let mut built_in: Vec<String> = Library::built_in()
        .unwrap()
        .themes()
        .iter()
        .map(|theme| theme.id.clone())
        .collect();
    files.sort();
    built_in.sort();
    assert_eq!(built_in, files);
}

#[test]
fn a_new_install_starts_with_partycast_classic() {
    let library = Library::built_in().unwrap();
    assert_eq!(library.default_theme().id, "partycast-classic");
    assert_eq!(library.themes()[1].id, "partycast-dark");
}

#[test]
fn a_built_in_theme_has_the_colours_its_file_gives() {
    let dark = bases().dark;
    assert_eq!(dark.name, "PartyCast Dark");
    assert_eq!(dark.scheme, Scheme::Dark);
    assert_eq!(
        dark.colors.get(Role::BackgroundApp),
        Color::rgb(0x12, 0x0f, 0x19)
    );
    assert_eq!(dark.colors.get(Role::TextNormal).to_string(), "#f2edfa");
    assert_eq!(dark.fonts.ui[0], "Figtree Variable");
    assert!((dark.sizes.sm - 0.875).abs() < f32::EPSILON);
    assert_eq!((dark.radii.sm, dark.radii.md, dark.radii.lg), (6, 10, 18));
}

#[test]
fn what_a_theme_leaves_out_comes_from_the_base_theme_of_its_scheme() {
    let mine = parse(MINIMAL).unwrap();
    let dark = bases().dark;
    assert_eq!(mine.id, "mine");
    for &role in Role::ALL {
        // A role added later follows the role it inherits, here the base's own.
        let from = role.inherits().unwrap_or(role);
        assert_eq!(
            mine.colors.get(role),
            dark.colors.get(from),
            "{}",
            role.path()
        );
    }
    assert_eq!(
        (mine.fonts, mine.sizes, mine.density, mine.radii),
        (dark.fonts, dark.sizes, dark.density, dark.radii)
    );
    let light = parse(&MINIMAL.replace("dark", "light")).unwrap();
    assert_eq!(
        light.colors.get(Role::TextNormal),
        bases().light.colors.get(Role::TextNormal)
    );
}

#[test]
fn a_role_added_later_takes_its_value_from_the_same_theme() {
    let colors = r##""colors": { "background": { "app": "#010203" }, "status": { "danger": "rgb(9, 8, 7)" } }"##;
    let mine = parse(&with(colors)).unwrap();
    assert_eq!(mine.colors.get(Role::BackgroundRail), Color::rgb(1, 2, 3));
    assert_eq!(mine.colors.get(Role::StatusWarning), Color::rgb(9, 8, 7));
    assert_eq!(mine.colors.get(Role::StatusLive), Color::rgb(9, 8, 7));
    // Unless the theme sets it, and one that sets neither takes the base's other role.
    let rail = r##""colors": { "background": { "app": "#010203", "rail": "#040506" } }"##;
    assert_eq!(
        parse(&with(rail)).unwrap().colors.get(Role::BackgroundRail),
        Color::rgb(4, 5, 6)
    );
    let base = bases().dark;
    assert_eq!(
        parse(MINIMAL).unwrap().colors.get(Role::AccentSoft),
        base.colors.get(Role::BackgroundRaised)
    );
}

#[test]
fn a_theme_carries_nothing_the_format_does_not_know() {
    assert!(matches!(
        parse(&with(r#""css": "body {}""#)),
        Err(ThemeError::Document(_))
    ));
    assert!(matches!(
        parse(&with(r#""radii": { "xl": 4 }"#)),
        Err(ThemeError::Document(_))
    ));
    assert!(matches!(parse("not json"), Err(ThemeError::Document(_))));
    assert_eq!(refused(&with(r#""colors": { "glow": {} }"#)).0, "colors");
    assert_eq!(
        refused(&with(r##""colors": { "text": { "shadow": "#000" } }"##)),
        ("colors.text".to_owned(), "unknown key shadow".to_owned())
    );
    assert_eq!(refused(&MINIMAL.replace("1,", "2,")).0, "format");
}

#[test]
fn a_colour_is_written_exactly() {
    for value in [
        "red",
        " #fff",
        "#fff ",
        "RGB(1, 2, 3)",
        "url(#fff)",
        "rgb(256, 0, 0)",
        "",
    ] {
        let colors = format!(r#""colors": {{ "text": {{ "normal": "{value}" }} }}"#);
        assert_eq!(refused(&with(&colors)).0, "colors.text.normal", "{value:?}");
    }
}

#[test]
fn sizes_and_radii_stay_within_their_bounds_and_sizes_grow() {
    assert_eq!(refused(&with(r#""type": { "xs": 0.5 }"#)).0, "type.xs");
    assert_eq!(refused(&with(r#""type": { "xl": 3.1 }"#)).0, "type.xl");
    assert_eq!(
        refused(&with(r#""type": { "sm": 1.1, "md": 1.0 }"#)).0,
        "type"
    );
    assert_eq!(refused(&with(r#""radii": { "sm": 13 }"#)).0, "radii.sm");
    assert_eq!(refused(&with(r#""fonts": { "ui": [] }"#)).0, "fonts.ui");
    let mine = parse(&with(r#""type": { "md": 1.2 }, "radii": { "lg": 0 }"#)).unwrap();
    assert!((mine.sizes.md - 1.2).abs() < f32::EPSILON);
    assert_eq!(mine.radii.lg, 0);
}

#[test]
fn a_base_theme_must_leave_nothing_out() {
    match Theme::parse(MINIMAL, None) {
        Err(ThemeError::Invalid { key, .. }) => assert_eq!(key, "colors.background.app"),
        other => panic!("expected a refusal, got {other:?}"),
    }
}
