use partycast_protocol::ClientStatus;
use partycast_protocol::PresenceStatus::{Idle, Offline, Online};

use super::*;

#[test]
fn a_member_shows_their_most_active_connection() {
    let mut presences = Presences::default();
    assert_eq!(presences.status(7), Offline);
    let (desk, changed) = presences.connect(7).unwrap();
    assert_eq!(changed, Some(Online));
    let (phone, changed) = presences.connect(7).unwrap();
    assert_eq!((changed, presences.connections()), (None, 2));
    assert_eq!(
        presences.report(7, desk, ClientStatus::Idle),
        None,
        "the phone is online"
    );
    assert_eq!(presences.report(7, phone, ClientStatus::Idle), Some(Idle));
    assert_eq!(presences.report(7, phone, ClientStatus::Idle), None);
    assert_eq!(presences.disconnect(7, desk), None);
    assert_eq!(presences.disconnect(7, phone), Some(Offline));
    assert_eq!((presences.connections(), presences.snapshot()), (0, vec![]));
}

#[test]
fn unknown_statuses_and_connections_are_ignored() {
    let mut presences = Presences::default();
    let (connection, _) = presences.connect(1).unwrap();
    assert_eq!(presences.report(1, connection, ClientStatus::Unknown), None);
    assert_eq!(presences.status(1), Online);
    let idle = ClientStatus::Idle;
    assert_eq!(
        presences.report(2, connection, idle),
        None,
        "not member 2's"
    );
    assert_eq!(
        presences.report(1, connection + 1, idle),
        None,
        "no such one"
    );
    assert_eq!(presences.disconnect(2, connection), None);
}

#[test]
fn a_report_within_the_interval_waits_and_the_latest_applies() {
    let start = Instant::now();
    let mut throttle = StatusThrottle::default();
    assert_eq!(throttle.due(), None);
    let (online, idle) = (ClientStatus::Online, ClientStatus::Idle);
    assert_eq!(throttle.report(idle, start), Some(idle));
    assert_eq!(throttle.due(), None, "nothing waits");
    let soon = start + STATUS_INTERVAL / 2;
    assert_eq!(throttle.report(online, soon), None);
    assert_eq!(throttle.report(idle, soon), None);
    let due = start + STATUS_INTERVAL;
    assert_eq!(throttle.due(), Some(due));
    assert_eq!(throttle.take_due(due - Duration::from_millis(1)), None);
    assert_eq!(throttle.take_due(due), Some(idle));
    assert_eq!((throttle.due(), throttle.take_due(due)), (None, None));
    assert_eq!(throttle.report(online, due + STATUS_INTERVAL / 2), None);
    assert_eq!(throttle.report(online, due + STATUS_INTERVAL), Some(online));
    assert_eq!(throttle.due(), None, "the waiting report was replaced");
}
