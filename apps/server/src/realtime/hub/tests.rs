use partycast_protocol::ClientStatus;
use partycast_protocol::PresenceStatus::{Idle, Offline, Online};

use super::*;
use crate::realtime::presence::MAX_CONNECTIONS;

fn deleted(seq: u64) -> ServerFrame {
    ServerFrame::ChannelDeleted { seq, channel_id: 1 }
}

fn at(hub: &Hub, seq: u64) -> Cursor {
    Cursor {
        epoch: hub.epoch.clone(),
        seq,
    }
}

#[test]
fn a_resuming_client_gets_exactly_what_it_missed() {
    let hub = Hub::default();
    hub.broadcast(deleted);
    hub.notify(9, deleted);
    hub.flash(deleted);
    hub.broadcast(deleted);
    let subscription = hub.connect(1, Some(&at(&hub, 1)), false).unwrap();
    assert!(subscription.resumed);
    let seqs: Vec<u64> = subscription.replay.iter().map(|e| e.seq).collect();
    assert_eq!(seqs, [4, 5], "skips others' and unreplayable events");
    assert_eq!(subscription.cursor.seq, 5);
}

#[test]
fn resuming_from_too_long_ago_another_run_or_the_future_fails() {
    let hub = Hub::default();
    for _ in 0..REPLAY {
        hub.broadcast(deleted);
    }
    // Each first connection publishes a presence event, moving the buffer on.
    let kept = hub.connect(1, Some(&at(&hub, 1)), false).unwrap();
    assert!(kept.resumed, "events 2 onwards are kept");
    let dropped = hub.connect(2, Some(&at(&hub, 1)), false).unwrap();
    assert!(!dropped.resumed, "event 2 was dropped");
    let previous_run = Cursor {
        epoch: "previous run".into(),
        seq: 4000,
    };
    assert!(!hub.connect(3, Some(&previous_run), false).unwrap().resumed);
    assert!(
        !hub.connect(4, Some(&at(&hub, 1_000_000)), false)
            .unwrap()
            .resumed
    );
    assert!(!hub.connect(5, None, false).unwrap().resumed);
}

/// The frames a receiver has been sent so far.
fn drain(receiver: &mut broadcast::Receiver<Arc<Event>>) -> Vec<ServerFrame> {
    std::iter::from_fn(|| receiver.try_recv().ok().map(|event| event.frame.clone())).collect()
}

#[test]
fn presence_follows_the_first_and_last_connection() {
    let hub = Hub::default();
    let mut watcher = hub.connect(1, None, false).unwrap().receiver;
    assert_eq!(drain(&mut watcher), [], "subscribed after its own presence");
    let first = hub.connect(2, None, false).unwrap().connection;
    assert_eq!(drain(&mut watcher), [presence(2, 2, Online)]);
    let second = hub.connect(2, None, false).unwrap().connection;
    assert_eq!(hub.connections(), 3);
    hub.disconnect(2, first);
    assert_eq!(drain(&mut watcher), [], "member 2 is still connected once");
    hub.disconnect(2, second);
    assert_eq!(drain(&mut watcher), [presence(3, 2, Offline)]);
    assert_eq!(hub.connections(), 1);
}

#[test]
fn statuses_are_announced_in_order_when_the_members_status_changes() {
    let hub = Hub::default();
    let mut watcher = hub.connect(1, None, false).unwrap().receiver;
    let desk = hub.connect(2, None, false).unwrap().connection;
    let phone = hub.connect(2, None, false).unwrap().connection;
    hub.report(2, desk, ClientStatus::Idle);
    hub.report(2, phone, ClientStatus::Idle);
    hub.report(2, phone, ClientStatus::Unknown);
    hub.report(2, desk, ClientStatus::Online);
    hub.disconnect(2, desk);
    hub.disconnect(2, phone);
    let expected = [
        presence(2, 2, Online),
        presence(3, 2, Idle),
        presence(4, 2, Online),
        presence(5, 2, Idle),
        presence(6, 2, Offline),
    ];
    assert_eq!(drain(&mut watcher), expected);
}

#[test]
fn ready_lists_every_connected_members_status() {
    let hub = Hub::default();
    let away = hub.connect(3, None, false).unwrap().connection;
    hub.report(3, away, ClientStatus::Idle);
    hub.connect(1, None, false);
    let subscription = hub.connect(2, None, false).unwrap();
    let statuses: Vec<(u64, PresenceStatus)> = subscription
        .presences
        .iter()
        .map(|presence| (presence.member_id, presence.status))
        .collect();
    assert_eq!(statuses, [(1, Online), (2, Online), (3, Idle)]);
}

#[test]
fn presence_frames_keep_online_for_older_clients() {
    let json = |status| serde_json::to_value(presence(1, 2, status)).unwrap();
    assert_eq!(json(Idle)["online"], true);
    assert_eq!(json(Online)["online"], true);
    assert_eq!(json(Offline)["online"], false);
    assert_eq!(json(Idle)["status"], "idle");
}

#[test]
fn connections_per_member_are_capped() {
    let hub = Hub::default();
    let connections: Vec<u64> = (0..MAX_CONNECTIONS)
        .map(|_| hub.connect(1, None, false).unwrap().connection)
        .collect();
    assert!(hub.connect(1, None, false).is_none());
    hub.disconnect(1, connections[0]);
    assert!(hub.connect(1, None, false).is_some());
}
