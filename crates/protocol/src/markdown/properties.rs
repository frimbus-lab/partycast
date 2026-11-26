//! Properties of the reference parser that hold for any input.

use proptest::prelude::*;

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
