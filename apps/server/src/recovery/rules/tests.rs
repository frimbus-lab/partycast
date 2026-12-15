//! Properties of the recovery phrase's rules (chat.md §14).

use proptest::prelude::*;

use super::*;

const DAY: i64 = 24 * 60 * 60;

fn commitment() -> impl Strategy<Value = Commitment> {
    any::<[u8; 32]>().prop_map(Commitment)
}

fn action() -> impl Strategy<Value = Action> {
    prop_oneof![
        Just(Action::Set),
        Just(Action::Replace),
        Just(Action::Remove)
    ]
}

fn pending() -> impl Strategy<Value = Pending> {
    (action(), commitment(), 0..1_000 * DAY, 1..100_u64).prop_map(|(action, new, at, by_key)| {
        Pending {
            action,
            commitment: (action != Action::Remove).then_some(new),
            at,
            by_key,
        }
    })
}

fn phrase() -> impl Strategy<Value = Phrase> {
    let set = proptest::option::of((commitment(), 0..1_000 * DAY, 1..100_u64));
    (set, proptest::option::of(pending())).prop_map(|(set, pending)| Phrase {
        commitment: set.as_ref().map(|(commitment, ..)| commitment.clone()),
        created_at: set.as_ref().map(|&(_, at, _)| at),
        created_by_key: set.map(|(.., key)| key),
        pending,
    })
}

proptest! {
    /// A change waits exactly seven days: before then the phrase is as it
    /// was, from then on as the change made it, and reading it again
    /// changes nothing.
    #[test]
    fn a_change_takes_effect_when_its_wait_ends(phrase in phrase(), offset in -WAIT..WAIT) {
        let Some(pending) = phrase.pending.clone() else { return Ok(()) };
        let now = pending.effective_at() + offset;
        let seen = phrase.clone().at(now);
        if offset < 0 {
            prop_assert_eq!(&seen, &phrase);
        } else {
            prop_assert!(seen.pending.is_none());
            prop_assert_eq!(&seen.commitment, &pending.commitment);
            prop_assert_eq!(seen.created_at.is_some(), pending.commitment.is_some());
        }
        prop_assert_eq!(seen.clone().at(now), seen);
    }

    /// Reading the phrase never goes back in time: once nothing is pending,
    /// the phrase stays as it is at every later instant.
    #[test]
    fn the_phrase_in_effect_never_reverts(
        phrase in phrase(),
        now in 0..1_100 * DAY,
        later in 0..30 * DAY,
    ) {
        let earlier = phrase.clone().at(now);
        if earlier.pending.is_none() {
            prop_assert_eq!(phrase.at(now + later), earlier);
        }
    }

    /// Only a first phrase, from another key, both keys at least seven days
    /// old, and before the wait ends, may be approved.
    #[test]
    fn approval_needs_a_first_phrase_and_two_old_keys(
        pending in pending(),
        approver in 1..100_u64,
        ages in (0..30 * DAY, proptest::option::of(0..30 * DAY)),
        elapsed in 0..WAIT,
    ) {
        let now = pending.at + elapsed;
        let (approver_age, requester_age) = ages;
        let requester = requester_age.map(|age| now - age);
        let allowed = may_approve(&pending, (approver, now - approver_age), requester, now);
        let expected = pending.action == Action::Set
            && approver != pending.by_key
            && approver_age >= WAIT
            && requester_age.is_some_and(|age| age >= WAIT);
        prop_assert_eq!(allowed, expected);
    }

    /// A key that asked for a change never approves it.
    #[test]
    fn the_asking_key_never_approves(pending in pending(), age in 0..1_000 * DAY) {
        let now = pending.at;
        let key = (pending.by_key, now - age);
        prop_assert!(!may_approve(&pending, key, Some(now - age), now));
    }

    /// A first phrase takes effect at once only for a key that has been the
    /// member's only one for seven days, or since they joined: another
    /// current key, or one revoked within that time, makes it wait.
    #[test]
    fn only_a_lone_key_sets_a_first_phrase_at_once(
        joined_ago in 0..60 * DAY,
        key_ago in 0..60 * DAY,
        others in 0..3_usize,
        revoked_ago in proptest::collection::vec(0..60 * DAY, 0..3),
    ) {
        let now = 100 * DAY;
        let key_ago = key_ago.min(joined_ago);
        let revoked: Vec<i64> = revoked_ago.iter().map(|ago| now - ago).collect();
        let lone = only_key((now - key_ago, now - joined_ago), others, &revoked, now);
        let window = WAIT.min(joined_ago);
        let expected = others == 0
            && key_ago >= window
            && revoked_ago.iter().all(|&ago| ago >= window);
        prop_assert_eq!(lone, expected);
    }
}

/// A first phrase asked for at `at` by key 1.
fn asked(at: i64) -> Pending {
    Pending {
        action: Action::Set,
        commitment: Some(Commitment([7; 32])),
        at,
        by_key: 1,
    }
}

// The properties above draw their times from ranges millions of seconds wide, which all but
// never land on the second a rule turns. These pin each of those seconds.

#[test]
fn a_wait_ends_on_its_last_second() {
    let pending = asked(DAY);
    let due = pending.effective_at();
    assert_eq!(due, DAY + WAIT);
    assert!(!pending.is_due(due - 1));
    assert!(pending.is_due(due));
    let phrase = Phrase {
        pending: Some(pending.clone()),
        ..Phrase::default()
    };
    assert_eq!(phrase.clone().at(due - 1), phrase);
    let applied = phrase.at(due + DAY);
    assert_eq!(applied.created_at, Some(due), "from the end of its wait");
    assert_eq!(applied, Phrase::applied(pending, due));
}

#[test]
fn approval_ends_with_the_wait() {
    let pending = asked(100 * DAY);
    let due = pending.effective_at();
    let old = pending.at - WAIT;
    assert!(may_approve(&pending, (2, old), Some(old), due - 1));
    assert!(!may_approve(&pending, (2, old), Some(old), due));
}

#[test]
fn approving_keys_are_seven_days_old_to_the_second() {
    let pending = asked(100 * DAY);
    let now = pending.at;
    let old = now - WAIT;
    assert!(may_approve(&pending, (2, old), Some(old), now));
    assert!(!may_approve(&pending, (2, old + 1), Some(old), now));
    assert!(!may_approve(&pending, (2, old), Some(old + 1), now));
    assert!(!may_approve(&pending, (2, old), None, now));
}

#[test]
fn a_lone_key_counts_from_seven_days_ago_or_from_joining() {
    let now = 100 * DAY;
    let since = now - WAIT;
    assert!(only_key((since, 0), 0, &[since], now));
    assert!(!only_key((since + 1, 0), 0, &[], now));
    assert!(!only_key((since, 0), 0, &[since + 1], now));
    assert!(!only_key((since, 0), 1, &[], now));
    // A member who joined within the seven days: the key they joined with.
    let joined = now - DAY;
    assert!(only_key((joined, joined), 0, &[], now));
    assert!(!only_key((joined + 1, joined), 0, &[], now));
}

#[test]
fn commitments_round_trip_and_never_show_in_debug() {
    let text = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    let commitment = Commitment::parse(text).unwrap();
    assert_eq!(commitment.to_identity().as_str(), text);
    assert_eq!(format!("{commitment:?}"), "Commitment(<redacted>)");
    assert!(Commitment::parse("short").is_none());
}

#[test]
fn actions_round_trip_through_their_names() {
    for action in [Action::Set, Action::Replace, Action::Remove] {
        assert_eq!(Action::from_name(action.as_str()), Some(action));
    }
    assert_eq!(Action::from_name("rotate"), None);
}
