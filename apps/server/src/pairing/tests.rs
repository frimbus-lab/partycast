//! The pairing relay against joining §6 and ADR 0030.

use partycast_protocol::PairingEnd;

use super::slot::{MAX_FRAME, MAX_FRAMES, MAX_TOTAL, Relayed};
use super::*;

fn relay() -> (Arc<ManualClock>, Relay) {
    let clock = Arc::new(ManualClock::default());
    let relay = Relay::new(Arc::clone(&clock) as Arc<dyn Clock>);
    (clock, relay)
}

fn ended(slot: &Slot) -> Option<PairingEnd> {
    *slot.ended().borrow()
}

#[test]
fn a_slot_lives_ten_minutes_from_its_creation() {
    let (clock, relay) = relay();
    let id = relay.open(1).unwrap();
    let slot = relay.find(id).unwrap();
    clock.advance(LIFETIME.saturating_sub(Duration::from_secs(1)));
    relay.sweep();
    assert!(relay.find(id).is_some());
    clock.advance(Duration::from_secs(1));
    assert!(relay.find(id).is_none(), "gone at once, before any sweep");
    relay.sweep();
    assert_eq!(ended(&slot), Some(PairingEnd::Expired));
    assert_eq!(relay.open_slots(), 0);
}

#[test]
fn a_member_has_one_open_slot() {
    let (_, relay) = relay();
    let first = relay.open(1).unwrap();
    let earlier = relay.find(first).unwrap();
    let second = relay.open(1).unwrap();
    relay.open(2).unwrap();
    assert_ne!(first, second);
    assert!(relay.find(first).is_none());
    assert_eq!(ended(&earlier), Some(PairingEnd::Expired));
    assert_eq!(relay.open_slots(), 2);
}

#[test]
fn the_first_reason_to_end_stays() {
    let (_, relay) = relay();
    let id = relay.open(1).unwrap();
    let slot = relay.find(id).unwrap();
    relay.end(id, PairingEnd::TooLarge);
    relay.end(id, PairingEnd::PeerLeft);
    slot.end(PairingEnd::Expired);
    assert_eq!(ended(&slot), Some(PairingEnd::TooLarge));
}

#[test]
fn each_seat_is_taken_once_and_the_host_hears_of_the_guest() {
    let slot = Slot::new(1, Instant::now());
    let mut guest = slot.take(Side::Guest).unwrap();
    assert!(slot.take(Side::Guest).is_none());
    let mut host = slot.take(Side::Host).unwrap();
    assert!(slot.take(Side::Host).is_none());
    assert_eq!(host.inbound.try_recv(), Ok(Relayed::Peer));
    slot.forward(Side::Host, "aGk".into(), 2).unwrap();
    assert_eq!(guest.inbound.try_recv(), Ok(Relayed::Data("aGk".into())));
    assert!(host.inbound.try_recv().is_err(), "nothing comes back");
}

#[test]
fn frames_are_limited_in_size_count_and_total() {
    let slot = Slot::new(1, Instant::now());
    assert_eq!(
        slot.forward(Side::Host, String::new(), MAX_FRAME + 1),
        Err(PairingEnd::TooLarge)
    );
    for _ in 0..MAX_FRAMES {
        slot.forward(Side::Guest, String::new(), 1).unwrap();
    }
    assert_eq!(
        slot.forward(Side::Guest, String::new(), 1),
        Err(PairingEnd::TooLarge)
    );
    let other = Slot::new(1, Instant::now());
    for _ in 0..MAX_TOTAL / MAX_FRAME {
        other.forward(Side::Host, String::new(), MAX_FRAME).unwrap();
    }
    assert_eq!(
        other.forward(Side::Guest, String::new(), 1),
        Err(PairingEnd::TooLarge)
    );
}
