use partycast_client_core::servers::{Api, Conversation, JoinedServer, MAX_PAGE, Page, Realtime};
use partycast_protocol::{ChannelKind, Message, SendMessage, ServerFrame};

use crate::harness::{Device, TestServer, next_message_frame, within};

/// Two members of one server: Ana, who writes, and Bia, who reads.
async fn two_members(server: &TestServer) -> (JoinedServer, JoinedServer) {
    let invitation = server.invitation().await;
    let ana = Device::new().join(&invitation).await;
    let bia = Device::new().join(&invitation).await;
    (ana, bia)
}

async fn text_channel(api: &Api) -> u64 {
    let channels = within("listing channels", api.channels()).await.unwrap();
    channels
        .iter()
        .find(|channel| channel.kind == ChannelKind::Text)
        .expect("a text channel")
        .id
}

async fn say(api: &Api, channel: u64, content: &str) -> Message {
    let message = SendMessage {
        content: content.to_owned(),
        reply_to: None,
        mention_replied: None,
        silent: None,
        attachments: None,
    };
    within("sending", api.send_message(channel, &message))
        .await
        .unwrap()
}

async fn history(api: &Api, channel: u64) -> Vec<Message> {
    within(
        "reading history",
        api.messages(channel, Page::Latest, MAX_PAGE),
    )
    .await
    .unwrap()
}

/// Bia's realtime connection, and her view of `channel` loaded after `ready`.
async fn listen(bia: &JoinedServer, channel: u64) -> (Realtime, Conversation) {
    let mut realtime = bia.connect();
    let ready = next_message_frame(&mut realtime).await;
    assert!(matches!(ready, ServerFrame::Ready { resumed: false, .. }));
    let mut conversation = Conversation::new(channel);
    conversation.reload(history(&bia.api(), channel).await);
    (realtime, conversation)
}

/// What a message frame says: its kind, the message's id and, for an edit,
/// the new content.
fn describe(frame: &ServerFrame) -> (&'static str, u64, Option<String>) {
    match frame {
        ServerFrame::MessageCreated { message, .. } => ("created", message.id, None),
        ServerFrame::MessageUpdated { message, .. } => {
            ("updated", message.id, Some(message.content.clone()))
        }
        ServerFrame::MessageDeleted { message_id, .. } => ("deleted", *message_id, None),
        other => panic!("unexpected {other:?}"),
    }
}

#[tokio::test]
async fn a_message_sent_edited_and_deleted_reaches_another_member_in_order() {
    let server = TestServer::start().await;
    let (ana, bia) = two_members(&server).await;
    let channel = text_channel(&ana.api()).await;
    let (mut realtime, mut conversation) = listen(&bia, channel).await;

    let api = ana.api();
    let kept = say(&api, channel, "hello").await;
    let changed = say(&api, channel, "a first draft").await;
    let edit = api.edit_message(changed.id, "a second draft");
    within("editing", edit).await.unwrap();
    within("deleting", api.delete_message(kept.id))
        .await
        .unwrap();

    let mut seen = Vec::new();
    for _ in 0..4 {
        let frame = next_message_frame(&mut realtime).await;
        conversation.apply(&frame);
        seen.push(describe(&frame));
    }
    let expected = [
        ("created", kept.id, None),
        ("created", changed.id, None),
        ("updated", changed.id, Some("a second draft".to_owned())),
        ("deleted", kept.id, None),
    ];
    assert_eq!(seen, expected);
    let held: Vec<Message> = conversation.messages().cloned().collect();
    assert_eq!(held, history(&bia.api(), channel).await);
}

#[tokio::test]
async fn history_pages_are_oldest_first_around_a_cursor() {
    let server = TestServer::start().await;
    let (ana, _) = two_members(&server).await;
    let api = ana.api();
    let channel = text_channel(&api).await;
    let mut sent = Vec::new();
    for n in 0..5 {
        sent.push(say(&api, channel, &format!("message {n}")).await.id);
    }

    let ids = |page: Vec<Message>| page.into_iter().map(|m| m.id).collect::<Vec<_>>();
    let latest = within("a page", api.messages(channel, Page::Latest, 2))
        .await
        .unwrap();
    assert_eq!(ids(latest), sent[3..]);
    let before = within("a page", api.messages(channel, Page::Before(sent[3]), 2))
        .await
        .unwrap();
    assert_eq!(ids(before), sent[1..3]);
    let after = within("a page", api.messages(channel, Page::After(sent[0]), 2))
        .await
        .unwrap();
    assert_eq!(ids(after), sent[1..3]);
    let around = within("a page", api.messages(channel, Page::Around(sent[2]), 3))
        .await
        .unwrap();
    assert_eq!(ids(around), sent[1..4]);
}
