//! Codes and links against `docs/spec/joining.md` §1.

use partycast_identity::{PublicKey, SecretSeed};
use proptest::prelude::*;

use super::*;
use crate::db;

fn role() -> impl Strategy<Value = Role> {
    prop::sample::select(vec![
        Role::Owner,
        Role::Admin,
        Role::Moderator,
        Role::Member,
    ])
}

fn invitation(role: Role, max_uses: Option<u32>, expires_at: Option<i64>) -> NewInvitation {
    NewInvitation {
        role,
        max_uses,
        expires_at,
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn codes_redeem_in_any_letter_case_as_often_as_allowed(
        role in role(),
        max_uses in 1..4_u32,
        upper in prop::collection::vec(any::<bool>(), 16),
    ) {
        let connection = db::in_memory();
        let new = invitation(role, Some(max_uses), None);
        let (_, code) = create(&connection, &new, None, 0).unwrap();
        let alphabet = |b: u8| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b);
        prop_assert!(code.len() == 16 && code.bytes().all(alphabet), "{code}");
        let cased: String = code
            .chars()
            .zip(upper)
            .map(|(c, upper)| if upper { c.to_ascii_uppercase() } else { c })
            .collect();
        for _ in 0..max_uses {
            prop_assert_eq!(redeem(&connection, &cased, 1).unwrap(), Some(role));
        }
        prop_assert_eq!(redeem(&connection, &code, 1).unwrap(), None);
    }

    #[test]
    fn other_codes_redeem_nothing(guess in any::<String>()) {
        let connection = db::in_memory();
        let (_, code) = create(&connection, &invitation(Role::Member, None, None), None, 0).unwrap();
        prop_assume!(!guess.eq_ignore_ascii_case(&code));
        prop_assert_eq!(redeem(&connection, &guess, 1).unwrap(), None);
    }

    #[test]
    fn invitations_expire_at_their_time(expires_at in 1..1_000_i64, now in 0..2_000_i64) {
        let connection = db::in_memory();
        let new = invitation(Role::Member, None, Some(expires_at));
        let (_, code) = create(&connection, &new, None, 0).unwrap();
        let usable = now < expires_at;
        prop_assert_eq!(redeem(&connection, &code, now).unwrap().is_some(), usable);
        let listed = list_usable(&connection, now).unwrap();
        prop_assert_eq!(listed.len(), usize::from(usable));
    }

    #[test]
    fn links_carry_the_origin_code_and_fingerprint(
        seed in any::<[u8; 32]>(),
        code in "[a-z2-7]{16}",
        // Port 80 is http's default, which an origin leaves out.
        port in (1..=u16::MAX).prop_filter("not the default port", |&port| port != 80),
    ) {
        let origin: Origin = format!("http://localhost:{port}").parse().unwrap();
        let key = SecretSeed::from_bytes(seed).signing_key();
        let fingerprint = PublicKey::of(&key).fingerprint();
        let link = link(&origin, &code, &fingerprint);
        let (rest, fragment) = link.split_once('#').unwrap();
        prop_assert_eq!(fragment.parse::<Fingerprint>().unwrap(), fingerprint);
        prop_assert_eq!(rest, format!("{}/i/{code}", origin.as_str()));
    }
}
