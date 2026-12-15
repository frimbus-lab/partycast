use proptest::prelude::*;
use serde_json::Value;

use super::*;

fn parts(token: &AccessToken) -> Vec<Vec<u8>> {
    token
        .expose()
        .split('.')
        .map(|part| BASE64URL_NOPAD.decode(part.as_bytes()).unwrap())
        .collect()
}

fn signature_matches(token: &AccessToken, secret: &str) -> bool {
    let (signed, signature) = token.expose().rsplit_once('.').unwrap();
    let signature = BASE64URL_NOPAD.decode(signature.as_bytes()).unwrap();
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).unwrap();
    mac.update(signed.as_bytes());
    mac.verify_slice(&signature).is_ok()
}

#[test]
fn the_header_names_hs256() {
    let header: Value = serde_json::from_slice(&BASE64URL_NOPAD.decode(HEADER.as_bytes()).unwrap())
        .unwrap();
    assert_eq!(header, serde_json::json!({ "alg": "HS256", "typ": "JWT" }));
}

#[test]
fn debug_output_never_shows_the_token() {
    let grant = Grant {
        room: "room",
        identity: "someone",
        expires_at: 1,
    };
    let token = AccessToken::sign(grant, DEV_API_KEY, DEV_API_SECRET);
    let shown = format!("{token:?}");
    assert!(!shown.contains(token.expose()));
    assert!(!shown.contains(token.expose().split('.').nth(2).unwrap()));
}

proptest! {
    #[test]
    fn a_signed_token_carries_the_grant_livekit_reads(
        room in "[a-z0-9-]{1,40}", identity in "\\PC{1,40}", expires_at in 0u64..u64::from(u32::MAX),
        secret in "\\PC{1,80}",
    ) {
        let grant = Grant { room: &room, identity: &identity, expires_at };
        let token = AccessToken::sign(grant, DEV_API_KEY, &secret);
        let decoded = parts(&token);
        prop_assert_eq!(decoded.len(), 3);
        let claims: Value = serde_json::from_slice(&decoded[1]).unwrap();
        prop_assert_eq!(&claims["iss"], DEV_API_KEY);
        prop_assert_eq!(&claims["sub"], identity.as_str());
        prop_assert_eq!(&claims["exp"], expires_at);
        prop_assert_eq!(&claims["video"]["room"], room.as_str());
        prop_assert_eq!(&claims["video"]["roomJoin"], true);
        prop_assert_eq!(&claims["video"]["canPublish"], true);
        prop_assert_eq!(&claims["video"]["canSubscribe"], true);
        prop_assert!(signature_matches(&token, &secret));
    }

    #[test]
    fn another_secret_does_not_verify(secret in "[a-z]{1,20}", other in "[A-Z]{1,20}") {
        let grant = Grant { room: "r", identity: "i", expires_at: 0 };
        let token = AccessToken::sign(grant, DEV_API_KEY, &secret);
        prop_assert!(!signature_matches(&token, &other));
    }

    #[test]
    fn a_token_file_reads_back_with_surrounding_whitespace(
        identity in "[a-z]{1,20}", before in "[ \\t\\r\\n]{0,3}", after in "[ \\t\\r\\n]{0,3}",
    ) {
        let grant = Grant { room: "r", identity: &identity, expires_at: 0 };
        let token = AccessToken::sign(grant, DEV_API_KEY, DEV_API_SECRET);
        let file = format!("{before}{}{after}", token.expose());
        prop_assert_eq!(AccessToken::from_file_contents(&file), Ok(token));
    }

    #[test]
    fn only_three_parts_are_a_token(
        parts in prop::collection::vec(prop::collection::vec(any::<u8>(), 1..24), 0..6),
        noise in "[^A-Za-z0-9_.\\s-]{1,3}",
    ) {
        let joined = parts
            .iter()
            .map(|part| BASE64URL_NOPAD.encode(part))
            .collect::<Vec<_>>()
            .join(".");
        prop_assert_eq!(AccessToken::from_file_contents(&joined).is_ok(), parts.len() == 3);
        let noisy = format!("{joined}{noise}");
        prop_assert_eq!(AccessToken::from_file_contents(&noisy), Err(TokenError::Malformed));
    }

    #[test]
    fn an_empty_part_is_refused(first in "[A-Za-z0-9_-]{4}", last in "[A-Za-z0-9_-]{4}") {
        for token in [format!("{first}..{last}"), format!(".{first}.{last}"), format!("{first}.{last}.")] {
            prop_assert_eq!(AccessToken::from_file_contents(&token), Err(TokenError::Malformed));
        }
    }
}
