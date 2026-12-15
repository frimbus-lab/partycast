use partycast_client_core::servers::{Api, BACKOFF_CAP, ConnectionState, Realtime};
use partycast_protocol::{SendMessage, ServerFrame};

use crate::harness::{Device, TestServer, next_message_frame, until, within};

/// Sends `content` to the first channel and returns the message's id.
async fn send(api: &Api, content: &str) -> u64 {
    let message = SendMessage {
        content: content.to_owned(),
        reply_to: None,
        mention_replied: None,
        silent: None,
        attachments: None,
    };
    within("sending", api.send_message(1, &message))
        .await
        .unwrap()
        .id
}

/// The ids of the messages created from now until `last`, in order of
/// arrival; anything else about messages fails the test.
async fn created_until(realtime: &mut Realtime, last: u64) -> Vec<u64> {
    let mut arrived = Vec::new();
    while arrived.last() != Some(&last) {
        match next_message_frame(realtime).await {
            ServerFrame::MessageCreated { message, .. } => arrived.push(message.id),
            other => panic!("unexpected {other:?}"),
        }
    }
    arrived
}

/// Cuts every connection, and waits until the client waits on its clock to
/// try again.
async fn cut(server: &TestServer, realtime: &Realtime) {
    server.drop_connections();
    until(realtime, "waiting to resume", |state| {
        matches!(
            state,
            ConnectionState::Resuming {
                retry_at: Some(_),
                ..
            }
        )
    })
    .await;
}

/// Bia's connection is cut; Ana writes while it is down. Once Bia's clock
/// reaches the end of the backoff, the connection resumes from its cursor:
/// what was missed arrives once, in order, and nothing from before the drop
/// arrives again.
#[tokio::test]
async fn a_dropped_connection_resumes_without_losing_or_repeating_an_event() {
    let server = TestServer::start().await;
    let invitation = server.invitation().await;
    let ana = Device::new().join(&invitation).await.api();
    let bia = Device::new();
    let mut realtime = bia.join(&invitation).await.connect();
    assert!(matches!(
        next_message_frame(&mut realtime).await,
        ServerFrame::Ready { .. }
    ));
    let before = send(&ana, "before").await;
    assert_eq!(created_until(&mut realtime, before).await, [before]);

    cut(&server, &realtime).await;
    let missed = [send(&ana, "missed").await, send(&ana, "missed too").await];
    bia.clock.advance(BACKOFF_CAP);

    let ready = next_message_frame(&mut realtime).await;
    assert!(
        matches!(ready, ServerFrame::Ready { resumed: true, .. }),
        "{ready:?}"
    );
    assert!(matches!(realtime.state(), ConnectionState::Live));
    let after = send(&ana, "after").await;
    assert_eq!(
        created_until(&mut realtime, after).await,
        [missed[0], missed[1], after]
    );
}
