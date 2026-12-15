//! The messages of one channel in order, kept current by realtime events.
//! Only what the tests of this slice need to see what arrived; the chat
//! view's own model is built elsewhere.

use std::collections::BTreeMap;

use partycast_protocol::{Message, ServerFrame};

/// One channel's messages, ordered by id, which is the order they were sent.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Conversation {
    channel_id: u64,
    messages: BTreeMap<u64, Message>,
}

impl Conversation {
    pub fn new(channel_id: u64) -> Self {
        Self {
            channel_id,
            messages: BTreeMap::new(),
        }
    }

    pub const fn channel_id(&self) -> u64 {
        self.channel_id
    }

    /// Replaces what is held with `page`, a list read over HTTP, such as
    /// after a `ready` that did not resume.
    pub fn reload(&mut self, page: impl IntoIterator<Item = Message>) {
        self.messages = page
            .into_iter()
            .filter(|message| message.channel_id == self.channel_id)
            .map(|message| (message.id, message))
            .collect();
    }

    /// Applies one event; other channels' events and other kinds change
    /// nothing. An edit of a message not held is ignored: it belongs to a
    /// part of the history that was never loaded.
    pub fn apply(&mut self, frame: &ServerFrame) {
        match frame {
            ServerFrame::MessageCreated { message, .. }
                if message.channel_id == self.channel_id =>
            {
                self.messages.insert(message.id, message.clone());
            }
            ServerFrame::MessageUpdated { message, .. }
                if message.channel_id == self.channel_id =>
            {
                if let Some(held) = self.messages.get_mut(&message.id) {
                    *held = message.clone();
                }
            }
            ServerFrame::MessageDeleted {
                channel_id,
                message_id,
                ..
            } if *channel_id == self.channel_id => {
                self.messages.remove(message_id);
            }
            ServerFrame::ChannelDeleted { channel_id, .. } if *channel_id == self.channel_id => {
                self.messages.clear();
            }
            _ => {}
        }
    }

    /// The messages, oldest first.
    pub fn messages(&self) -> impl Iterator<Item = &Message> {
        self.messages.values()
    }
}

#[cfg(test)]
#[path = "conversation/tests.rs"]
mod tests;
