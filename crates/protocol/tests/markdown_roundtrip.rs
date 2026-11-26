//! An independent oracle for the parser: trees generated here are written
//! out as message source by a small serializer, and parsing that source must
//! give back the same tree.
//!
//! The generated trees keep to what source can express unambiguously: text
//! next to a span or link has a space on that side, and spans begin and end
//! with text. Combined runs such as `***` are covered by the vectors.

use partycast_protocol::markdown::{Block, Inline, TimeStyle, escape, parse};
use proptest::prelude::*;

/// Text with no line feed that neither begins nor ends with whitespace.
fn word() -> impl Strategy<Value = String> {
    prop_oneof![r"[^\s]([^\n]{0,8}[^\s])?", r"[a-z*_~|`\\<>]{1,6}"]
}

fn time_style() -> impl Strategy<Value = TimeStyle> {
    prop::sample::select(vec![
        TimeStyle::ShortTime,
        TimeStyle::LongTime,
        TimeStyle::ShortDate,
        TimeStyle::LongDate,
        TimeStyle::ShortDateTime,
        TimeStyle::LongDateTime,
        TimeStyle::Relative,
    ])
}

/// A node other than text, nested at most `depth` more levels.
fn piece(depth: u32) -> BoxedStrategy<Inline> {
    let atom = prop_oneof![
        r"[^\n]{1,8}".prop_map(|code| Inline::Code { code }),
        "[a-z0-9/-]{0,8}[a-z0-9]".prop_map(|path| Inline::Link {
            url: format!("https://{path}")
        }),
        (1..1_000_000_000_000_000_u64).prop_map(|id| Inline::Mention { id }),
        (0..1_000_000_000_000_u64, time_style())
            .prop_map(|(unix, style)| Inline::Time { unix, style }),
    ];
    if depth == 0 {
        return atom.boxed();
    }
    let children = children(depth - 1);
    prop_oneof![
        2 => atom,
        1 => children.clone().prop_map(|children| Inline::Bold { children }),
        1 => children.clone().prop_map(|children| Inline::Italic { children }),
        1 => children.clone().prop_map(|children| Inline::Strikethrough { children }),
        1 => children.prop_map(|children| Inline::Spoiler { children }),
    ]
    .boxed()
}

/// Text, then any number of other nodes each followed by text.
fn children(depth: u32) -> BoxedStrategy<Vec<Inline>> {
    (word(), prop::collection::vec((piece(depth), word()), 0..3))
        .prop_map(|(first, rest)| {
            let mut nodes = vec![Inline::Text { text: first }];
            for (node, text) in rest {
                let spaced = matches!(
                    node,
                    Inline::Code { .. } | Inline::Mention { .. } | Inline::Time { .. }
                );
                if !spaced && let Some(Inline::Text { text: before }) = nodes.last_mut() {
                    before.push(' ');
                }
                let text = if spaced { text } else { format!(" {text}") };
                nodes.push(node);
                nodes.push(Inline::Text { text });
            }
            nodes
        })
        .boxed()
}

/// Lines of a paragraph or quote, some empty.
fn lines() -> impl Strategy<Value = Vec<Vec<Inline>>> {
    let line = prop_oneof![1 => Just(Vec::new()), 4 => children(3)];
    prop::collection::vec(line, 1..4)
}

fn block() -> impl Strategy<Value = Block> {
    let joined = |lines: Vec<Vec<Inline>>| -> Vec<Inline> {
        let mut children = Vec::new();
        for (number, line) in lines.into_iter().enumerate() {
            if number > 0 {
                children.push(Inline::LineBreak);
            }
            children.extend(line);
        }
        children
    };
    prop_oneof![
        lines().prop_map(move |lines| Block::Paragraph {
            children: joined(lines)
        }),
        lines().prop_map(move |lines| Block::Quote {
            children: joined(lines)
        }),
        (
            prop::option::of("[a-z+#]{1,8}"),
            r"[^`\n]{0,8}(\n[^`\n]{0,8}){0,2}"
        )
            .prop_map(|(language, code)| Block::CodeBlock { language, code }),
    ]
}

/// Blocks in which no paragraph or quote follows another of its kind, which
/// would make one block of the two.
fn blocks() -> impl Strategy<Value = Vec<Block>> {
    prop::collection::vec(block(), 1..4).prop_map(|mut blocks| {
        blocks.dedup_by(|next, previous| {
            matches!(
                (previous, next),
                (Block::Paragraph { .. }, Block::Paragraph { .. })
                    | (Block::Quote { .. }, Block::Quote { .. })
            )
        });
        blocks
    })
}

/// Source text for `blocks`.
fn source(blocks: &[Block]) -> String {
    let lines: Vec<String> = blocks
        .iter()
        .map(|block| match block {
            Block::Paragraph { children } => inline(children),
            Block::Quote { children } => inline(children)
                .split('\n')
                .map(|line| {
                    if line.is_empty() {
                        ">".to_owned()
                    } else {
                        format!("> {line}")
                    }
                })
                .collect::<Vec<_>>()
                .join("\n"),
            Block::CodeBlock { language, code } => {
                format!(
                    "```{}\n{code}\n```",
                    language.as_deref().unwrap_or_default()
                )
            }
        })
        .collect();
    lines.join("\n")
}

fn inline(nodes: &[Inline]) -> String {
    nodes.iter().map(node).collect()
}

fn node(node: &Inline) -> String {
    let wrap = |mark: &str, children: &[Inline]| format!("{mark}{}{mark}", inline(children));
    match node {
        Inline::Text { text } => escape(text),
        Inline::LineBreak => "\n".to_owned(),
        Inline::Bold { children } => wrap("**", children),
        Inline::Italic { children } => wrap("*", children),
        Inline::Strikethrough { children } => wrap("~~", children),
        Inline::Spoiler { children } => wrap("||", children),
        Inline::Code { code } => code_span(code),
        Inline::Link { url } => url.clone(),
        Inline::Mention { id } => format!("<@{id}>"),
        Inline::Time { unix, style } => {
            let letter = serde_json::to_value(style).unwrap();
            format!("<t:{unix}:{}>", letter.as_str().unwrap())
        }
    }
}

/// A code span fenced by more backticks than any run inside, padded with a
/// space on each side when the parser would otherwise strip or merge one.
fn code_span(code: &str) -> String {
    let longest = code.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest + 1);
    let edges = code.starts_with('`') || code.ends_with('`');
    let spaced = code.starts_with(' ')
        && code.ends_with(' ')
        && code.trim().len() < code.len()
        && !code.trim().is_empty();
    let pad = if edges || spaced { " " } else { "" };
    format!("{fence}{pad}{code}{pad}{fence}")
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(512))]

    #[test]
    fn written_trees_parse_back_to_themselves(blocks in blocks()) {
        let text = source(&blocks);
        prop_assert_eq!(parse(&text), blocks, "{:?}", text);
    }
}
