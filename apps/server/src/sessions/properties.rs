//! Session tokens and their lifetime (joining §2).

use partycast_protocol::Role;
use proptest::prelude::*;

use super::*;
use crate::db;

const KEY: &str = "ed25519:test";

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn a_token_authenticates_its_member_until_it_expires(
        guess in any::<String>(),
        age in 0..LIFETIME_SECONDS,
    ) {
        let connection = db::in_memory();
        let member = members::create(&connection, "Ana", Role::Member, KEY, 0).unwrap();
        let (token, expires_at) = create(&connection, KEY, 0).unwrap();
        prop_assert_eq!(expires_at, 24 * 60 * 60, "joining §2: tokens last 24 hours");
        let signed = authenticate(&connection, &token, age).unwrap().unwrap();
        prop_assert_eq!(signed.member, member);
        prop_assert_eq!(signed.key.public_key, KEY);
        prop_assert_eq!(signed.key.id, 1);
        prop_assert_eq!(authenticate(&connection, &token, expires_at).unwrap(), None);
        prop_assume!(guess != token);
        prop_assert_eq!(authenticate(&connection, &guess, age).unwrap(), None);
        delete(&connection, &token).unwrap();
        prop_assert_eq!(authenticate(&connection, &token, age).unwrap(), None);
    }
}
