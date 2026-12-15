//! A message's formatting tree (`partycast_protocol::markdown`) as text a shell can
//! lay out: one string per block, with spans that say how each part looks. Built
//! from the tree, never from markup (`docs/spec/chat.md` §6). A shell turns each
//! span's look into its own text styles; the selection, the copy and the screen
//! reader's text all come from the same strings, so they agree with the screen.

use std::ops::Range;

use partycast_protocol::markdown::{self, Inline};

use super::time::Times;

/// Shown instead of a hidden spoiler's text where text is copied, as the Electron
/// client's previews do (`plain.ts`).
pub const HIDDEN_SPOILER: &str = "▒▒▒▒▒";

/// A block of a message, laid out as one piece of text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Block {
    pub kind: BlockKind,
    /// What the block shows; line breaks are `\n`.
    pub text: String,
    /// Consecutive, in order, and covering `text` exactly.
    pub spans: Vec<Span>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BlockKind {
    Paragraph,
    Quote,
    /// Shown plain and verbatim; the language is a label only.
    Code {
        language: Option<String>,
    },
}

/// A run of a block's text with one look.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Span {
    /// Byte range in the block's text.
    pub range: Range<usize>,
    pub emphasis: Emphasis,
    pub kind: SpanKind,
    /// The spoiler this run is inside, if any.
    pub spoiler: Option<Spoiler>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Emphasis {
    pub bold: bool,
    pub italic: bool,
    pub strikethrough: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SpanKind {
    Text,
    Code,
    /// An `https` link, which opens only when clicked.
    Link {
        url: String,
    },
    /// A member the message mentions, shown by name.
    Mention,
    Time,
}

/// A spoiler of a message, numbered in reading order from 0.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Spoiler {
    pub index: usize,
    pub revealed: bool,
}

/// What the display of one message needs besides its content.
#[derive(Debug)]
pub struct Scope<'a> {
    /// The members the message mentions, with their names.
    pub mentions: &'a [(u64, String)],
    pub times: &'a Times,
    /// The indices of the message's spoilers the reader revealed.
    pub revealed: &'a [usize],
}

/// The blocks of `content`, ready to lay out.
pub fn blocks(content: &str, scope: &Scope<'_>) -> Vec<Block> {
    let mut spoilers = 0;
    markdown::parse(content)
        .into_iter()
        .map(|block| match block {
            markdown::Block::Paragraph { children } => {
                inline_block(BlockKind::Paragraph, &children, scope, &mut spoilers)
            }
            markdown::Block::Quote { children } => {
                inline_block(BlockKind::Quote, &children, scope, &mut spoilers)
            }
            markdown::Block::CodeBlock { language, code } => Block {
                kind: BlockKind::Code { language },
                spans: vec![plain_span(0..code.len(), SpanKind::Code)],
                text: code,
            },
        })
        .collect()
}

fn plain_span(range: Range<usize>, kind: SpanKind) -> Span {
    Span {
        range,
        emphasis: Emphasis::default(),
        kind,
        spoiler: None,
    }
}

fn inline_block(
    kind: BlockKind,
    nodes: &[Inline],
    scope: &Scope<'_>,
    spoilers: &mut usize,
) -> Block {
    let mut writer = Writer {
        scope,
        spoilers,
        text: String::new(),
        spans: Vec::new(),
    };
    writer.nodes(nodes, Emphasis::default(), None);
    Block {
        kind,
        text: writer.text,
        spans: writer.spans,
    }
}

/// Appends inline nodes to a block's text, one span per run of one look.
struct Writer<'s, 'a> {
    scope: &'s Scope<'a>,
    spoilers: &'s mut usize,
    text: String,
    spans: Vec<Span>,
}

impl Writer<'_, '_> {
    fn nodes(&mut self, nodes: &[Inline], emphasis: Emphasis, spoiler: Option<Spoiler>) {
        for node in nodes {
            self.node(node, emphasis, spoiler);
        }
    }

    fn node(&mut self, node: &Inline, emphasis: Emphasis, spoiler: Option<Spoiler>) {
        match node {
            Inline::Text { text } => self.push(text, emphasis, SpanKind::Text, spoiler),
            Inline::LineBreak => self.push("\n", emphasis, SpanKind::Text, spoiler),
            Inline::Bold { children } => {
                self.nodes(children, with(emphasis, |e| e.bold = true), spoiler);
            }
            Inline::Italic { children } => {
                self.nodes(children, with(emphasis, |e| e.italic = true), spoiler);
            }
            Inline::Strikethrough { children } => {
                self.nodes(
                    children,
                    with(emphasis, |e| e.strikethrough = true),
                    spoiler,
                );
            }
            Inline::Spoiler { children } => self.spoiler(children, emphasis, spoiler),
            Inline::Code { code } => self.push(code, emphasis, SpanKind::Code, spoiler),
            Inline::Link { url } => {
                self.push(url, emphasis, SpanKind::Link { url: url.clone() }, spoiler);
            }
            Inline::Mention { id } => self.mention(*id, emphasis, spoiler),
            Inline::Time { unix, style } => {
                let shown = self.scope.times.token(*unix, *style);
                self.push(&shown, emphasis, SpanKind::Time, spoiler);
            }
        }
    }

    /// A spoiler inside a spoiler is part of the outer one, as in the Electron client.
    fn spoiler(&mut self, children: &[Inline], emphasis: Emphasis, outer: Option<Spoiler>) {
        let spoiler = outer.unwrap_or_else(|| {
            let index = *self.spoilers;
            *self.spoilers += 1;
            Spoiler {
                index,
                revealed: self.scope.revealed.contains(&index),
            }
        });
        self.nodes(children, emphasis, Some(spoiler));
    }

    fn mention(&mut self, id: u64, emphasis: Emphasis, spoiler: Option<Spoiler>) {
        match self.scope.mentions.iter().find(|(member, _)| *member == id) {
            Some((_, name)) => self.push(&format!("@{name}"), emphasis, SpanKind::Mention, spoiler),
            None => self.push(&format!("<@{id}>"), emphasis, SpanKind::Text, spoiler),
        }
    }

    fn push(&mut self, text: &str, emphasis: Emphasis, kind: SpanKind, spoiler: Option<Spoiler>) {
        let start = self.text.len();
        self.text.push_str(text);
        let end = self.text.len();
        if let Some(last) = self.spans.last_mut()
            && last.emphasis == emphasis
            && last.kind == kind
            && last.spoiler == spoiler
            && kind == SpanKind::Text
        {
            last.range.end = end;
            return;
        }
        self.spans.push(Span {
            range: start..end,
            emphasis,
            kind,
            spoiler,
        });
    }
}

fn with(mut emphasis: Emphasis, change: impl FnOnce(&mut Emphasis)) -> Emphasis {
    change(&mut emphasis);
    emphasis
}

impl Block {
    /// The text of `range` as it is copied: what the screen shows, except that a
    /// hidden spoiler gives [`HIDDEN_SPOILER`] once, whatever part of it is inside.
    pub fn copy_text(&self, range: Range<usize>, hidden: &str) -> String {
        let mut copied = String::new();
        let mut last_hidden = None;
        for span in &self.spans {
            let start = span.range.start.max(range.start);
            let end = span.range.end.min(range.end);
            if start >= end {
                continue;
            }
            match span.spoiler {
                Some(spoiler) if !spoiler.revealed => {
                    if last_hidden != Some(spoiler.index) {
                        copied.push_str(hidden);
                        last_hidden = Some(spoiler.index);
                    }
                }
                _ => copied.push_str(&self.text[start..end]),
            }
        }
        copied
    }

    /// The span at byte `offset`, if any.
    pub fn span_at(&self, offset: usize) -> Option<&Span> {
        self.spans.iter().find(|span| span.range.contains(&offset))
    }
}

/// A message's text on one line, as a screen reader reads it or a preview shows it
/// (`plain.ts`): blocks joined by spaces, runs of whitespace as one space, hidden
/// spoilers as `hidden`.
pub fn plain(blocks: &[Block], hidden: &str) -> String {
    let joined: Vec<String> = blocks
        .iter()
        .map(|block| block.copy_text(0..block.text.len(), hidden))
        .collect();
    joined
        .join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
