//! Properties of the reference parser that hold for any input.

use proptest::prelude::*;

use super::work::counted;
use super::{Block, Inline, MAX_DEPTH, escape, parse};

/// Text dense in the characters the syntax gives meaning to.
fn markup() -> impl Strategy<Value = String> {
    let piece = prop_oneof![
        Just("*"),
        Just("**"),
        Just("_"),
        Just("~~"),
        Just("||"),
        Just("`"),
        Just("```"),
        Just("\\"),
        Just("> "),
        Just("\n"),
        Just("<@1>"),
        Just("<t:1:R>"),
        Just("https://a.b/(c)"),
        Just(" "),
        Just("a"),
        Just("é"),
        Just("<"),
        Just(")"),
    ];
    prop::collection::vec(piece, 0..40).prop_map(|pieces| pieces.concat())
}

/// Most steps a byte may take. A `<` looks at most `MAX_TAG` (18) bytes
/// ahead for a tag's end, and every byte also takes a few steps of its own:
/// the inputs below measure at most 23 steps per byte.
const STEPS_PER_BYTE: usize = 32;

/// Steps any parse may take besides those of its bytes.
const STEPS_PER_PARSE: usize = 64;

/// Pieces that, repeated, make a naive parser rescan the rest of the line or
/// message: unclosed delimiters and atoms, nesting that never closes, links
/// that lose their tail, code fences and quotes that never end.
const REPEATED: [&str; 22] = [
    "*",
    "*a ",
    "a*",
    "**a ~~b ||c _d ",
    "*_~~||",
    "***",
    "_a",
    "~~",
    "||",
    "`",
    "`a",
    "``a`",
    "<t:1",
    "<@1",
    "<",
    "https://",
    "https://a)",
    "https://a()",
    "\\",
    "```a\n",
    "> *a\n",
    "\n",
];

/// Backtick runs of lengths 1, 2, 3… and back to 1 after `cycle`, with `gap`
/// between them: no run but the first of each length closes a code span.
fn backtick_runs(characters: usize, cycle: usize, gap: &str) -> String {
    let mut text = String::new();
    let mut run = 1;
    while text.len() + run + gap.len() <= characters {
        text.push_str(&"`".repeat(run));
        text.push_str(gap);
        run = run % cycle + 1;
    }
    text
}

/// Inputs built to defeat a naive parser, up to 60,000 bytes: far beyond a
/// message, as a hostile server may send.
fn adversarial() -> impl Strategy<Value = String> {
    prop_oneof![
        (
            prop::sample::select(&REPEATED[..]),
            "[a-z<`*]{0,3}",
            0..15_000_usize
        )
            .prop_map(|(piece, prefix, times)| format!("{prefix}{}", piece.repeat(times))),
        (
            1..60_000_usize,
            1..1_000_usize,
            prop::sample::select(&["", " ", "a ", "\n"][..])
        )
            .prop_map(|(length, cycle, gap)| backtick_runs(length, cycle, gap)),
        (markup(), 0..1_500_usize).prop_map(|(text, times)| text.repeat(times)),
    ]
}

fn any_text() -> impl Strategy<Value = String> {
    prop_oneof![markup(), any::<String>()]
}

/// Checks that text nodes are merged and non-empty, and spans nest at most
/// [`MAX_DEPTH`] deep, returning the deepest nesting found.
fn check_inlines(nodes: &[Inline], depth: usize) -> Result<usize, TestCaseError> {
    let mut deepest = depth;
    let mut after_text = false;
    for node in nodes {
        let children = match node {
            Inline::Text { text } => {
                prop_assert!(!text.is_empty() && !after_text, "{nodes:?}");
                after_text = true;
                continue;
            }
            Inline::Bold { children }
            | Inline::Italic { children }
            | Inline::Strikethrough { children }
            | Inline::Spoiler { children } => children,
            _ => {
                after_text = false;
                continue;
            }
        };
        after_text = false;
        prop_assert!(!children.is_empty());
        prop_assert!(!children.contains(&Inline::LineBreak));
        deepest = deepest.max(check_inlines(children, depth + 1)?);
    }
    prop_assert!(deepest <= MAX_DEPTH);
    Ok(deepest)
}

proptest! {
    /// Linear by construction, so a quadratic term of any size fails it
    /// once the input is long enough, and it cannot flake: the steps of a
    /// parse are counted (`work.rs`), not timed.
    #[test]
    fn parsing_takes_linear_work(text in adversarial()) {
        let (_, steps) = counted(|| parse(&text));
        prop_assert!(steps >= text.len(), "every byte is looked at: {steps} steps");
        prop_assert!(
            steps <= STEPS_PER_BYTE * text.len() + STEPS_PER_PARSE,
            "{steps} steps for {} bytes of {:?}…",
            text.len(),
            text.chars().take(24).collect::<String>(),
        );
    }

    #[test]
    fn any_text_parses_into_well_formed_blocks(text in any_text()) {
        for block in parse(&text) {
            match block {
                Block::Paragraph { children } | Block::Quote { children } => {
                    check_inlines(&children, 0)?;
                }
                Block::CodeBlock { language, .. } => {
                    prop_assert!(language.is_none_or(|name| !name.is_empty()));
                }
            }
        }
    }

    #[test]
    fn escaped_text_renders_exactly_as_written(text in any_text()) {
        let mut children = Vec::new();
        for (number, line) in text.split('\n').enumerate() {
            if number > 0 {
                children.push(Inline::LineBreak);
            }
            if !line.is_empty() {
                children.push(Inline::Text { text: line.to_owned() });
            }
        }
        prop_assert_eq!(parse(&escape(&text)), vec![Block::Paragraph { children }]);
    }

    #[test]
    fn deep_nesting_stops_at_the_limit(count in 1..=6_usize, text in "[a-z]{1,8}") {
        // Distinct runs, each with the levels it adds: 2, 3, 4, 5, 6, 7.
        let open = ["***", "~~", "**", "||", "*", "_"][..count].concat();
        let close: String = open.chars().rev().collect();
        let blocks = parse(&format!("{open}{text}{close}"));
        let [Block::Paragraph { children }] = blocks.as_slice() else {
            return Err(TestCaseError::fail("one paragraph"));
        };
        prop_assert_eq!(check_inlines(children, 0)?, (count + 1).min(MAX_DEPTH));
    }
}
