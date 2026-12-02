//! One line of text: first its atoms (escapes, code, mentions, time tokens
//! and links) and delimiter runs, then the emphasis between the runs
//! (`emphasis.rs`).

use std::collections::HashMap;

use super::{Inline, TimeStyle, emphasis, work};

/// Characters stripped from the end of a link.
const TRAILING: &str = ".,:;!?'\"*_~|";

/// The scheme every link starts with, compared ASCII case-insensitively.
const SCHEME: &str = "https://";

/// The longest mention or time token, `<t:` and 12 digits, `:R` and `>`, so
/// a search for its end never scans further.
const MAX_TAG: usize = 18;

/// A piece of a line before emphasis is matched.
pub(super) enum Token<'a> {
    /// Literal text: plain characters, or the character after a backslash.
    Text(&'a str),
    /// A maximal run of one of `*`, `_`, `~` and `|`, at `start..end`.
    Run { mark: u8, start: usize, end: usize },
    /// Inline code, a mention, a time token or a link.
    Atom(Inline),
}

/// The inline nodes of one line, which contains no line feed.
pub(super) fn line(text: &str) -> Vec<Inline> {
    emphasis::spans(text, tokenize(text))
}

/// Splits a line into tokens, left to right, taking the first rule that
/// applies at each character.
fn tokenize(line: &str) -> Vec<Token<'_>> {
    let mut tokens = Vec::new();
    let mut backticks = Backticks::of(line);
    let (mut plain, mut at) = (0, 0);
    while let Some(c) = line[at..].chars().next() {
        work::count(1);
        let Some((token, length)) = special(line, at, &mut backticks) else {
            at += c.len_utf8();
            continue;
        };
        // Empty text is dropped when the nodes are built.
        tokens.push(Token::Text(&line[plain..at]));
        tokens.push(token);
        at += length;
        plain = at;
    }
    tokens.push(Token::Text(&line[plain..at]));
    tokens
}

/// The token starting at byte `at`, with its length, unless the character
/// there is plain text.
fn special<'a>(line: &'a str, at: usize, backticks: &mut Backticks) -> Option<(Token<'a>, usize)> {
    let rest = &line[at..];
    match rest.as_bytes()[0] {
        b'\\' => rest
            .as_bytes()
            .get(1)
            .filter(|b| b.is_ascii_punctuation())
            .map(|_| (Token::Text(&rest[1..2]), 2)),
        b'`' => Some(code(line, at, backticks)),
        b'<' => tag(rest),
        mark @ (b'*' | b'_' | b'~' | b'|') => {
            let length = rest.bytes().take_while(|&b| b == mark).count();
            work::count(length);
            let end = at + length;
            Some((
                Token::Run {
                    mark,
                    start: at,
                    end,
                },
                length,
            ))
        }
        b'h' | b'H' => link(line, at),
        _ => None,
    }
}

/// A code span: a run of backticks, closed by the next run of the same
/// length. Without one, the run is literal text.
fn code<'a>(line: &'a str, at: usize, backticks: &mut Backticks) -> (Token<'a>, usize) {
    let fence = line[at..].bytes().take_while(|&b| b == b'`').count();
    work::count(fence);
    let Some(close) = backticks.after(fence, at) else {
        return (Token::Text(&line[at..at + fence]), fence);
    };
    let mut code = &line[at + fence..close];
    // One space on each side lets code begin or end with a backtick.
    if code.starts_with(' ') && code.ends_with(' ') && !code.bytes().all(|b| b == b' ') {
        code = &code[1..code.len() - 1];
    }
    work::count(code.len());
    let atom = Inline::Code {
        code: code.to_owned(),
    };
    (Token::Atom(atom), close + fence - at)
}

/// The maximal runs of backticks in a line, by length, found in one pass,
/// so finding where a code span closes never rescans the line.
struct Backticks {
    /// Run length to the start of each run of that length, in order, and
    /// how many of those starts are already behind the tokenizer.
    by_length: HashMap<usize, (Vec<usize>, usize)>,
}

impl Backticks {
    fn of(line: &str) -> Self {
        let mut by_length: HashMap<usize, (Vec<usize>, usize)> = HashMap::new();
        let mut at = 0;
        while let Some(offset) = line[at..].find('`') {
            work::count(offset);
            let start = at + offset;
            let length = line[start..].bytes().take_while(|&b| b == b'`').count();
            work::count(length);
            by_length.entry(length).or_default().0.push(start);
            at = start + length;
        }
        Self { by_length }
    }

    /// Where the first run of exactly `length` backticks that starts after
    /// byte `at` starts: not the run at `at` itself. `at` never decreases
    /// between calls, so each run is passed over once.
    fn after(&mut self, length: usize, at: usize) -> Option<usize> {
        let (starts, passed) = self.by_length.get_mut(&length)?;
        while starts.get(*passed).is_some_and(|&start| start <= at) {
            work::count(1);
            *passed += 1;
        }
        starts.get(*passed).copied()
    }
}

/// `<@id>` or `<t:unix>`, `<t:unix:style>`.
fn tag(rest: &str) -> Option<(Token<'_>, usize)> {
    work::count(MAX_TAG);
    let end = rest.bytes().take(MAX_TAG).position(|b| b == b'>')?;
    let inner = &rest[1..end];
    let atom = if let Some(digits) = inner.strip_prefix('@') {
        // A leading zero would give one member several spellings.
        if digits.starts_with('0') {
            return None;
        }
        Inline::Mention {
            id: number(digits, 15)?,
        }
    } else {
        let time = inner.strip_prefix("t:")?;
        let (digits, style) = match time.split_once(':') {
            Some((digits, letter)) => (digits, TimeStyle::from_letter(letter)?),
            None => (time, TimeStyle::ShortDateTime),
        };
        Inline::Time {
            unix: number(digits, 12)?,
            style,
        }
    };
    Some((Token::Atom(atom), end + 1))
}

/// 1 to `max` ASCII digits.
fn number(digits: &str, max: usize) -> Option<u64> {
    let valid = (1..=max).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit());
    valid.then(|| digits.parse().ok()).flatten()
}

/// An `https://` link that does not follow a letter or digit. It runs to the
/// next whitespace, `<`, `>` or bidirectional formatting character, then
/// loses trailing punctuation and closing parentheses that have no match,
/// and needs at least one character after the scheme.
fn link(line: &str, at: usize) -> Option<(Token<'_>, usize)> {
    let rest = &line[at..];
    let scheme = rest.get(..SCHEME.len())?;
    let after_word = line[..at]
        .chars()
        .next_back()
        .is_some_and(char::is_alphanumeric);
    if after_word || !scheme.eq_ignore_ascii_case(SCHEME) {
        return None;
    }
    let extent = rest
        .find(|c: char| c.is_whitespace() || matches!(c, '<' | '>') || is_bidi(c))
        .unwrap_or(rest.len());
    work::count(extent);
    let url = trim_link(&rest[..extent]);
    work::count(url.len());
    let atom = Inline::Link {
        url: url.to_owned(),
    };
    (url.len() > SCHEME.len()).then_some((Token::Atom(atom), url.len()))
}

/// `url` less trailing punctuation, and less each final `)` while it has
/// more `)` than `(`. One backward pass, counting the brackets once.
fn trim_link(mut url: &str) -> &str {
    work::count(url.len());
    let mut unmatched = url
        .matches(')')
        .count()
        .saturating_sub(url.matches('(').count());
    loop {
        work::count(1);
        match url.chars().next_back() {
            Some(')') if unmatched > 0 => unmatched -= 1,
            Some(last) if TRAILING.contains(last) => {}
            _ => return url,
        }
        url = &url[..url.len() - 1];
    }
}

/// Characters that reorder text around them, which could make a link look
/// like another: the marks and the embedding, override and isolate controls.
const fn is_bidi(c: char) -> bool {
    matches!(
        c,
        '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
    )
}

/// Appends literal text, if any, joining it to a `text` node just before it.
pub(super) fn push_text(nodes: &mut Vec<Inline>, text: &str) {
    work::count(text.len());
    if text.is_empty() {
        return;
    }
    if let Some(Inline::Text { text: last }) = nodes.last_mut() {
        last.push_str(text);
    } else {
        nodes.push(Inline::Text {
            text: text.to_owned(),
        });
    }
}
