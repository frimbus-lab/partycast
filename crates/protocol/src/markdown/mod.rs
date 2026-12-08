//! Reference parser for the message formatting of `docs/spec/chat.md` §6.
//!
//! [`parse`] turns message content into the tree every client renders.
//! `docs/spec/test-vectors/markdown-v1.json` records its output for the
//! cases in `examples/markdown_vectors.rs`; a client's parser must produce
//! the same trees.

use serde::Serialize;

mod emphasis;
mod inline;
mod work;

/// Spans nest at most this deep; deeper delimiters are literal text.
pub const MAX_DEPTH: usize = 5;

/// Longest language name after an opening code fence.
const MAX_LANGUAGE: usize = 32;

/// Spaces and tabs, which may trail a fence.
const BLANK: [char; 2] = [' ', '\t'];

/// One block of a message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", ts(export, rename = "MarkdownBlock"))]
pub enum Block {
    /// Consecutive lines of text, separated by `lineBreak` nodes.
    Paragraph { children: Vec<Inline> },
    /// Consecutive lines that began with `> `, without that prefix.
    Quote { children: Vec<Inline> },
    /// A fenced code block, shown verbatim.
    CodeBlock {
        #[serde(skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        language: Option<String>,
        code: String,
    },
}

/// A piece of a line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", ts(export, rename = "MarkdownInline"))]
pub enum Inline {
    /// Literal text. Never empty, and never next to another `text` node.
    Text {
        text: String,
    },
    /// The end of a line inside a paragraph or quote.
    LineBreak,
    Bold {
        children: Vec<Inline>,
    },
    Italic {
        children: Vec<Inline>,
    },
    Strikethrough {
        children: Vec<Inline>,
    },
    /// Hidden until the reader reveals it.
    Spoiler {
        children: Vec<Inline>,
    },
    /// Inline code, shown verbatim.
    Code {
        code: String,
    },
    /// An `https://` URL; its text is its target.
    Link {
        url: String,
    },
    /// `<@id>`. Shown as a mention only if `id` is in the message's
    /// `mentions`; otherwise as the literal text.
    Mention {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        id: u64,
    },
    /// `<t:unix>` or `<t:unix:style>`, shown in the reader's time zone.
    Time {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        unix: u64,
        style: TimeStyle,
    },
}

/// How a time token is shown, in the reader's locale.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export))]
pub enum TimeStyle {
    /// `t`: 16:20
    #[serde(rename = "t")]
    ShortTime,
    /// `T`: 16:20:30
    #[serde(rename = "T")]
    LongTime,
    /// `d`: 20/04/2021
    #[serde(rename = "d")]
    ShortDate,
    /// `D`: 20 April 2021
    #[serde(rename = "D")]
    LongDate,
    /// `f`, the default: 20 April 2021 16:20
    #[serde(rename = "f")]
    ShortDateTime,
    /// `F`: Tuesday, 20 April 2021 16:20
    #[serde(rename = "F")]
    LongDateTime,
    /// `R`: 2 months ago
    #[serde(rename = "R")]
    Relative,
}

impl TimeStyle {
    /// The style a token's letter names.
    fn from_letter(letter: &str) -> Option<Self> {
        Some(match letter {
            "t" => Self::ShortTime,
            "T" => Self::LongTime,
            "d" => Self::ShortDate,
            "D" => Self::LongDate,
            "f" => Self::ShortDateTime,
            "F" => Self::LongDateTime,
            "R" => Self::Relative,
            _ => return None,
        })
    }
}

/// The blocks of `content`, in order. Total: any string parses, in time
/// linear in its length.
pub fn parse(content: &str) -> Vec<Block> {
    work::count(content.len());
    let lines: Vec<&str> = content.split('\n').collect();
    let next_close = next_closing_lines(&lines);
    let mut blocks = Vec::new();
    let mut run = Run::default();
    let mut index = 0;
    while index < lines.len() {
        work::count(1);
        if let Some((language, end)) = fence(lines[index], next_close[index]) {
            run.flush(&mut blocks);
            let code = lines[index + 1..end].join("\n");
            work::count(code.len());
            blocks.push(Block::CodeBlock { language, code });
            index = end + 1;
            continue;
        }
        let line = lines[index];
        let quoted = line
            .strip_prefix("> ")
            .or_else(|| (line == ">").then_some(""));
        if quoted.is_some() != run.quoted {
            run.flush(&mut blocks);
            run.quoted = quoted.is_some();
        }
        run.lines.push(quoted.unwrap_or(line));
        index += 1;
    }
    run.flush(&mut blocks);
    blocks
}

/// `text` with a backslash before every ASCII punctuation character, so that
/// it renders exactly as written.
pub fn escape(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_ascii_punctuation() {
            escaped.push('\\');
        }
        escaped.push(c);
    }
    escaped
}

/// Lines waiting to become a paragraph or a quote.
#[derive(Default)]
struct Run<'a> {
    quoted: bool,
    lines: Vec<&'a str>,
}

impl Run<'_> {
    fn flush(&mut self, blocks: &mut Vec<Block>) {
        if self.lines.is_empty() {
            return;
        }
        let mut children = Vec::new();
        for (number, line) in self.lines.drain(..).enumerate() {
            work::count(1);
            if number > 0 {
                children.push(Inline::LineBreak);
            }
            children.extend(inline::line(line));
        }
        blocks.push(if self.quoted {
            Block::Quote { children }
        } else {
            Block::Paragraph { children }
        });
    }
}

/// For each line, the next line after it that can close a code block.
fn next_closing_lines(lines: &[&str]) -> Vec<Option<usize>> {
    let mut next = vec![None; lines.len()];
    for index in (1..lines.len()).rev() {
        work::count(1);
        next[index - 1] = if closes(lines[index]) {
            Some(index)
        } else {
            next[index]
        };
    }
    next
}

/// The language and closing line of a code block opening at `line`: three
/// backticks and an optional language name, closed by `close`, the next
/// line of just three backticks. Spaces and tabs may surround the name and
/// follow the closing backticks.
fn fence(line: &str, close: Option<usize>) -> Option<(Option<String>, usize)> {
    work::count(line.len());
    let language = line.strip_prefix("```")?.trim_matches(BLANK);
    let named = language.len() <= MAX_LANGUAGE
        && language
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+#._-".contains(&b));
    if !named {
        return None;
    }
    Some(((!language.is_empty()).then(|| language.to_owned()), close?))
}

/// Whether `line` can close a code block: three backticks, then only spaces
/// or tabs.
fn closes(line: &str) -> bool {
    work::count(line.len());
    line.trim_end_matches(BLANK) == "```"
}

/// The members `content` mentions, by the `mention` nodes it parses into,
/// each once, in order. Text in code is never a mention.
pub fn mentions(content: &str) -> Vec<u64> {
    let mut ids = Vec::new();
    for block in parse(content) {
        if let Block::Paragraph { children } | Block::Quote { children } = block {
            collect_mentions(&children, &mut ids);
        }
    }
    ids
}

fn collect_mentions(nodes: &[Inline], ids: &mut Vec<u64>) {
    for node in nodes {
        match node {
            Inline::Mention { id } if !ids.contains(id) => ids.push(*id),
            Inline::Bold { children }
            | Inline::Italic { children }
            | Inline::Strikethrough { children }
            | Inline::Spoiler { children } => collect_mentions(children, ids),
            _ => {}
        }
    }
}

#[cfg(test)]
mod properties;
#[cfg(test)]
mod tests;
