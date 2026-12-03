//! Devices against chat.md §11 and ADR 0031.

use partycast_protocol::Role;
use proptest::prelude::*;

use super::*;
use crate::{db, members, sessions};

const DAY_SECONDS: i64 = 24 * 60 * 60;

proptest! {
    /// chat.md §11: `lastSeenAt` is the day of the last sign-in, at 00:00 UTC.
    #[test]
    fn last_seen_is_kept_to_the_day(time in 0..i64::from(u32::MAX)) {
        let day = day_of(time);
        prop_assert_eq!(day % DAY_SECONDS, 0);
        prop_assert!(day <= time && time - day < DAY_SECONDS);
        prop_assert_eq!(day_of(day), day);
    }
}

/// A member with two keys and a session on each.
fn member_with_two_keys(connection: &Connection) -> u64 {
    let member = members::create(connection, "Ana", Role::Member, "ed25519:a", 1).unwrap();
    connection
        .execute(
            "INSERT INTO member_keys (public_key, member_id, added_at, enrolled_via, added_by) \
             VALUES ('ed25519:b', ?1, 2, 'device', 1)",
            [member.id],
        )
        .unwrap();
    for key in ["ed25519:a", "ed25519:b"] {
        sessions::create(connection, key, 3).unwrap();
    }
    member.id
}

#[test]
fn devices_list_how_and_when_each_key_came_and_which_is_current() {
    let connection = db::in_memory();
    let member = member_with_two_keys(&connection);
    seen(&connection, "ed25519:b", DAY_SECONDS + 5).unwrap();
    let listed = list(&connection, member, Some(2)).unwrap();
    let ways: Vec<_> = listed.iter().map(|device| device.enrolled_via).collect();
    assert_eq!(ways, [EnrolledVia::Join, EnrolledVia::Device]);
    assert_eq!(listed[1].added_by, Some(1));
    assert_eq!(listed[1].last_seen_at, Some(DAY_SECONDS.unsigned_abs()));
    assert_eq!((listed[0].current, listed[1].current), (false, true));
    assert_eq!(list(&connection, member + 1, None).unwrap().len(), 0);
}

#[test]
fn revoking_moves_the_key_and_ends_what_it_held() {
    let connection = db::in_memory();
    let member = member_with_two_keys(&connection);
    connection
        .execute_batch(
            "INSERT INTO inbox (member_id, to_key, from_key, sealed, created_at, expires_at)
                VALUES (1, 1, 2, x'00', 1, 9), (1, 2, 1, x'00', 1, 9);
             INSERT INTO recovery
                    (member_id, pending_action, pending_commitment, pending_at, pending_by_key)
                VALUES (1, 'set', zeroblob(32), 5, 2);",
        )
        .unwrap();
    let revocation = Revocation {
        member_id: member,
        key_id: 2,
        actor: Some(member),
    };
    assert!(revoke(&connection, revocation, 10).unwrap());
    assert!(is_revoked(&connection, "ed25519:b").unwrap());
    assert!(is_revoked_id(&connection, 2).unwrap());
    assert_eq!(revoked(&connection, member).unwrap(), ["ed25519:b"]);
    assert_eq!(key_ids(&connection, member).unwrap(), [1]);
    let count = |query: &str| -> i64 { connection.query_row(query, [], |row| row.get(0)).unwrap() };
    assert_eq!(count("SELECT count(*) FROM sessions"), 1);
    assert_eq!(count("SELECT count(*) FROM inbox"), 0);
    assert_eq!(count("SELECT count(pending_action) FROM recovery"), 0);
    assert!(!revoke(&connection, revocation, 11).unwrap(), "once only");
}
