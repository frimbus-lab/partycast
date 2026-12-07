use std::time::Duration;

use super::*;

fn session(channel_id: u64, sid: &str, joined_at: u64) -> Session {
    Session {
        channel_id,
        sid: sid.into(),
        joined_at,
        ..Session::default()
    }
}

fn screen<'a>(channel_id: u64, sid: &'a str, track_sid: &'a str, published: bool) -> Track<'a> {
    Track {
        channel_id,
        sid,
        track_sid,
        source: Source::Screen,
        published,
    }
}

fn state(member_id: u64, channel_id: u64) -> VoiceState {
    VoiceState {
        member_id,
        channel_id,
        self_mute: false,
        self_deaf: false,
        video: false,
        screen: false,
        web_guests: None,
    }
}

#[test]
fn joining_another_channel_moves_the_member_and_ends_the_first_session() {
    let mut states = VoiceStates::default();
    let now = Instant::now();
    let first = states.join(7, session(1, "PA_a", 1), now);
    assert_eq!(first.changes, [Change::Joined(state(7, 1))]);
    let moved = states.join(7, session(2, "PA_b", 2), now);
    assert_eq!(moved.changes, [Change::Joined(state(7, 2))]);
    let removal = Action::Remove {
        channel_id: 1,
        member_id: 7,
    };
    assert_eq!(moved.actions, [removal]);
    // LiveKit then reports the first participant leaving.
    assert_eq!(states.leave(7, 1, "PA_a", now), Update::default());
    assert_eq!(states.snapshot(), [state(7, 2)]);
}

#[test]
fn a_late_join_of_an_older_session_is_removed_instead() {
    let mut states = VoiceStates::default();
    let now = Instant::now();
    states.join(7, session(2, "PA_new", 20), now);
    let late = states.join(7, session(1, "PA_old", 10), now);
    let removal = Action::Remove {
        channel_id: 1,
        member_id: 7,
    };
    assert_eq!(
        late,
        Update {
            changes: vec![],
            actions: vec![removal]
        }
    );
    assert_eq!(states.snapshot(), [state(7, 2)]);
}

#[test]
fn a_second_device_in_the_same_room_replaces_the_first_quietly() {
    let mut states = VoiceStates::default();
    let now = Instant::now();
    states.join(7, session(1, "PA_desk", 1), now);
    assert_eq!(
        states.join(7, session(1, "PA_laptop", 2), now),
        Update::default()
    );
    assert_eq!(states.leave(7, 1, "PA_desk", now), Update::default());
    let left = states.leave(7, 1, "PA_laptop", now);
    let gone = Change::Left {
        member_id: 7,
        channel_id: 1,
    };
    assert_eq!(left.changes, [gone]);
}

#[test]
fn switches_reported_before_joining_apply_on_join() {
    let mut states = VoiceStates::default();
    let muted = Switches {
        self_mute: true,
        self_deaf: false,
    };
    assert_eq!(states.report(7, muted), Update::default());
    let joined = states.join(7, session(1, "PA_a", 1), Instant::now());
    let expected = VoiceState {
        self_mute: true,
        ..state(7, 1)
    };
    assert_eq!(joined.changes, [Change::Joined(expected.clone())]);
    let deaf = Switches {
        self_mute: true,
        self_deaf: true,
    };
    let updated = states.report(7, deaf);
    let expected = VoiceState {
        self_deaf: true,
        ..expected
    };
    assert_eq!(updated.changes, [Change::Updated(expected)]);
}

fn allow(member_id: u64, allowed: bool) -> Action {
    Action::AllowScreen {
        channel_id: 1,
        member_id,
        allowed,
    }
}

#[test]
fn a_fifth_screen_share_is_revoked_until_it_ends() {
    let mut states = VoiceStates::default();
    let now = Instant::now();
    for member in 1..=5 {
        let sid = format!("PA_{member}");
        states.join(member, session(1, &sid, member), now);
        let track = format!("TR_{member}");
        let update = states.track(member, screen(1, &sid, &track, true), now);
        if member < 5 {
            assert!(matches!(update.changes[..], [Change::Updated(ref s)] if s.screen));
        } else {
            assert_eq!(
                (update.changes, update.actions),
                (vec![], vec![allow(5, false)])
            );
        }
    }
    // LiveKit unpublishes the revoked share; the grant comes back.
    let ended = states.track(5, screen(1, "PA_5", "TR_5", false), now);
    assert_eq!(
        (ended.changes, ended.actions),
        (vec![], vec![allow(5, true)])
    );
    // Another room has its own four.
    states.join(6, session(2, "PA_6", 6), now);
    let other = states.track(6, screen(2, "PA_6", "TR_6", true), now);
    assert_eq!(other.actions, []);
}

#[test]
fn a_listing_older_than_a_webhook_does_not_undo_it() {
    let mut states = VoiceStates::default();
    let listed_at = Instant::now();
    let joined_at = listed_at + Duration::from_millis(5);
    states.join(7, session(1, "PA_a", 1), joined_at);
    let update = states.reconcile(vec![(8, session(2, "PA_b", 1))], listed_at);
    assert_eq!(update.changes, [Change::Joined(state(8, 2))]);
    assert_eq!(states.snapshot(), [state(7, 1), state(8, 2)]);
    let later = joined_at + Duration::from_secs(30);
    let update = states.reconcile(vec![], later);
    assert_eq!(update.changes.len(), 2, "everyone left meanwhile");
}

#[test]
fn a_member_listed_in_two_rooms_keeps_the_newest() {
    let mut states = VoiceStates::default();
    let listed = vec![(7, session(2, "PA_new", 20)), (7, session(1, "PA_old", 10))];
    let update = states.reconcile(listed, Instant::now());
    let removal = Action::Remove {
        channel_id: 1,
        member_id: 7,
    };
    assert_eq!(update.actions, [removal]);
    assert_eq!(states.snapshot(), [state(7, 2)]);
}

#[test]
fn closing_a_channel_empties_it() {
    let mut states = VoiceStates::default();
    let now = Instant::now();
    states.join(1, session(1, "PA_1", 1), now);
    states.join(2, session(2, "PA_2", 1), now);
    let closed = states.close(1, now);
    let left = Change::Left {
        member_id: 1,
        channel_id: 1,
    };
    assert_eq!(closed.changes, [left]);
    assert_eq!(states.snapshot(), [state(2, 2)]);
}

#[test]
fn a_listing_older_than_a_closed_channel_brings_no_one_back() {
    let mut states = VoiceStates::default();
    let listed_at = Instant::now();
    states.join(1, session(1, "PA_1", 1), listed_at);
    let closed_at = listed_at + Duration::from_millis(5);
    states.close(1, closed_at);
    let update = states.reconcile(vec![(1, session(1, "PA_1", 1))], listed_at);
    assert_eq!(update, Update::default());
    assert_eq!(states.snapshot(), []);
}

/// A session whose screen is shared.
fn sharing(channel_id: u64, sid: &str, joined_at: u64) -> Session {
    Session {
        screens: [format!("TR_{sid}")].into(),
        ..session(channel_id, sid, joined_at)
    }
}

#[test]
fn a_listing_keeps_the_shown_shares_and_revokes_the_newest_extra() {
    let mut states = VoiceStates::default();
    let now = Instant::now();
    for member in 1..=4 {
        let sid = format!("PA_{member}");
        states.join(member, sharing(1, &sid, member), now);
    }
    // Two more sharers appear only in a listing, listed before the others.
    let mut listed = vec![(6, sharing(1, "PA_6", 60)), (5, sharing(1, "PA_5", 50))];
    listed.extend((1..=4).map(|member| (member, sharing(1, &format!("PA_{member}"), member))));
    let update = states.reconcile(listed, now + Duration::from_secs(1));
    let mut revoked: Vec<Action> = update.actions;
    revoked.sort_by_key(|action| format!("{action:?}"));
    assert_eq!(revoked, [allow(5, false), allow(6, false)]);
    let shown: Vec<u64> = (states.snapshot().iter())
        .filter(|state| state.screen)
        .map(|state| state.member_id)
        .collect();
    assert_eq!(shown, [1, 2, 3, 4]);
    assert_eq!(states.screen_allowed(5), Some((1, false)));
    assert_eq!(states.screen_allowed(7), None);
}

#[test]
fn a_removed_member_leaves_voice_and_is_disconnected() {
    let mut states = VoiceStates::default();
    let now = Instant::now();
    states.join(7, session(3, "PA_a", 1), now);
    let removed = states.remove(7, now);
    let left = Change::Left {
        member_id: 7,
        channel_id: 3,
    };
    assert_eq!(removed.changes, [left]);
    let disconnect = Action::Remove {
        channel_id: 3,
        member_id: 7,
    };
    assert_eq!(removed.actions, [disconnect]);
    assert_eq!(states.snapshot(), []);
    // A listing taken before the removal cannot bring them back.
    let listed = vec![(7, session(3, "PA_a", 1))];
    let reconciled = states.reconcile(listed, now - Duration::from_secs(1));
    assert!(reconciled.changes.is_empty(), "{reconciled:?}");
    assert_eq!(states.remove(8, now), Update::default());
}

#[test]
fn web_guests_show_in_the_voice_state_while_a_watch_link_is_live() {
    let mut states = VoiceStates::default();
    let now = Instant::now();
    // Before the member joins voice there is nothing to announce...
    assert_eq!(states.set_web_guests(7, Some(0)), Update::default());
    // ...and their state carries the count once they join.
    let joined = states.join(7, session(3, "PA_a", 1), now);
    let watched = VoiceState {
        web_guests: Some(0),
        ..state(7, 3)
    };
    assert_eq!(joined.changes, [Change::Joined(watched)]);
    let two = states.set_web_guests(7, Some(2));
    let expected = VoiceState {
        web_guests: Some(2),
        ..state(7, 3)
    };
    assert_eq!(two.changes, [Change::Updated(expected)]);
    assert_eq!(states.set_web_guests(7, Some(2)), Update::default());
    let ended = states.set_web_guests(7, None);
    assert_eq!(ended.changes, [Change::Updated(state(7, 3))]);
}
