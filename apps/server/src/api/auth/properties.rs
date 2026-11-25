//! `Authorization: Bearer <token>` parsing (joining §2).

use proptest::prelude::*;

use super::bearer_token;

proptest! {
    #[test]
    fn bearer_tokens_are_read_in_any_scheme_case(
        scheme in "[bB][eE][aA][rR][eE][rR]",
        token in "[A-Za-z0-9_-]{1,64}",
        (before, after) in (" {0,3}", " {0,3}"),
    ) {
        let value = format!("{scheme} {before}{token}{after}");
        prop_assert_eq!(bearer_token(&value), Some(token.as_str()));
    }

    #[test]
    fn other_schemes_carry_no_token(scheme in "[A-Za-z]{0,12}", token in "[ -~]{0,64}") {
        prop_assume!(!scheme.eq_ignore_ascii_case("bearer"));
        let value = format!("{scheme} {token}");
        prop_assert_eq!(bearer_token(&value), None);
        prop_assert_eq!(bearer_token(&scheme), None);
    }
}
