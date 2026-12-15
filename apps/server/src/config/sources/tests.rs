use serde::Deserialize;

use super::*;

#[derive(Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Written {
    name: String,
    #[serde(default)]
    on: bool,
    #[serde(default)]
    modes: Vec<String>,
    #[serde(default)]
    section: Section,
}

#[derive(Debug, Default, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Section {
    #[serde(default)]
    keep: u32,
    #[serde(default)]
    dir: Option<String>,
}

const FILE: &str = "name = \"file\"\n[section]\nkeep = 1\ndir = \"/file\"\n";

fn sources(file: Option<&str>, variables: &[(&str, &str)]) -> anyhow::Result<Sources> {
    let variables: Variables = variables.iter().copied().collect();
    Sources::merged(file.map(|text| ("partycast.toml", text)), &variables)
}

fn written(file: Option<&str>, variables: &[(&str, &str)]) -> Written {
    sources(file, variables).unwrap().parse().unwrap()
}

/// What is wrong with `file` and `variables`, as a host reads it.
fn problem(file: &str, variables: &[(&str, &str)]) -> String {
    let problem = sources(Some(file), variables).and_then(|sources| sources.parse::<Written>());
    format!("{:#}", problem.unwrap_err())
}

#[test]
fn a_variable_names_its_key_and_two_underscores_enter_a_section() {
    let path = |name: &str| key(name).map(|path| path.join("."));
    assert_eq!(
        path("PARTYCAST_SERVER_NAME").as_deref(),
        Some("server_name")
    );
    assert_eq!(
        path("PARTYCAST_BACKUP__KEEP").as_deref(),
        Some("backup.keep")
    );
    assert_eq!(path("PARTYCAST_A__B__C_D").as_deref(), Some("a.b.c_d"));
    assert_eq!(path("partycast_Listen").as_deref(), Some("listen"));
    for not_a_key in [
        "PARTYCAST_CONFIG",
        "PARTYCAST_BACKUP_PASSPHRASE",
        "PARTYCAST_BACKUP_PASSPHRASE_FILE",
        "partycast_config",
        "PARTYCAST_",
        "PARTYCAST___KEEP",
        "PARTYCAST_BACKUP__",
        "PARTYCAST",
        "PATH",
        "MY_PARTYCAST_LISTEN",
        "PÁRTYCAST_LISTEN",
    ] {
        assert_eq!(key(not_a_key), None, "{not_a_key}");
    }
}

#[test]
fn variables_override_the_file_key_by_key() {
    let file = written(Some(FILE), &[("PATH", "/bin"), ("PARTYCAST_CONFIG", "x")]);
    assert_eq!((file.name.as_str(), file.section.keep), ("file", 1));

    let both = written(
        Some(FILE),
        &[
            ("PARTYCAST_NAME", "variable"),
            ("PARTYCAST_ON", "true"),
            ("PARTYCAST_MODES", "[a, b]"),
            ("PARTYCAST_SECTION__KEEP", "2"),
        ],
    );
    assert_eq!(both.name, "variable");
    assert!(both.on);
    assert_eq!(both.modes, ["a", "b"]);
    assert_eq!(both.section.keep, 2);
    assert_eq!(
        both.section.dir.as_deref(),
        Some("/file"),
        "left as written"
    );

    let alone = written(None, &[("PARTYCAST_NAME", "variable")]);
    assert_eq!(alone.section, Section::default());
}

#[test]
fn a_section_in_one_variable_is_merged_and_a_key_of_its_own_wins() {
    let whole = ("PARTYCAST_SECTION", "{keep = 5}");
    let merged = written(Some(FILE), &[whole]);
    assert_eq!(merged.section.keep, 5);
    assert_eq!(merged.section.dir.as_deref(), Some("/file"));

    // In either order: the key of its own is the more specific.
    let key = ("PARTYCAST_SECTION__KEEP", "7");
    for variables in [[whole, key], [key, whole]] {
        assert_eq!(written(Some(FILE), &variables).section.keep, 7);
    }

    let replaced = written(Some("name = \"n\"\nsection = 3\n"), &[key]);
    assert_eq!(replaced.section.keep, 7, "a section replaces a value");
}

#[test]
fn a_wrong_value_names_its_key_and_where_it_was_written() {
    assert_eq!(
        problem("name = \"n\"\non = \"maybe\"\n", &[]),
        "on (in partycast.toml): invalid type: string \"maybe\", expected a boolean"
    );
    assert_eq!(
        problem(FILE, &[("PARTYCAST_ON", "maybe")]),
        "on (set by PARTYCAST_ON): invalid type: string \"maybe\", expected a boolean"
    );
    assert_eq!(
        problem(FILE, &[("PARTYCAST_SECTION__KEEP", "many")]),
        "section.keep (set by PARTYCAST_SECTION__KEEP): \
         invalid type: string \"many\", expected u32"
    );
    assert_eq!(
        problem(FILE, &[("PARTYCAST_SECTION", "{keep = many}")]),
        "section.keep (set by PARTYCAST_SECTION): invalid type: string \"many\", expected u32"
    );
    assert_eq!(
        problem(FILE, &[("PARTYCAST_SECTION__KEEP__DEEP", "1")]),
        "section.keep (set by PARTYCAST_SECTION__KEEP__DEEP): \
         invalid type: map, expected u32"
    );
    assert_eq!(
        problem(FILE, &[("PARTYCAST_MODES", "[a, 5]")]),
        "modes[1] (set by PARTYCAST_MODES): invalid type: integer `5`, expected a string"
    );
}

#[test]
fn an_unknown_key_names_where_it_was_written_and_a_missing_one_its_name() {
    assert_eq!(
        problem("name = \"n\"\n[section]\nkeeep = 1\n", &[]),
        "section.keeep (in partycast.toml): unknown field `keeep`, expected `keep` or `dir`"
    );
    assert_eq!(
        problem(FILE, &[("PARTYCAST_TEST_TRAY", "1")]),
        "test_tray (set by PARTYCAST_TEST_TRAY): unknown field `test_tray`, \
         expected one of `name`, `on`, `modes`, `section`"
    );
    assert_eq!(problem("on = true\n", &[]), "missing field `name`");
}

#[test]
fn a_file_that_is_not_toml_says_where_without_quoting_the_line() {
    let problem = problem("name = \"n\"\napi_secret = \"hunter2\n", &[]);
    assert!(
        problem.starts_with("partycast.toml is not valid TOML: line 2, column "),
        "{problem}"
    );
    assert!(!problem.contains("hunter2"), "{problem}");
    let first = sources(Some("= 1"), &[]).map(|_| ()).unwrap_err();
    assert!(
        first.to_string().contains("line 1, column 1: "),
        "{first:#}"
    );
}

#[test]
fn an_unparsed_section_is_read_when_asked_and_never_shown() {
    #[derive(Deserialize)]
    struct Outer {
        #[serde(default)]
        section: Unparsed,
    }
    let outer: Outer = sources(Some("[section]\nkeep = \"many\"\ndir = \"hunter2\"\n"), &[])
        .unwrap()
        .parse()
        .unwrap();
    assert!(outer.section.is_present());
    assert_eq!(format!("{:?}", outer.section), "Unparsed(<redacted>)");
    let problem = outer.section.parse::<Section>().unwrap_err();
    assert_eq!(
        problem.to_string(),
        "keep: invalid type: string \"many\", expected u32"
    );

    let absent: Outer = sources(Some(""), &[]).unwrap().parse().unwrap();
    assert!(!absent.section.is_present());
    assert_eq!(absent.section.parse::<Section>().unwrap(), None);
}
