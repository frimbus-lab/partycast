use proptest::prelude::*;

use super::*;

/// A change a member makes, as the server would commit it.
#[derive(Debug, Clone)]
enum Change {
    Send { channel: u64 },
    Edit { pick: prop::sample::Index },
    Delete { pick: prop::sample::Index },
}

fn changes() -> impl Strategy<Value = Vec<Change>> {
    let change = prop_oneof![
        3 => (1..=2_u64).prop_map(|channel| Change::Send { channel }),
        1 => any::<prop::sample::Index>().prop_map(|pick| Change::Edit { pick }),
        1 => any::<prop::sample::Index>().prop_map(|pick| Change::Delete { pick }),
    ];
    prop::collection::vec(change, 0..40)
}

/// A server's messages, which commits changes and numbers their events.
#[derive(Default)]
struct Server {
    messages: BTreeMap<u64, Message>,
    next_id: u64,
    seq: u64,
}

impl Server {
    /// Commits `change` and returns its event, if it changed anything.
    fn commit(&mut self, change: &Change, template: &Message) -> Option<ServerFrame> {
        self.seq += 1;
        match change {
            Change::Send { channel } => Some(self.send(*channel, template)),
            Change::Edit { pick } => self.edit(*self.pick(*pick)?),
            Change::Delete { pick } => self.delete(*self.pick(*pick)?),
        }
    }

    fn send(&mut self, channel: u64, template: &Message) -> ServerFrame {
        self.next_id += 1;
        let message = Message {
            id: self.next_id,
            channel_id: channel,
            content: format!("message {}", self.next_id),
            edited_at: None,
            ..template.clone()
        };
        self.messages.insert(message.id, message.clone());
        ServerFrame::MessageCreated {
            seq: self.seq,
            message,
        }
    }

    fn edit(&mut self, id: u64) -> Option<ServerFrame> {
        let seq = self.seq;
        let message = self.messages.get_mut(&id)?;
        message.content = format!("edited at {seq}");
        message.edited_at = Some(seq);
        let message = message.clone();
        Some(ServerFrame::MessageUpdated { seq, message })
    }

    fn delete(&mut self, id: u64) -> Option<ServerFrame> {
        let message = self.messages.remove(&id)?;
        Some(ServerFrame::MessageDeleted {
            seq: self.seq,
            channel_id: message.channel_id,
            message_id: id,
        })
    }

    fn pick(&self, pick: prop::sample::Index) -> Option<&u64> {
        if self.messages.is_empty() {
            return None;
        }
        self.messages.keys().nth(pick.index(self.messages.len()))
    }

    /// What `GET /channels/{id}/messages` would list, oldest first.
    fn list(&self, channel: u64) -> Vec<Message> {
        self.messages
            .values()
            .filter(|message| message.channel_id == channel)
            .cloned()
            .collect()
    }
}

proptest! {
    // Each case generates a whole message as the template; fewer cases keep
    // the test quick, and the changes still cover every order of kinds.
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn events_after_a_reload_end_where_the_server_list_is(
        before in changes(),
        after in changes(),
        template in any::<Message>(),
    ) {
        let mut server = Server::default();
        for change in &before {
            server.commit(change, &template);
        }
        let mut conversation = Conversation::new(1);
        conversation.reload(server.list(1));
        for change in &after {
            if let Some(event) = server.commit(change, &template) {
                conversation.apply(&event);
            }
        }
        let held: Vec<Message> = conversation.messages().cloned().collect();
        prop_assert_eq!(held, server.list(1));
    }
}

#[test]
fn a_deleted_channel_holds_no_messages() {
    let mut conversation = Conversation::new(3);
    let template = Message {
        id: 1,
        channel_id: 3,
        author_id: None,
        content: "hi".into(),
        reply_to: None,
        mentions: Vec::new(),
        reactions: Vec::new(),
        attachments: Vec::new(),
        silent: false,
        created_at: 0,
        edited_at: None,
    };
    conversation.reload([template]);
    conversation.apply(&ServerFrame::ChannelDeleted {
        seq: 2,
        channel_id: 3,
    });
    assert_eq!(conversation.messages().count(), 0);
}
