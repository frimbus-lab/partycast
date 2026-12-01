//! The JSON Web Tokens LiveKit speaks: HS256 (RFC 7519 with RFC 7518 §3.2),
//! signed with an API secret. Access tokens and API calls are signed here;
//! webhooks from LiveKit are verified here.

use data_encoding::BASE64URL_NOPAD;
use hmac::{Hmac, KeyInit, Mac};
use serde::Serialize;
use serde::de::DeserializeOwned;
use sha2::Sha256;

/// `{"alg":"HS256","typ":"JWT"}`, the only header this module writes or reads.
const HEADER: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";

/// Why a token was refused. Deliberately coarse: callers only log it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Invalid {
    /// Not three base64url parts with an HS256 header and a JSON payload.
    Malformed,
    /// The signature does not match the secret.
    Signature,
}

/// Signs `claims` with `secret`.
///
/// # Panics
/// If `claims` cannot be written as JSON, which no claims type here allows.
pub fn sign(claims: &impl Serialize, secret: &str) -> String {
    let payload = serde_json::to_vec(claims).expect("claims serialize to JSON");
    let signed = format!("{HEADER}.{}", BASE64URL_NOPAD.encode(&payload));
    let signature = mac(secret, &signed).finalize().into_bytes();
    format!("{signed}.{}", BASE64URL_NOPAD.encode(&signature))
}

/// Checks the signature of an HS256 token and returns its claims. Times and
/// issuers are the caller's to check.
///
/// # Errors
/// [`Invalid::Malformed`] for anything that is not an HS256 JWT,
/// [`Invalid::Signature`] when `secret` did not sign it.
pub fn verify<T: DeserializeOwned>(token: &str, secret: &str) -> Result<T, Invalid> {
    let (signed, signature) = token.rsplit_once('.').ok_or(Invalid::Malformed)?;
    let (header, payload) = signed.split_once('.').ok_or(Invalid::Malformed)?;
    if !is_hs256(header) {
        return Err(Invalid::Malformed);
    }
    let signature = decode(signature)?;
    mac(secret, signed)
        .verify_slice(&signature)
        .map_err(|_| Invalid::Signature)?;
    serde_json::from_slice(&decode(payload)?).map_err(|_| Invalid::Malformed)
}

/// Whether a token header names HS256. Other fields, such as `typ`, may vary
/// between signers.
fn is_hs256(header: &str) -> bool {
    #[derive(serde::Deserialize)]
    struct Header {
        alg: String,
    }
    decode(header)
        .ok()
        .and_then(|json| serde_json::from_slice::<Header>(&json).ok())
        .is_some_and(|header| header.alg == "HS256")
}

fn decode(part: &str) -> Result<Vec<u8>, Invalid> {
    BASE64URL_NOPAD
        .decode(part.as_bytes())
        .map_err(|_| Invalid::Malformed)
}

fn mac(secret: &str, signed: &str) -> Hmac<Sha256> {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC takes keys of any length");
    mac.update(signed.as_bytes());
    mac
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;
    use serde_json::{Value, json};
    use sha2::Digest;

    use super::*;
    use crate::config::secret_problem;

    /// A secret the configuration accepts (`config::secret_problem`).
    fn secret() -> impl Strategy<Value = String> {
        "[^\\x00]{32,80}".prop_filter("a secret the configuration accepts", |secret| {
            secret_problem(secret).is_none()
        })
    }

    /// The key HMAC-SHA-256 uses for `secret` (RFC 2104 §2): hashed if
    /// longer than the 64-byte block, then padded with zero bytes.
    fn hmac_key(secret: &str) -> [u8; 64] {
        let mut key = [0; 64];
        if secret.len() > key.len() {
            key[..32].copy_from_slice(&Sha256::digest(secret.as_bytes()));
        } else {
            key[..secret.len()].copy_from_slice(secret.as_bytes());
        }
        key
    }

    #[test]
    fn secrets_that_differ_by_trailing_nul_characters_are_one_key() {
        // Why the configuration refuses NUL: found by the property below
        // when it generated any strings (secret "", other "\0").
        let token = sign(&json!({ "sub": "", "exp": 0 }), "");
        assert!(verify::<Value>(&token, "\0").is_ok());
        assert_eq!(hmac_key(""), hmac_key("\0"));
        // Long enough, but the same key as the accepted secret before it.
        let long = "a".repeat(32);
        assert_eq!(hmac_key(&long), hmac_key(&format!("{long}\0")));
        assert!(secret_problem(&long).is_none());
        assert!(secret_problem(&format!("{long}\0")).is_some());
    }

    #[test]
    fn matches_a_token_signed_elsewhere() {
        // Signed by LiveKit 1.13 with this throwaway secret.
        let token = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJrZXktaG9vayIsImV4cCI6MTc5NTcwNjk5NSwibmJmIjoxNzk1NzA2Njk1LCJpYXQiOjE3OTU3MDY2OTUsInNoYTI1NiI6IkgzTUpFQVRKSnAwdUcyVU9XaUhPMVpwSWc4UUVWVnk2eUxFTlVtc3drN289In0.4RcvCCtyKSN1Nh1UnKFC5Y8KqSGlGlizDX2yBzIVdKE"; // gitleaks:allow
        let claims: Value = verify(token, "throwaway-secret-hook-0123456789abcdef").unwrap();
        assert_eq!(claims["iss"], "key-hook");
        assert_eq!(
            verify::<Value>(token, "another-secret"),
            Err(Invalid::Signature)
        );
    }

    #[test]
    fn refuses_other_algorithms_and_shapes() {
        let none = format!(
            "{}.{}.",
            BASE64URL_NOPAD.encode(br#"{"alg":"none"}"#),
            BASE64URL_NOPAD.encode(b"{}")
        );
        for token in [none.as_str(), "", "a.b", "a.b.c.d", "!.!.!"] {
            assert_eq!(
                verify::<Value>(token, "s"),
                Err(Invalid::Malformed),
                "{token}"
            );
        }
    }

    proptest! {
        #[test]
        fn tokens_verify_only_with_their_secret(
            secret in secret(),
            other in secret(),
            subject in any::<String>(),
            exp in any::<u32>(),
        ) {
            let claims = json!({ "sub": subject, "exp": exp });
            let token = sign(&claims, &secret);
            prop_assert_eq!(verify::<Value>(&token, &secret), Ok(claims));
            if hmac_key(&other) != hmac_key(&secret) {
                prop_assert_eq!(verify::<Value>(&token, &other), Err(Invalid::Signature));
            }
        }

        #[test]
        fn a_changed_payload_fails(secret in ".{1,40}", tamper in 0_usize..64) {
            let token = sign(&json!({ "sub": "1" }), &secret);
            let mut bytes = token.into_bytes();
            let index = HEADER.len() + 1 + tamper % 12;
            bytes[index] = if bytes[index] == b'A' { b'B' } else { b'A' };
            let tampered = String::from_utf8(bytes).unwrap();
            prop_assert!(verify::<Value>(&tampered, &secret).is_err());
        }
    }
}
