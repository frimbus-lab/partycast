//! Prints the message formatting test vectors as JSON.
//!
//! `mise run vectors:check` regenerates `docs/spec/test-vectors/markdown-v1.json`
//! with this program and fails if the committed file differs. Every client's
//! parser must turn each `input` into its `blocks` (`docs/spec/chat.md` §6).

use std::fmt::Write as _;

use partycast_protocol::markdown::{Block, parse};
use serde::Serialize;

/// Each case's name and input, grouped by the rule they exercise.
const CASES: &[(&str, &str)] = &[
    ("plain text", "just words"),
    ("line breaks and blank lines are kept", "one\n\ntwo\n"),
    (
        "bold, italic and strikethrough",
        "**bold** *italic* _also italic_ ~~gone~~",
    ),
    ("bold italic", "***both***"),
    ("spoiler", "the end: ||everyone wins||"),
    ("unclosed spoiler", "||never revealed"),
    ("nested spans", "**bold *italic ~~struck~~* ||secret||**"),
    ("italic inside italic", "*a *b* c*"),
    (
        "a closing run closes the nearest open run of its mark",
        "**a ~~b** c~~",
    ),
    (
        "a closing run of another length closes nothing",
        "*a **b* c**",
    ),
    ("*** closes two runs", "**a *b*** and *a **b***"),
    ("* or ** closes part of a ***", "***a** b* and ***a* b**"),
    ("unused stars stay text", "*a *b*** and ***a* b"),
    (
        "an open *** counts as two levels until part of it closes",
        "***a* ~~b **c ||d *e*||**~~**",
    ),
    (
        "every step of a *** close needs the top of the stack",
        "**a ~~b *c***d",
    ),
    ("a run that could open or close", "a*b*c **x**y**z**"),
    (
        "a run that may open or close only closes the top run",
        "*a ~~b*c~~ d*",
    ),
    (
        "unmatched delimiters are text",
        "**open *and ~~never closed",
    ),
    (
        "delimiters must touch their content",
        "2 * 3 * 4 and ** spaced ** and a*b*c",
    ),
    (
        "punctuation inside a word",
        "a**\"b\"**c and **\"quoted\"** and **🎮**",
    ),
    (
        "other run lengths are text",
        "**** __init__ ~~~ ||| ~x~ |y|",
    ),
    (
        "underscores inside words are text",
        "snake_case_name and _word_s",
    ),
    ("spans stay on one line", "**one\ntwo**"),
    ("the nesting limit", "***~~**||deep||**~~***"),
    ("beyond the nesting limit", "***~~**||*deeper*||**~~***"),
    ("inline code", "run `cargo test` now"),
    (
        "code ignores markup and escapes",
        "`**not bold** \\` and ``a ` b``",
    ),
    (
        "code strips one space on each side",
        "`` `tick` `` and `  ` and ` a`",
    ),
    ("unclosed backticks are text", "a ``b` c"),
    ("code inside a spoiler", "||`secret()`||"),
    ("a mention inside code", "`<@12>`"),
    ("escapes", "\\*not italic\\* \\\\ \\a \\<@1> \\`code\\`"),
    ("a backslash at the end", "end\\"),
    ("mentions", "<@12> hi <@7>"),
    ("leading zeros are not mentions", "<@007> <@0>"),
    ("not mentions", "<@> <@x> <@1234567890123456> <@ 1> <@1"),
    (
        "time tokens",
        "<t:1700000000> <t:1700000000:t> <t:1700000000:T> <t:1700000000:d>",
    ),
    (
        "more time styles",
        "<t:0:D> <t:999999999999:f> <t:1:F> <t:1:R>",
    ),
    (
        "not time tokens",
        "<t:> <t:1:x> <t:1:RR> <t:1234567890123> <t:-1> <T:1>",
    ),
    (
        "links",
        "see https://example.com/path?q=1#top and HTTPS://EXAMPLE.COM",
    ),
    (
        "trailing punctuation is not part of a link",
        "https://a.example/x. https://b.example/y?! (https://c.example/z)",
    ),
    (
        "balanced parentheses stay in a link",
        "https://en.wikipedia.org/wiki/Rust_(language)",
    ),
    (
        "closing parentheses go while they outnumber opening ones",
        "https://x.example/a)b(c)",
    ),
    (
        "parentheses stay once they balance",
        "https://a.example/(b)) and https://b.example/(c)))",
    ),
    (
        "links stop at whitespace and angle brackets",
        "<https://a.example/x> https://b.example/<@1>",
    ),
    (
        "links stop at bidirectional formatting characters",
        "https://a.example/\u{202e}gpj.exe https://b.example\u{2066}x\u{2069} https://c.example\u{200f}",
    ),
    (
        "only https links",
        "http://a.example ftp://b.example mailto:c@example.com javascript:alert(1)",
    ),
    (
        "https is compared ASCII case-insensitively, so a long s is text",
        "httpſ://example.com https://ok.example",
    ),
    (
        "no link after a letter or digit, or without a host",
        "xhttps://a.example https:// https://.",
    ),
    (
        "no link syntax with hidden targets",
        "[click](https://example.com) <a href=\"https://x.example\">x</a>",
    ),
    (
        "spans around links",
        "*https://example.com/a_b_* ||https://example.com||",
    ),
    (
        "no HTML or other markdown",
        "<b>bold</b> # heading\n- item\n1. item\n![img](https://x.example/i.png)",
    ),
    ("quote", "> quoted\n> still quoted\nnot quoted"),
    (
        "quote markup and empty quote lines",
        "> **bold** in a quote\n>\n> after",
    ),
    (
        "not quotes",
        ">no space\n\\> escaped\n >indented\n>> double",
    ),
    ("quotes do not nest", "> > inner"),
    ("code block", "```\nlet x = 1;\n```"),
    ("code block with a language", "```rust\nfn main() {}\n```"),
    (
        "code block keeps markup and blank lines",
        "before\n```  py \n**x** \\*\n\n> y\n```   \nafter",
    ),
    ("empty code block", "```\n```"),
    ("unclosed code fence", "```js\nlet a;"),
    ("not a code fence", "```two words\nx\n```\n````\ny"),
    (
        "triple backticks on one line are inline code",
        "```inline code```",
    ),
    (
        "a fence closes at the first closing line",
        "```\na\n```\nb\n```",
    ),
    ("unicode", "**olá** _über_ ||🎮|| ~~日本~~"),
    ("whitespace other than spaces", "*\u{3000}x*\t**y**\u{a0}"),
    (
        "U+FEFF is not whitespace",
        "*\u{feff}x* https://a.example/\u{feff}b",
    ),
];

/// Cases too long to write out: the slowest inputs for a naive parser.
fn generated() -> Vec<(&'static str, String)> {
    vec![(
        "4000 characters of closing parentheses after a link",
        format!("https://a{}", ")".repeat(3991)),
    )]
}

/// The file, with its fields in this order.
#[derive(Serialize)]
struct Vectors {
    description: &'static str,
    version: u32,
    cases: Vec<Case>,
}

#[derive(Serialize)]
struct Case {
    name: &'static str,
    input: String,
    blocks: Vec<Block>,
}

fn main() {
    let written = CASES.iter().map(|&(name, input)| (name, input.to_owned()));
    let cases = written
        .chain(generated())
        .map(|(name, input)| Case {
            blocks: parse(&input),
            name,
            input,
        })
        .collect();
    let vectors = Vectors {
        description: "Message formatting of docs/spec/chat.md section 6, written by the \
            reference parser (crates/protocol/src/markdown). Every client's parser must turn \
            each input into exactly its blocks.",
        version: 1,
        cases,
    };
    let text = serde_json::to_string_pretty(&vectors).expect("vectors serialize");
    println!("{}", ascii(&text));
}

/// `json` with every character outside ASCII written as a `\u` escape, as in
/// the other vector files, so invisible and look-alike characters stand out.
/// Such characters only occur inside strings, where the escape is equivalent.
fn ascii(json: &str) -> String {
    let mut out = String::with_capacity(json.len());
    for c in json.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            for unit in c.encode_utf16(&mut [0; 2]) {
                write!(out, "\\u{unit:04x}").expect("writing to a string succeeds");
            }
        }
    }
    out
}
