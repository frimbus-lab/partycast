//! A block's spans as GPUI text runs, in theme roles only, with the selection laid
//! over them as a background.

use std::ops::Range;

use gpui::{FontStyle, FontWeight, Hsla, StrikethroughStyle, TextRun, UnderlineStyle, px};
use partycast_client_core::chat::{Block, Span, SpanKind};
use partycast_client_core::theme::{Role as Token, Theme};

use crate::style::{code_font, color, faded, ui_font};

/// The runs that draw `block`, with `selected` (a byte range of its text) marked.
pub fn runs(block: &Block, selected: Option<Range<usize>>, theme: &Theme) -> Vec<TextRun> {
    let runs = block.spans.iter().map(|span| run(span, theme)).collect();
    match selected {
        Some(range) => mark(runs, &range, faded(theme, Token::AccentIndicator, 0.35)),
        None => runs,
    }
}

fn run(span: &Span, theme: &Theme) -> TextRun {
    let mut font = match span.kind {
        SpanKind::Code => code_font(theme),
        _ => ui_font(theme),
    };
    if span.emphasis.bold {
        font.weight = FontWeight::BOLD;
    }
    if span.emphasis.italic {
        font.style = FontStyle::Italic;
    }
    let text: Hsla = color(theme, Token::TextNormal).into();
    let mut run = TextRun {
        len: span.range.len(),
        font,
        color: text,
        background_color: None,
        underline: None,
        strikethrough: span.emphasis.strikethrough.then(|| StrikethroughStyle {
            thickness: px(1.0),
            color: Some(text),
        }),
    };
    dress(&mut run, &span.kind, theme);
    if let Some(spoiler) = span.spoiler {
        cover(&mut run, spoiler.revealed, theme);
    }
    run
}

/// A revealed spoiler keeps a faint tint; a hidden one is a solid bar the width of
/// its text, whose glyphs take the bar's colour.
fn cover(run: &mut TextRun, revealed: bool, theme: &Theme) {
    if revealed {
        run.background_color = Some(color(theme, Token::BackgroundRaised).into());
    } else {
        let hidden = color(theme, Token::FieldBorder).into();
        run.color = hidden;
        run.background_color = Some(hidden);
        run.underline = None;
        run.strikethrough = None;
    }
}

/// What a kind of span adds to the plain run, as the Electron client's styles do.
fn dress(run: &mut TextRun, kind: &SpanKind, theme: &Theme) {
    match kind {
        SpanKind::Text => {}
        SpanKind::Code | SpanKind::Time => {
            run.background_color = Some(color(theme, Token::CodeSurface).into());
        }
        SpanKind::Link { .. } => {
            let accent = color(theme, Token::TextAccent).into();
            run.color = accent;
            run.underline = Some(UnderlineStyle {
                color: Some(accent),
                thickness: px(1.0),
                wavy: false,
            });
        }
        SpanKind::Mention => {
            run.color = color(theme, Token::TextAccent).into();
            run.background_color = Some(color(theme, Token::MentionSurface).into());
            run.font.weight = FontWeight::MEDIUM;
        }
    }
}

/// `runs` with `range` given the background `selection`, splitting runs at its ends.
pub fn mark(runs: Vec<TextRun>, range: &Range<usize>, selection: Hsla) -> Vec<TextRun> {
    let mut marked = Vec::with_capacity(runs.len() + 2);
    let mut start = 0;
    for run in runs {
        let end = start + run.len;
        let inside = range.start.max(start)..range.end.min(end);
        if inside.is_empty() {
            marked.push(run);
        } else {
            let pieces = [
                (start..inside.start, None),
                (inside.clone(), Some(selection)),
                (inside.end..end, None),
            ];
            for (piece, background) in pieces {
                if !piece.is_empty() {
                    marked.push(TextRun {
                        len: piece.len(),
                        background_color: background.or(run.background_color),
                        ..run.clone()
                    });
                }
            }
        }
        start = end;
    }
    marked
}

#[cfg(test)]
mod tests {
    use gpui::{Hsla, TextRun, font, red};
    use proptest::prelude::*;

    use super::mark;

    fn plain(len: usize) -> TextRun {
        TextRun {
            len,
            font: font("Test"),
            color: Hsla::default(),
            background_color: None,
            underline: None,
            strikethrough: None,
        }
    }

    proptest! {
        #[test]
        fn marking_keeps_the_text_and_marks_exactly_the_range(
            lengths in prop::collection::vec(1usize..20, 1..8),
            a in 0usize..160,
            b in 0usize..160,
        ) {
            let total: usize = lengths.iter().sum();
            let range = a.min(b).min(total)..a.max(b).min(total);
            let runs = mark(lengths.iter().map(|len| plain(*len)).collect(), &range, red());
            prop_assert_eq!(runs.iter().map(|run| run.len).sum::<usize>(), total);
            let mut at = 0;
            for run in &runs {
                prop_assert!(run.len > 0);
                let inside = at >= range.start && at + run.len <= range.end;
                prop_assert_eq!(run.background_color.is_some(), inside && !range.is_empty());
                at += run.len;
            }
        }
    }
}
