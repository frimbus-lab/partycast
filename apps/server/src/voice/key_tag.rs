//! Which key a voice token was issued to (ADR 0031). A member's LiveKit
//! identity is their member id, shared by all their devices, so each token
//! also carries, as its participant metadata, a tag naming the key that asked
//! for it. The tag is a fresh nonce and a MAC over it and the key id, keyed
//! with the LiveKit API secret: other participants, who see the metadata,
//! learn nothing from it, and the webhook can check it against the member's
//! enrolled keys, so a token whose key was revoked joins nobody. LiveKit
//! keeps the metadata when it renews a connected participant's token, and
//! the secret outlives restarts, so tags stay valid as long as their key.

use data_encoding::BASE64URL_NOPAD;
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

const VERSION: &str = "k1";
const CONTEXT: &[u8] = b"partycast-voice-key-v1";
const NONCE: usize = 16;
const MAC: usize = 16;

/// A tag naming key `key_id`, with a fresh nonce.
///
/// # Errors
/// Fails when no randomness is available.
pub fn tag(secret: &str, key_id: u64) -> anyhow::Result<String> {
    let nonce = crate::token::random::<NONCE>()?;
    let mac = mac(secret, &nonce, key_id);
    Ok(format!(
        "{VERSION}.{}.{}",
        BASE64URL_NOPAD.encode(&nonce),
        BASE64URL_NOPAD.encode(&mac)
    ))
}

/// Whether `tag` names key `key_id`.
pub fn names(secret: &str, tag: &str, key_id: u64) -> bool {
    let Some((nonce, mac_given)) = parse(tag) else {
        return false;
    };
    let mut check = keyed(secret);
    feed(&mut check, &nonce, key_id);
    check.verify_truncated_left(&mac_given).is_ok()
}

fn parse(tag: &str) -> Option<([u8; NONCE], [u8; MAC])> {
    let mut parts = tag.split('.');
    let (version, nonce, mac) = (parts.next()?, parts.next()?, parts.next()?);
    if version != VERSION || parts.next().is_some() {
        return None;
    }
    let nonce = BASE64URL_NOPAD.decode(nonce.as_bytes()).ok()?;
    let mac = BASE64URL_NOPAD.decode(mac.as_bytes()).ok()?;
    Some((nonce.try_into().ok()?, mac.try_into().ok()?))
}

fn mac(secret: &str, nonce: &[u8], key_id: u64) -> [u8; MAC] {
    let mut mac = keyed(secret);
    feed(&mut mac, nonce, key_id);
    let full = mac.finalize().into_bytes();
    let mut truncated = [0; MAC];
    truncated.copy_from_slice(&full[..MAC]);
    truncated
}

fn keyed(secret: &str) -> Hmac<Sha256> {
    Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC takes keys of any length")
}

fn feed(mac: &mut Hmac<Sha256>, nonce: &[u8], key_id: u64) {
    mac.update(CONTEXT);
    mac.update(nonce);
    mac.update(&key_id.to_be_bytes());
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(64))]

        /// ADR 0031: the webhook tells which key a token was issued to.
        #[test]
        fn a_tag_names_its_key_and_no_other(key in 1..u64::MAX, other in 1..u64::MAX) {
            let tag = tag("secret", key).unwrap();
            prop_assert!(names("secret", &tag, key));
            prop_assert!(!names("another secret", &tag, key));
            prop_assume!(other != key);
            prop_assert!(!names("secret", &tag, other));
        }

        #[test]
        fn anything_else_names_no_key(text in any::<String>(), key in 1..u64::MAX) {
            prop_assert!(!names("secret", &text, key));
        }
    }

    #[test]
    fn tags_differ_each_time_so_they_reveal_nothing() {
        assert_ne!(tag("secret", 1).unwrap(), tag("secret", 1).unwrap());
    }
}
