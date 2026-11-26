use serde_json::{Value, json};

use super::{escape, mentions, parse};

fn blocks(content: &str) -> Value {
    serde_json::to_value(parse(content)).unwrap()
}

fn text(text: &str) -> Value {
    json!({ "type": "text", "text": text })
}

#[test]
fn escaping_covers_every_ascii_punctuation_character() {
    assert_eq!(escape("a*b_c é!"), "a\\*b\\_c é\\!");
    let punctuation: String = (0..128_u8)
        .map(char::from)
        .filter(char::is_ascii_punctuation)
        .collect();
    let paragraph = json!([{ "type": "paragraph", "children": [text(&punctuation)] }]);
    assert_eq!(blocks(&escape(&punctuation)), paragraph);
}

#[test]
fn blocks_split_on_quotes_and_fences() {
    let expected = json!([
        { "type": "quote", "children": [text("q")] },
        { "type": "paragraph", "children": [text("p")] },
        { "type": "codeBlock", "language": "c++", "code": "x" },
        { "type": "quote", "children": [] },
    ]);
    assert_eq!(blocks("> q\np\n```c++\nx\n```\n>"), expected);
}

#[test]
fn language_names_are_limited() {
    let long = "a".repeat(32);
    let named = blocks(&format!("```{long}\nx\n```"));
    assert_eq!(named[0]["language"], long.as_str());
    let too_long = blocks(&format!("```{long}a\nx\n```"));
    assert_eq!(too_long[0]["type"], "paragraph");
    let symbols = blocks("```a+#._-9\nx\n```");
    assert_eq!(symbols[0]["language"], "a+#._-9");
}

#[test]
fn time_tokens_default_to_the_short_date_and_time() {
    let expected = json!({ "type": "time", "unix": 5, "style": "f" });
    assert_eq!(blocks("<t:5>")[0]["children"][0], expected);
    let longest = blocks("<t:999999999999> <@999999999999999>");
    assert_eq!(longest[0]["children"][0]["unix"], 999_999_999_999_u64);
    assert_eq!(longest[0]["children"][2]["id"], 999_999_999_999_999_u64);
}

#[test]
fn mentions_are_the_mention_nodes_once_each() {
    let content = "<@3> **<@1> ||<@3>||**\n> *<@2>* ~~<@4>~~ _<@5>_\n`<@6>` \\<@7>\n```\n<@8>\n```";
    assert_eq!(mentions(content), [3, 1, 2, 4, 5]);
    assert_eq!(mentions("no one <@007>"), [] as [u64; 0]);
}
