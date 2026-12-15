//! Text selection over the messages of a channel. A place is a byte offset in one
//! block of one message, so a selection can start in one message and end in
//! another, and the text it copies is built from the blocks between, whether or
//! not they are on screen.

use std::ops::Range;

use super::display::Block;

/// A place in a channel's text: a byte offset in block `block` of message `message`.
/// Places order as the text reads, so the smaller of two comes first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Place {
    pub message: usize,
    pub block: usize,
    pub offset: usize,
}

/// Where a selection started (`anchor`) and where it is now (`head`), in either
/// order.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Selection {
    pub anchor: Place,
    pub head: Place,
}

impl Selection {
    /// An empty selection at `place`.
    pub fn at(place: Place) -> Self {
        Self {
            anchor: place,
            head: place,
        }
    }

    pub fn start(&self) -> Place {
        self.anchor.min(self.head)
    }

    pub fn end(&self) -> Place {
        self.anchor.max(self.head)
    }

    pub fn is_empty(&self) -> bool {
        self.anchor == self.head
    }

    /// The part of block `block` of message `message`, `len` bytes long, that the
    /// selection covers; `None` when it covers none of it.
    pub fn range_in(&self, message: usize, block: usize, len: usize) -> Option<Range<usize>> {
        let (start, end) = (self.start(), self.end());
        let here = (message, block);
        if here < (start.message, start.block) || here > (end.message, end.block) {
            return None;
        }
        let from = if here == (start.message, start.block) {
            start.offset.min(len)
        } else {
            0
        };
        let to = if here == (end.message, end.block) {
            end.offset.min(len)
        } else {
            len
        };
        (from < to).then_some(from..to)
    }

    /// The selected text: the copy text of each covered block (see
    /// [`Block::copy_text`]), one line between blocks and between messages.
    /// `blocks_of` gives the blocks of a message, which need not be on screen.
    pub fn text(&self, mut blocks_of: impl FnMut(usize) -> Vec<Block>, hidden: &str) -> String {
        let mut pieces = Vec::new();
        for message in self.start().message..=self.end().message {
            for (index, block) in blocks_of(message).iter().enumerate() {
                if let Some(range) = self.range_in(message, index, block.text.len()) {
                    pieces.push(block.copy_text(range, hidden));
                }
            }
        }
        pieces.join("\n")
    }
}
