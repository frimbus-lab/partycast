use super::{EN, Locale, PT_BR, negotiate, quality};

#[test]
fn english_is_the_fallback() {
    for header in [
        None,
        Some(""),
        Some("fr-FR, de;q=0.9"),
        Some("*"),
        Some(",;,"),
    ] {
        assert_eq!(negotiate(header), Locale::En, "{header:?}");
    }
}

#[test]
fn any_portuguese_gets_brazilian_portuguese() {
    for header in ["pt-BR", "pt", "PT-pt", "fr, pt-BR;q=0.5", "pt-br;q=1.000"] {
        assert_eq!(negotiate(Some(header)), Locale::PtBr, "{header}");
    }
}

#[test]
fn the_highest_weight_wins_and_ties_go_to_the_first() {
    assert_eq!(negotiate(Some("en;q=0.8, pt-BR;q=0.9")), Locale::PtBr);
    assert_eq!(negotiate(Some("pt-BR;q=0.5, en-US;q=0.51")), Locale::En);
    assert_eq!(negotiate(Some("pt-BR, en")), Locale::PtBr);
    assert_eq!(negotiate(Some("en-GB, pt-BR")), Locale::En);
    assert_eq!(negotiate(Some("en;q=0.7, pt;Q=0.7")), Locale::En);
}

#[test]
fn excluded_and_malformed_entries_are_ignored() {
    assert_eq!(negotiate(Some("pt-BR;q=0, en;q=0.1")), Locale::En);
    assert_eq!(negotiate(Some("pt-BR;q=2, en;q=0.1")), Locale::En);
    assert_eq!(negotiate(Some("pt-BR;q=abc")), Locale::En);
    assert_eq!(negotiate(Some("en;q=0.0001, pt")), Locale::PtBr);
}

#[test]
fn weights_parse_in_thousandths() {
    let cases = [
        ("1", Some(1000)),
        ("1.000", Some(1000)),
        ("0.5", Some(500)),
        ("0.25", Some(250)),
        ("0", Some(0)),
        ("1.5", None),
        ("0.1234", None),
        (".5", None),
        ("0.-1", None),
        ("", None),
    ];
    for (value, expected) in cases {
        assert_eq!(quality(value), expected, "{value:?}");
    }
}

#[test]
fn every_locale_has_the_same_texts() {
    let keys = |table: &[(&'static str, &str)]| table.iter().map(|&(k, _)| k).collect::<Vec<_>>();
    assert_eq!(keys(EN), keys(PT_BR));
    assert_eq!(Locale::PtBr.text("open"), Some("Abrir no PartyCast"));
    assert_eq!(Locale::En.text("missing"), None);
}
