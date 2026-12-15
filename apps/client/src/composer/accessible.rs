//! The composer's text as a screen reader needs it. GPUI 0.3.0 gives a text input
//! a role, a name and a value, but no text runs, so screen readers that follow the
//! caret (NVDA and Narrator through UI Automation, VoiceOver, Orca) cannot tell
//! which character it is on. AccessKit's model for editable text is one `TextRun`
//! node per line, with the length of each character and where words start, and a
//! text selection on the field that points into those runs; this builds that.

use std::ops::Range;

use accesskit::{Node, NodeId, TextPosition, TextSelection};
use gpui::{A11ySubtreeBuilder, Role};
use unicode_segmentation::UnicodeSegmentation;

/// One line of the composer's text, as AccessKit describes a text run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Line {
    /// The line, with its line feed if it has one.
    pub value: String,
    /// The UTF-8 length of each character (grapheme cluster), the line feed included.
    pub lengths: Vec<u8>,
    /// The index of each character that starts a word.
    pub word_starts: Vec<u8>,
    /// Where the line starts in the content, in bytes.
    pub start: usize,
}

/// The lines of `content`.
pub fn lines(content: &str) -> Vec<Line> {
    let mut start = 0;
    content
        .split_inclusive('\n')
        .chain(content.is_empty().then_some(""))
        .chain((content.ends_with('\n')).then_some(""))
        .map(|value| {
            let line = describe(value, start);
            start += value.len();
            line
        })
        .collect()
}

fn describe(value: &str, start: usize) -> Line {
    let mut lengths = Vec::new();
    let mut word_starts = Vec::new();
    let mut after_space = true;
    for (index, grapheme) in value.graphemes(true).enumerate() {
        let space = grapheme.chars().all(char::is_whitespace);
        if after_space && !space {
            word_starts.push(u8::try_from(index).unwrap_or(u8::MAX));
        }
        after_space = space;
        lengths.push(u8::try_from(grapheme.len()).unwrap_or(u8::MAX));
    }
    Line {
        value: value.to_owned(),
        lengths,
        word_starts,
        start,
    }
}

/// The line and character index of byte `offset` among `lines`.
pub fn position(lines: &[Line], offset: usize) -> (usize, usize) {
    let line = lines
        .iter()
        .rposition(|line| line.start <= offset)
        .unwrap_or(0);
    let mut at = lines[line].start;
    let mut character = 0;
    for length in &lines[line].lengths {
        if at >= offset {
            break;
        }
        at += usize::from(*length);
        character += 1;
    }
    (line, character)
}

/// Adds the text runs of `content` under the composer's node, and the selection
/// (`selected`, with the caret at its start when `reversed`) on the composer.
pub fn add_text(
    builder: &mut A11ySubtreeBuilder,
    content: &str,
    selected: &Range<usize>,
    reversed: bool,
) {
    let lines = lines(content);
    let ids: Vec<NodeId> = (0..lines.len())
        .map(|index| builder.synthetic_node_id(("line", index)))
        .collect();
    for (line, id) in lines.iter().zip(&ids) {
        let mut node = Node::new(Role::TextRun);
        node.set_value(line.value.clone());
        node.set_character_lengths(line.lengths.clone());
        node.set_word_starts(line.word_starts.clone());
        builder.push_child(*id, node);
    }
    let at = |offset| {
        let (line, character_index) = position(&lines, offset);
        TextPosition {
            node: ids[line],
            character_index,
        }
    };
    let (anchor, focus) = if reversed {
        (selected.end, selected.start)
    } else {
        (selected.start, selected.end)
    };
    builder.parent_node().set_text_selection(TextSelection {
        anchor: at(anchor),
        focus: at(focus),
    });
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::{lines, position};

    #[test]
    fn each_line_keeps_its_line_feed_and_counts_characters_not_bytes() {
        let described = lines("olá mundo\nção 👨‍👩‍👧\n");
        let values: Vec<&str> = described.iter().map(|line| line.value.as_str()).collect();
        assert_eq!(values, ["olá mundo\n", "ção 👨‍👩‍👧\n", ""]);
        assert_eq!(described[0].lengths, [1, 1, 2, 1, 1, 1, 1, 1, 1, 1]);
        assert_eq!(described[0].word_starts, [0, 4]);
        assert_eq!(
            described[1].lengths.len(),
            6,
            "the family emoji is one character"
        );
        assert_eq!(position(&described, 0), (0, 0));
        assert_eq!(position(&described, "olá".len()), (0, 3));
        assert_eq!(position(&described, "olá mundo\n".len()), (1, 0));
    }

    #[test]
    fn empty_text_is_one_empty_line() {
        let described = lines("");
        assert_eq!(described.len(), 1);
        assert_eq!(position(&described, 0), (0, 0));
    }

    proptest! {
        #[test]
        fn the_lines_add_up_to_the_text(text in "[a-zçã \n]{0,40}") {
            let described = lines(&text);
            let joined: String = described.iter().map(|line| line.value.as_str()).collect();
            prop_assert_eq!(&joined, &text);
            for line in &described {
                let total: usize = line.lengths.iter().map(|length| usize::from(*length)).sum();
                prop_assert_eq!(total, line.value.len());
            }
            let (last, character) = position(&described, text.len());
            prop_assert_eq!(last, described.len() - 1);
            prop_assert_eq!(character, described[last].lengths.len());
        }
    }
}
