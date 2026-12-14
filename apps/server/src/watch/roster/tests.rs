use proptest::prelude::*;

use super::*;

fn link(id: u64, member_id: u64) -> Link {
    Link {
        id,
        member_id,
        key_id: 1,
        expires_at: 1_000,
    }
}

fn guest(sid: &str) -> Guest {
    Guest {
        sid: sid.to_owned(),
        joined_at: 1,
    }
}

/// A roster following link 1 of member 7, whose participant shares a screen.
fn sharing(now: Instant) -> Rosters {
    let mut rosters = Rosters::default();
    rosters.open(&link(1, 7), now);
    rosters.member_joined(1, "PA_m", now);
    rosters.screen(1, ("PA_m", "TR_s"), true);
    rosters
}

#[test]
fn a_link_nobody_shares_into_ends_after_the_grace() {
    let now = Instant::now();
    let mut rosters = Rosters::default();
    rosters.open(&link(1, 7), now);
    assert_eq!(
        rosters.due((now + GRACE - Duration::from_millis(1), 0), |_| true),
        []
    );
    assert_eq!(
        rosters.due((now + GRACE, 0), |_| true),
        [(1, Ending::NotSharing)]
    );
}

#[test]
fn sharing_into_the_room_and_in_voice_keeps_a_link_and_a_pause_restarts_the_grace() {
    let now = Instant::now();
    let mut rosters = sharing(now);
    let later = now + GRACE * 3;
    assert_eq!(rosters.due((later, 0), |_| true), []);
    // Not shown in voice: the room is not fed, so the grace starts.
    assert_eq!(rosters.due((later, 0), |_| false), []);
    assert_eq!(
        rosters.due((later + GRACE, 0), |_| false),
        [(1, Ending::NotSharing)]
    );
    // Sharing again before the grace ends keeps it.
    let mut rosters = sharing(now);
    assert_eq!(rosters.due((later, 0), |_| true), []);
    rosters.screen(1, ("PA_m", "TR_s"), false);
    assert_eq!(rosters.due((later + GRACE / 2, 0), |_| true), []);
    rosters.screen(1, ("PA_m", "TR_s"), true);
    assert_eq!(rosters.due((later + GRACE * 2, 0), |_| true), []);
}

#[test]
fn a_link_ends_at_its_expiry_whatever_else() {
    let now = Instant::now();
    let mut rosters = sharing(now);
    assert_eq!(rosters.due((now, 999), |_| true), []);
    assert_eq!(rosters.due((now, 1_000), |_| true), [(1, Ending::Expired)]);
}

#[test]
fn a_replaced_participant_leaving_changes_nothing() {
    let now = Instant::now();
    let mut rosters = sharing(now);
    rosters.member_joined(1, "PA_new", now);
    rosters.screen(1, ("PA_new", "TR_t"), true);
    rosters.member_left(1, "PA_m", now);
    rosters.screen(1, ("PA_m", "TR_s"), false);
    assert_eq!(rosters.due((now + GRACE, 0), |_| true), []);
    rosters.admit(1, ("guest-a", guest("PA_1")), 5);
    rosters.admit(1, ("guest-a", guest("PA_2")), 5);
    rosters.guest_left(1, "guest-a", "PA_1");
    assert_eq!(rosters.guests(1), Some(1));
}

#[test]
fn guests_are_admitted_up_to_the_cap_and_only_to_followed_rooms() {
    let now = Instant::now();
    let mut rosters = sharing(now);
    assert!(rosters.admit(1, ("guest-a", guest("PA_a")), 2));
    assert!(rosters.admit(1, ("guest-b", guest("PA_b")), 2));
    assert!(!rosters.admit(1, ("guest-c", guest("PA_c")), 2));
    // A guest already counted reconnects.
    assert!(rosters.admit(1, ("guest-b", guest("PA_b2")), 2));
    assert!(!rosters.admit(2, ("guest-d", guest("PA_d")), 2));
    rosters.emptied(1, now);
    assert_eq!(rosters.guests(1), Some(0));
    assert_eq!(rosters.close(1), Some(7));
    assert_eq!(rosters.guests(1), None);
}

#[test]
fn a_listing_older_than_a_webhook_does_not_undo_it() {
    let now = Instant::now();
    let mut rosters = sharing(now);
    let before = Instant::now() - Duration::from_secs(1);
    rosters.admit(1, ("guest-a", guest("PA_a")), 5);
    rosters.listed(1, Listing::default(), before);
    assert_eq!(rosters.guests(1), Some(1));
    rosters.listed(1, Listing::default(), Instant::now());
    assert_eq!(rosters.guests(1), Some(0));
}

#[test]
fn counts_are_announced_at_most_once_a_second() {
    let now = Instant::now();
    let mut rosters = sharing(now);
    assert_eq!(rosters.announce(7, now), Some(Some(0)));
    assert_eq!(rosters.announce(7, now), None, "unchanged");
    rosters.admit(1, ("guest-a", guest("PA_a")), 5);
    assert_eq!(rosters.announce(7, now + Duration::from_millis(500)), None);
    let second = now + ANNOUNCE_EVERY;
    assert_eq!(rosters.announce_all(second), [(7, Some(1))]);
    rosters.close(1);
    assert_eq!(rosters.announce_all(second), []);
    assert_eq!(rosters.announce_all(second + ANNOUNCE_EVERY), [(7, None)]);
    assert_eq!(rosters.announce_all(second + ANNOUNCE_EVERY * 3), []);
}

proptest! {
    /// voice.md §8: whatever guests do, a member's announced count changes at
    /// most once a second, and ends equal to the guests in the room.
    #[test]
    fn announcements_are_a_second_apart_and_catch_up(
        steps in prop::collection::vec((any::<bool>(), 0..3_u8, 0..1_500_u64), 1..40),
    ) {
        let start = Instant::now();
        let mut rosters = sharing(start);
        let (mut now, mut last): (Instant, Option<Instant>) = (start, None);
        for (join, who, gap) in steps {
            now += Duration::from_millis(gap);
            let identity = format!("guest-{who}");
            if join {
                rosters.admit(1, (&identity, guest(&identity)), 10);
            } else {
                rosters.guest_left(1, &identity, &identity);
            }
            for (_, _) in rosters.announce_all(now) {
                prop_assert!(last.is_none_or(|last| now - last >= ANNOUNCE_EVERY));
                last = Some(now);
            }
        }
        let caught_up = now + ANNOUNCE_EVERY;
        rosters.announce_all(caught_up);
        let guests = u32::try_from(rosters.guests(1).unwrap()).unwrap();
        prop_assert_eq!(rosters.announce(7, caught_up + ANNOUNCE_EVERY), None);
        prop_assert_eq!(rosters.wanted(7), Some(guests));
    }
}

/// voice.md §8: the room's metadata gets the guest count at most once a
/// second, the latest count, and nothing while it does not change.
#[test]
fn the_rooms_metadata_follows_the_count_at_most_once_a_second() {
    let now = Instant::now();
    let mut rosters = Rosters::default();
    rosters.open(&link(1, 7), now);
    assert_eq!(rosters.metadata_due(now), [(1, 0)]);
    assert_eq!(rosters.metadata_due(now + ANNOUNCE_EVERY * 5), []);
    let soon = now + ANNOUNCE_EVERY / 2;
    rosters.admit(1, ("guest-a", guest("PA_a")), 10);
    rosters.admit(1, ("guest-b", guest("PA_b")), 10);
    assert_eq!(rosters.metadata_due(soon), [], "within the second");
    assert_eq!(rosters.metadata_due(now + ANNOUNCE_EVERY), [(1, 2)]);
    // Back to where it was before the next write: nothing to write.
    let later = now + ANNOUNCE_EVERY * 3;
    rosters.guest_left(1, "guest-b", "PA_b");
    rosters.admit(1, ("guest-b", guest("PA_b")), 10);
    assert_eq!(rosters.metadata_due(later), []);
}

/// A room LiveKit listed without the count, as one it created again, gets it
/// at the next tick; a listing older than the last write changes nothing.
#[test]
fn a_room_listed_without_the_count_gets_it_again() {
    let now = Instant::now();
    let mut rosters = Rosters::default();
    rosters.open(&link(1, 7), now);
    rosters.admit(1, ("guest-a", guest("PA_a")), 10);
    assert_eq!(rosters.metadata_due(now), [(1, 1)]);
    rosters.metadata_listed(1, None, now - ANNOUNCE_EVERY);
    assert_eq!(rosters.metadata_due(now + ANNOUNCE_EVERY), []);
    let listed_at = now + ANNOUNCE_EVERY * 2;
    rosters.metadata_listed(1, None, listed_at);
    assert_eq!(rosters.metadata_due(listed_at), [(1, 1)]);
    // Emptied by LiveKit, the room has nothing to show until a guest comes.
    rosters.emptied(1, listed_at);
    assert_eq!(rosters.metadata_due(listed_at + ANNOUNCE_EVERY), []);
}
