use proptest::prelude::*;
use toml::{Table, Value};

use super::loose;

fn text(text: &str) -> Value {
    Value::String(text.to_owned())
}

fn list<const N: usize>(items: [Value; N]) -> Value {
    Value::Array(Vec::from(items))
}

fn table<const N: usize>(entries: [(&str, Value); N]) -> Value {
    let entries = entries.map(|(key, value)| (key.to_owned(), value));
    Value::Table(Table::from_iter(entries))
}

#[test]
fn plain_text_is_itself() {
    for plain in [
        "Amigos",
        "https://chat.example.com",
        "/var/lib/partycast",
        "12h",
        "127.0.0.1:8480",
        "[::]:443",
        "172.18.0.0/16, ::1",
        "CF-Connecting-IP",
        "",
        "trueish",
        "a secret, with = signs and \"quotes\"",
    ] {
        assert_eq!(loose(plain), text(plain), "{plain}");
    }
    assert_eq!(loose("  padded "), text("padded"));
}

#[test]
fn booleans_and_numbers_are_read() {
    assert_eq!(loose("true"), Value::Boolean(true));
    assert_eq!(loose(" false  "), Value::Boolean(false));
    assert_eq!(loose("\"true\""), text("true"));
    assert_eq!(loose("7"), Value::Integer(7));
    assert_eq!(loose(" -2"), Value::Integer(-2));
    assert_eq!(loose("-0"), Value::Integer(0));
    assert_eq!(loose("1.2"), Value::Float(1.2));
    assert_eq!(loose("\"7\""), text("7"));
    // Too large for an integer, as a secret of digits is.
    let digits = "12345678901234567890123456789012";
    assert_eq!(loose(digits), text(digits));
}

#[test]
fn quoted_strings_keep_their_spaces_and_read_escapes() {
    assert_eq!(loose("\" a  \""), text(" a  "));
    assert_eq!(loose("\"abc\\td\\n\""), text("abc\td\n"));
    assert_eq!(
        loose("\"\\n\\f\\b\\\\\\r\\\"\""),
        text("\n\u{c}\u{8}\\\r\"")
    );
    assert_eq!(loose("\"hi\\u1234there\""), text("hi\u{1234}there"));
    assert_eq!(loose("\"\\U0001F600\""), text("\u{1f600}"));
    assert_eq!(loose("'x'"), text("x"));
    for not_a_string in [
        "\"\\\"",
        "\"\\q\"",
        "\"\\u12\"",
        "\"\\UFFFFFFFF\"",
        "\"a\u{1}\"",
        "\"a\" b",
        "'xy'",
    ] {
        assert_eq!(loose(not_a_string), text(not_a_string), "{not_a_string}");
    }
}

#[test]
fn lists_and_tables_need_no_quotes() {
    let (one, two, three) = (Value::Integer(1), Value::Integer(2), Value::Integer(3));
    let nested = list([Value::Integer(-1)]);
    assert_eq!(
        loose("[invite, request]"),
        list([text("invite"), text("request")])
    );
    assert_eq!(
        loose("[\"invite\", \"request\"]"),
        list([text("invite"), text("request")])
    );
    assert_eq!(loose("[cloudflare]"), list([text("cloudflare")]));
    assert_eq!(loose("[]"), list([]));
    assert_eq!(loose("[1,2,3,]"), list([one.clone(), two, three]));
    assert_eq!(
        loose("[1,true,hi,\"a \"]"),
        list([one, Value::Boolean(true), text("hi"), text("a ")])
    );
    assert_eq!(loose("[[ -1],  hi ]"), list([nested, text("hi")]));
}

#[test]
fn tables_need_no_quotes_either() {
    let (one, two) = (Value::Integer(1), Value::Integer(2));
    assert_eq!(loose("{}"), table([]));
    assert_eq!(
        loose("{keep = 1, dir=/backups}"),
        table([("keep", one), ("dir", text("/backups"))])
    );
    assert_eq!(loose("{\"a.b\"=x}"), table([("a.b", text("x"))]));
    assert_eq!(
        loose("[{a=[ b ]},  hi ]"),
        list([table([("a", list([text("b")]))]), text("hi")])
    );
    assert_eq!(loose("{a=1,a=2}"), table([("a", two)]));
}

#[test]
fn what_only_looks_like_a_list_or_table_is_text() {
    for looks_like in [
        "[half a list",
        "[a]]",
        "[trueish]",
        "{ }",
        "{a}",
        "{=1}",
        "{a=1",
        "[a] b",
    ] {
        assert_eq!(loose(looks_like), text(looks_like), "{looks_like}");
    }
    let deep = format!("{}{}", "[".repeat(40), "]".repeat(40));
    assert_eq!(loose(&deep), text(&deep));
    let shallow = format!("{}{}", "[".repeat(30), "]".repeat(30));
    assert!(loose(&shallow).is_array());
}

proptest! {
    /// Text without the characters that mean something is itself, less the
    /// spaces around it, unless it reads as a boolean or a number.
    #[test]
    fn text_without_special_characters_is_itself(plain in "[a-zA-Z/:@ _-][a-zA-Z0-9/:@. _-]{0,40}") {
        let word = plain.trim();
        prop_assume!(!word.starts_with("true") && !word.starts_with("false"));
        prop_assume!(word.parse::<f64>().is_err());
        prop_assert_eq!(loose(&plain), text(plain.trim()));
    }

    /// Every text has a value: none is an error, and none panics.
    #[test]
    fn any_text_has_a_value(any in "\\PC*|[\\[\\]{}\",'=\\\\a-z0-9. \\x00-\\x1f\u{e9}]*") {
        loose(&any);
    }
}
