//! Emphasis (`docs/spec/chat.md` §6.3): delimiter runs matched left to right
//! with a stack of open runs. The stack holds at most [`MAX_DEPTH`] levels
//! and a closing run looks only at the nearest open run of its character,
//! so each run takes constant work.

use super::inline::{Token, push_text};
use super::{Inline, MAX_DEPTH, work};

/// An open run and the nodes after it, or (with `mark` 0) the whole line.
struct Frame {
    mark: u8,
    /// The run's characters not yet used by a closing run.
    count: usize,
    nodes: Vec<Inline>,
}

/// Matches the runs among `tokens`, the pieces of `line`.
pub(super) fn spans(line: &str, tokens: Vec<Token<'_>>) -> Vec<Inline> {
    let mut stack = Stack {
        frames: vec![Frame {
            mark: 0,
            count: 0,
            nodes: Vec::new(),
        }],
    };
    for token in tokens {
        work::count(1);
        match token {
            Token::Text(text) => push_text(stack.nodes(), text),
            Token::Atom(atom) => stack.nodes().push(atom),
            Token::Run { mark, start, end } => stack.run(line, mark, start, end),
        }
    }
    while stack.frames.len() > 1 {
        stack.unwind();
    }
    stack.frames.pop().map_or_else(Vec::new, |line| line.nodes)
}

/// Whether a run of `count` of `mark` can open or close a span: `*` once,
/// twice or three times, `_` once, `~` and `|` twice.
fn valid(mark: u8, count: usize) -> bool {
    matches!((mark, count), (b'*', 1..=3) | (b'_', 1) | (b'~' | b'|', 2))
}

/// Levels of nesting a run adds: `***` is bold around italic.
fn levels(mark: u8, count: usize) -> usize {
    if mark == b'*' && count == 3 { 2 } else { 1 }
}

/// The span `count` characters of `mark` make around `children`.
fn span(mark: u8, count: usize, children: Vec<Inline>) -> Inline {
    match (mark, count) {
        (b'*', 3) => Inline::Bold {
            children: vec![Inline::Italic { children }],
        },
        (b'*', 2) => Inline::Bold { children },
        (b'~', _) => Inline::Strikethrough { children },
        (b'|', _) => Inline::Spoiler { children },
        _ => Inline::Italic { children },
    }
}

/// Whether the run at `start..end` of `line` may open and may close a
/// span. It may open if a character follows that is not whitespace and,
/// when that character is punctuation, whitespace, punctuation or the start
/// of the line precedes it; closing mirrors this. A `_` also may not open
/// after a letter or digit, nor close before one.
fn flanking(line: &str, mark: u8, start: usize, end: usize) -> (bool, bool) {
    let before = line[..start].chars().next_back();
    let after = line[end..].chars().next();
    let space = |c: Option<char>| c.is_none_or(char::is_whitespace);
    let word = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
    let punctuation = |c: Option<char>| !space(c) && !word(c);
    let opens = !space(after)
        && if mark == b'_' {
            !word(before)
        } else {
            !punctuation(after) || !word(before)
        };
    let closes = !space(before)
        && if mark == b'_' {
            !word(after)
        } else {
            !punctuation(before) || !word(after)
        };
    (opens, closes)
}

struct Stack {
    /// The line, then each open run, innermost last.
    frames: Vec<Frame>,
}

impl Stack {
    /// Where nodes go now: into the innermost open run.
    fn nodes(&mut self) -> &mut Vec<Inline> {
        let frames = self.frames.len();
        &mut self.frames[frames - 1].nodes
    }

    /// A run first closes what it can, then opens a span if it closed
    /// nothing; otherwise its unused characters are text.
    fn run(&mut self, line: &str, mark: u8, start: usize, end: usize) {
        let count = end - start;
        let (opens, closes) = flanking(line, mark, start, end);
        let (opens, closes) = (opens && valid(mark, count), closes && valid(mark, count));
        // A run that could do either only closes the innermost open run.
        let left = if closes {
            self.close(mark, count, opens)
        } else {
            count
        };
        if left == count && opens && self.depth() + levels(mark, count) <= MAX_DEPTH {
            let nodes = Vec::new();
            self.frames.push(Frame { mark, count, nodes });
            return;
        }
        work::count(left);
        push_text(self.nodes(), &char::from(mark).to_string().repeat(left));
    }

    /// Closes open runs with a closing run of `count` of `mark`, returning
    /// how many of its characters are left unused. With `innermost`, it
    /// closes only the innermost open run.
    fn close(&mut self, mark: u8, count: usize, innermost: bool) -> usize {
        let mut left = count;
        while left > 0 {
            work::count(self.frames.len());
            let Some(index) = self.frames.iter().rposition(|frame| frame.mark == mark) else {
                break;
            };
            if innermost && index + 1 < self.frames.len() {
                break;
            }
            let open = self.frames[index].count;
            // `***` closes two runs; `*` or `**` closes part of a `***`.
            let take = match (left, open) {
                _ if left == open => left,
                (3, _) => open,
                (_, 3) => left,
                _ => break,
            };
            while self.frames.len() > index + 1 {
                self.unwind();
            }
            self.wrap(take);
            left -= take;
        }
        left
    }

    /// Ends the innermost open run with `take` of its characters. If any
    /// are left, the span becomes the only node of a run still open.
    fn wrap(&mut self, take: usize) {
        let Some(mut frame) = self.frames.pop() else {
            return;
        };
        let node = span(frame.mark, take, frame.nodes);
        frame.count -= take;
        if frame.count == 0 {
            self.nodes().push(node);
        } else {
            frame.nodes = vec![node];
            self.frames.push(frame);
        }
    }

    /// Turns the innermost open run back into text, where it was.
    fn unwind(&mut self) {
        let Some(frame) = self.frames.pop() else {
            return;
        };
        let nodes = self.nodes();
        push_text(
            nodes,
            &char::from(frame.mark).to_string().repeat(frame.count),
        );
        for node in frame.nodes {
            work::count(1);
            match node {
                Inline::Text { text } => push_text(nodes, &text),
                other => nodes.push(other),
            }
        }
    }

    /// Levels of nesting the open runs make.
    fn depth(&self) -> usize {
        work::count(self.frames.len());
        let open = self.frames.iter().skip(1);
        open.map(|frame| levels(frame.mark, frame.count)).sum()
    }
}
