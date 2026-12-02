//! History around a message and reply mentions, against `docs/spec/chat.md` §3.

use std::collections::BTreeSet;

use partycast_protocol::{ChannelKind, Role, SendMessage};
use proptest::prelude::*;
use proptest::sample::Index;
use rusqlite::Connection;

use super::*;
use crate::{channels, db, members};

fn member(connection: &Connection, key: &str) -> u64 {
    members::create(connection, "Ana", Role::Member, key, 0)
        .unwrap()
        .id
}

fn request(content: &str) -> SendMessage {
    SendMessage {
        content: content.to_owned(),
        reply_to: None,
        mention_replied: None,
        silent: None,
        attachments: None,
    }
}

/// Sends a message to channel 1 or 2 for each entry of `layout`, deletes
/// those marked, and returns the ids left in channel 1.
fn history(connection: &Connection, layout: &[(bool, bool)]) -> Vec<u64> {
    let author = member(connection, "author");
    channels::create(connection, "other", ChannelKind::Text, 0).unwrap();
    let mut kept = Vec::new();
    for &(first, deleted) in layout {
        let channel = if first { 1 } else { 2 };
        let message = create(connection, channel, author, &request("hi"), 0).unwrap();
        if deleted {
            delete(connection, message.id).unwrap();
        } else if first {
            kept.push(message.id);
        }
    }
    kept
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn around_returns_a_window_centred_on_its_message(
        layout in prop::collection::vec(any::<(bool, bool)>(), 1..60),
        pick in any::<Index>(),
        limit in 1..=24_u32,
    ) {
        let connection = db::in_memory();
        let kept = history(&connection, &layout);
        prop_assume!(!kept.is_empty());
        let position = pick.index(kept.len());
        let page = list(&connection, 1, Page::Around(kept[position]), limit).unwrap();
        let ids: Vec<u64> = page.iter().map(|message| message.id).collect();
        let start = kept.iter().position(|&id| id == ids[0]).unwrap();
        prop_assert_eq!(&kept[start..start + ids.len()], ids.as_slice(), "sorted and contiguous");
        prop_assert_eq!(ids.len(), kept.len().min(limit as usize));
        let (before, after) = (position - start, start + ids.len() - 1 - position);
        let exhausted = start == 0 || start + ids.len() == kept.len();
        prop_assert!(exhausted || before == after || before == after + 1, "{before} {after}");
    }

    #[test]
    fn the_split_fills_the_room_from_both_sides(
        room in 0..100_usize, older in 0..100_usize, newer in 0..100_usize,
    ) {
        let (before, after) = split(room, older, newer);
        prop_assert!(before <= older && after <= newer);
        prop_assert_eq!(before + after, room.min(older + newer));
        if before < older && after < newer {
            prop_assert!(before == after || before == after + 1);
        }
    }
}

/// Who wrote the message being replied to.
#[derive(Debug, Clone, Copy)]
enum Replied {
    Sender,
    Other,
    /// A member who has left since.
    Departed,
}

fn replied() -> impl Strategy<Value = Replied> {
    prop_oneof![
        Just(Replied::Sender),
        Just(Replied::Other),
        Just(Replied::Departed)
    ]
}

/// The mentions a reply should list: the members its content mentions, and
/// the replied-to author when the reply asks for it and they may be pinged.
fn expected(
    content: &[u64],
    replied: Replied,
    author: u64,
    mention_replied: Option<bool>,
) -> BTreeSet<u64> {
    let mut mentions: BTreeSet<u64> = content.iter().copied().filter(|&id| id <= 3).collect();
    if matches!(replied, Replied::Other) && mention_replied == Some(true) {
        mentions.insert(author);
    }
    mentions
}

/// Members 1 (the sender) and 2 stay, 3 may receive mentions, 4 leaves.
fn reply_target(connection: &Connection, replied: Replied) -> (u64, u64) {
    let ids: Vec<u64> = ["a", "b", "c", "d"]
        .iter()
        .map(|key| member(connection, key))
        .collect();
    let author = match replied {
        Replied::Sender => ids[0],
        Replied::Other => ids[1],
        Replied::Departed => ids[3],
    };
    let target = create(connection, 1, author, &request("question"), 0).unwrap();
    connection
        .execute("DELETE FROM members WHERE id = ?1", [ids[3]])
        .unwrap();
    (target.id, author)
}

fn mentioning(ids: &[u64]) -> String {
    let mentions: Vec<String> = ids.iter().map(|id| format!("<@{id}>")).collect();
    mentions.join(" ") + " hey"
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn replies_mention_their_author_once_unless_told_not_to(
        replied in replied(),
        mention_replied in any::<Option<bool>>(),
        silent in any::<Option<bool>>(),
        sent in prop::collection::vec(1..=4_u64, 0..4),
        edited in prop::collection::vec(1..=4_u64, 0..4),
    ) {
        let connection = db::in_memory();
        let (target, author) = reply_target(&connection, replied);
        let reply = SendMessage {
            reply_to: Some(target),
            mention_replied,
            silent,
            ..request(&mentioning(&sent))
        };
        let message = create(&connection, 1, 1, &reply, 0).unwrap();
        let listed = |message: &Message| message.mentions.iter().copied().collect::<BTreeSet<_>>();
        prop_assert_eq!(message.mentions.len(), listed(&message).len(), "no duplicates");
        prop_assert_eq!(listed(&message), expected(&sent, replied, author, mention_replied));
        prop_assert_eq!(message.silent, silent == Some(true));
        let message = edit(&connection, message.id, &mentioning(&edited), 1).unwrap();
        prop_assert_eq!(listed(&message), expected(&edited, replied, author, mention_replied));
        prop_assert_eq!(message.silent, silent == Some(true), "edits keep the flags");
    }
}
