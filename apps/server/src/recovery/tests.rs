//! The stored phrase against the rules of chat.md §14.

use partycast_protocol::Role;
use proptest::prelude::*;

use super::*;
use crate::{db, members};

const DAY: i64 = 24 * 60 * 60;

fn member(connection: &Connection, key: &str) -> u64 {
    members::create(connection, key, Role::Member, key, 0)
        .unwrap()
        .id
}

fn pending(action: Action, commitment: Option<Commitment>, at: i64) -> Pending {
    Pending {
        action,
        commitment,
        at,
        by_key: 1,
    }
}

proptest! {
    /// chat.md §14: the commitment `POST /auth/recover` finds is the one in
    /// effect at that instant, as `GET /me/recovery` reports it, whether or
    /// not the pending change was ever written.
    #[test]
    fn the_lookup_finds_what_is_in_effect(
        set in any::<bool>(),
        action in prop_oneof![Just(Action::Set), Just(Action::Replace), Just(Action::Remove)],
        asked_ago in 0..14 * DAY,
    ) {
        let connection = db::in_memory();
        let id = member(&connection, "ed25519:a");
        let (old, new) = (Commitment([1; 32]), Commitment([2; 32]));
        let now = 100 * DAY;
        let commitment = (action != Action::Remove).then(|| new.clone());
        let phrase = Phrase {
            commitment: set.then(|| old.clone()),
            created_at: set.then_some(0),
            created_by_key: set.then_some(1),
            pending: Some(pending(action, commitment, now - asked_ago)),
        };
        store(&connection, id, &phrase).unwrap();
        let in_effect = phrase.at(now).commitment;
        for candidate in [&old, &new] {
            let found = find_member(&connection, candidate, now).unwrap();
            prop_assert_eq!(found == Some(id), in_effect.as_ref() == Some(candidate));
        }
        settle(&connection, id, now).unwrap();
        prop_assert_eq!(load(&connection, id).unwrap().commitment, in_effect);
    }
}

#[test]
fn a_removal_that_took_effect_drops_the_snapshot_and_is_audited_when_due() {
    let connection = db::in_memory();
    let id = member(&connection, "ed25519:a");
    let phrase = Phrase {
        commitment: Some(Commitment([1; 32])),
        created_at: Some(0),
        created_by_key: Some(1),
        pending: Some(pending(Action::Remove, None, DAY)),
    };
    store(&connection, id, &phrase).unwrap();
    put_snapshot(&connection, id, b"sealed", DAY).unwrap();
    assert!(!settle(&connection, id, DAY + WAIT - 1).unwrap());
    assert!(settle(&connection, id, DAY + WAIT + 5).unwrap());
    assert_eq!(load(&connection, id).unwrap(), Phrase::default());
    assert_eq!(snapshot(&connection, id).unwrap(), None);
    let at: i64 = connection
        .query_row(
            "SELECT at FROM audit_log WHERE action = 'recoveryRemoved'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(at, DAY + WAIT, "recorded when it took effect");
}

#[test]
fn one_commitment_belongs_to_one_member() {
    let connection = db::in_memory();
    let (ana, bia) = (
        member(&connection, "ed25519:a"),
        member(&connection, "ed25519:b"),
    );
    let commitment = Commitment([3; 32]);
    let phrase = Phrase {
        pending: Some(pending(Action::Set, Some(commitment.clone()), 0)),
        ..Phrase::default()
    };
    store(&connection, ana, &phrase).unwrap();
    assert!(taken(&connection, bia, &commitment).unwrap());
    assert!(!taken(&connection, ana, &commitment).unwrap());
}
