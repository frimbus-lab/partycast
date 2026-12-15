//! A channel's conversation without a user interface: its messages, how they group
//! by author, what each one shows, what a selection of them copies and what a screen
//! reader reads. The app draws what this decides.
//!
//! In this preview the channel is a demo with generated messages; nothing is sent.

pub mod demo;
pub mod display;
mod random;
pub mod selection;
pub mod time;

use std::collections::HashMap;

pub use display::{Block, BlockKind, Emphasis, HIDDEN_SPOILER, Span, SpanKind, Spoiler};
pub use selection::{Place, Selection};
pub use time::Times;

/// Messages this close to the previous one by the same author join its group, as
/// in the Electron client (`rows.ts`).
pub const GROUP_WINDOW_SECONDS: u64 = 7 * 60;

/// What a screen reader says for a hidden spoiler.
pub const SPOKEN_SPOILER: &str = "(spoiler)";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Member {
    pub id: u64,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Message {
    pub id: u64,
    pub author: u64,
    /// Unix seconds.
    pub created_at: u64,
    pub content: String,
    /// Members the content mentions; other `<@id>` show as written.
    pub mentions: Vec<u64>,
}

/// One channel's messages, oldest first, and which spoilers the reader revealed.
#[derive(Clone, Debug)]
pub struct Channel {
    pub name: String,
    members: Vec<Member>,
    messages: Vec<Message>,
    /// The spoilers revealed, by message id.
    revealed: HashMap<u64, Vec<usize>>,
}

impl Channel {
    /// The demo channel: `count` generated messages from `seed`.
    pub fn demo(seed: u64, count: usize) -> Self {
        let members = demo::members();
        Self {
            name: "Demo channel".to_owned(),
            messages: demo::messages(seed, count, &members),
            members,
            revealed: HashMap::new(),
        }
    }

    pub fn messages(&self) -> &[Message] {
        &self.messages
    }

    pub fn len(&self) -> usize {
        self.messages.len()
    }

    pub fn is_empty(&self) -> bool {
        self.messages.is_empty()
    }

    /// The name of member `id`, or a stand-in for one who is not in the channel.
    pub fn name_of(&self, id: u64) -> &str {
        self.members
            .iter()
            .find(|member| member.id == id)
            .map_or("Unknown member", |member| member.name.as_str())
    }

    /// Whether message `index` starts a group, and so shows its author and time.
    pub fn starts_group(&self, index: usize) -> bool {
        let Some(message) = self.messages.get(index) else {
            return false;
        };
        let Some(previous) = index.checked_sub(1).and_then(|i| self.messages.get(i)) else {
            return true;
        };
        previous.author != message.author
            || message.created_at < previous.created_at
            || message.created_at - previous.created_at > GROUP_WINDOW_SECONDS
    }

    /// The blocks message `index` shows; none for an index the channel does not have.
    pub fn blocks(&self, index: usize, times: &Times) -> Vec<Block> {
        let Some(message) = self.messages.get(index) else {
            return Vec::new();
        };
        let mentions: Vec<(u64, String)> = message
            .mentions
            .iter()
            .map(|id| (*id, self.name_of(*id).to_owned()))
            .collect();
        let scope = display::Scope {
            mentions: &mentions,
            times,
            revealed: self.revealed.get(&message.id).map_or(&[], Vec::as_slice),
        };
        display::blocks(&message.content, &scope)
    }

    /// What a screen reader reads for message `index`: author, time and content.
    pub fn spoken(&self, index: usize, times: &Times) -> String {
        let Some(message) = self.messages.get(index) else {
            return String::new();
        };
        let content = display::plain(&self.blocks(index, times), SPOKEN_SPOILER);
        format!(
            "{}, {}: {content}",
            self.name_of(message.author),
            times.message(message.created_at)
        )
    }

    /// Reveals spoiler `spoiler` of message `index`.
    pub fn reveal(&mut self, index: usize, spoiler: usize) {
        if let Some(message) = self.messages.get(index) {
            let revealed = self.revealed.entry(message.id).or_default();
            if !revealed.contains(&spoiler) {
                revealed.push(spoiler);
            }
        }
    }

    /// Reveals every spoiler of message `index`; false when it had none hidden.
    pub fn reveal_all(&mut self, index: usize, times: &Times) -> bool {
        let hidden: Vec<usize> = self
            .blocks(index, times)
            .iter()
            .flat_map(|block| block.spans.iter())
            .filter_map(|span| span.spoiler.filter(|spoiler| !spoiler.revealed))
            .map(|spoiler| spoiler.index)
            .collect();
        for spoiler in &hidden {
            self.reveal(index, *spoiler);
        }
        !hidden.is_empty()
    }

    /// Adds `content` as a new message from the reader at `now` (Unix seconds) and
    /// returns its index; content of only whitespace adds nothing.
    pub fn send(&mut self, content: &str, now: u64) -> Option<usize> {
        if content.trim().is_empty() {
            return None;
        }
        let index = self.messages.len();
        let at = self
            .messages
            .last()
            .map_or(now, |last| now.max(last.created_at));
        let message = demo::message(index, demo::YOU, at, content.to_owned(), &self.members);
        self.messages.push(message);
        Some(index)
    }

    /// The text `selection` copies.
    pub fn selected_text(&self, selection: &Selection, times: &Times) -> String {
        selection.text(|index| self.blocks(index, times), HIDDEN_SPOILER)
    }
}

#[cfg(test)]
mod tests;
