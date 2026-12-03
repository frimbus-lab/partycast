//! Sibling messages against chat.md §13 and identity §16.

use partycast_protocol::Role;
use proptest::prelude::*;

use super::*;
use crate::{db, members};

proptest! {
    /// Identity §16: `sealed` is base64url without padding of at most 64 KiB.
    #[test]
    fn sealed_messages_round_trip_up_to_their_limit(bytes in proptest::collection::vec(any::<u8>(), 1..512)) {
        let text = BASE64URL_NOPAD.encode(&bytes);
        prop_assert_eq!(decode(&text), Some(bytes));
    }
}

proptest! {
    /// The OpenAPI document's pattern for `sealed` accepts exactly what the
    /// server decodes, so the contract tests' valid data is valid.
    #[test]
    fn the_documented_pattern_matches_what_decodes(text in "[A-Za-z0-9_-]{1,12}") {
        let pattern = regex::Regex::new(
            "^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{4}|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048]|[A-Za-z0-9_-][AQgw])$",
        )
        .unwrap();
        prop_assert_eq!(pattern.is_match(&text), decode(&text).is_some());
    }
}

#[test]
fn sealed_messages_are_one_byte_to_64_kib() {
    let largest = BASE64URL_NOPAD.encode(&vec![1; MAX_SEALED]);
    assert_eq!(decode(&largest).map(|bytes| bytes.len()), Some(MAX_SEALED));
    let over = BASE64URL_NOPAD.encode(&vec![1; MAX_SEALED + 1]);
    for refused in [over.as_str(), "", "a=", "+/+/", "abc!"] {
        assert_eq!(decode(refused), None, "{refused:.16}");
    }
}

/// Ana with keys 1 and 2.
fn ana(connection: &Connection) -> u64 {
    let ana = members::create(connection, "Ana", Role::Member, "ed25519:a", 1).unwrap();
    connection
        .execute(
            "INSERT INTO member_keys (public_key, member_id, added_at) VALUES ('ed25519:b', ?1, 1)",
            [ana.id],
        )
        .unwrap();
    ana.id
}

fn post_to(connection: &Connection, member_id: u64, to_key: u64, now: i64) -> Result<u64, Refusal> {
    let post = Post {
        member_id,
        from_key: 1,
        to_key,
        sealed: b"sealed",
    };
    super::post(connection, post, now)
        .unwrap()
        .map(|message| message.id)
}

#[test]
fn messages_go_only_to_another_current_key_of_the_member() {
    let connection = db::in_memory();
    let member = ana(&connection);
    let id = post_to(&connection, member, 2, 10).unwrap();
    assert_eq!(
        post_to(&connection, member, 1, 10),
        Err(Refusal::NoRecipient)
    );
    assert_eq!(
        post_to(&connection, member, 3, 10),
        Err(Refusal::NoRecipient)
    );
    assert_eq!(
        post_to(&connection, member + 1, 2, 10),
        Err(Refusal::NoRecipient)
    );
    let listed = list(&connection, 2, 10).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!((listed[0].id, listed[0].from_key), (id, 1));
    assert_eq!(listed[0].sealed, BASE64URL_NOPAD.encode(b"sealed"));
    assert_eq!(list(&connection, 1, 10).unwrap().len(), 0);
    assert!(
        !delete(&connection, 1, id).unwrap(),
        "only the recipient deletes it"
    );
    assert!(delete(&connection, 2, id).unwrap());
}

#[test]
fn a_key_holds_two_hundred_messages_for_thirty_days() {
    let connection = db::in_memory();
    let member = ana(&connection);
    for _ in 0..MAX_WAITING {
        post_to(&connection, member, 2, 10).unwrap();
    }
    assert_eq!(post_to(&connection, member, 2, 10), Err(Refusal::Full));
    assert_eq!(list(&connection, 2, 10 + LIFETIME).unwrap().len(), 0);
    assert!(
        post_to(&connection, member, 2, 10 + LIFETIME).is_ok(),
        "expired ones are forgotten"
    );
    assert_eq!(list(&connection, 2, 10 + LIFETIME).unwrap().len(), 1);
}
