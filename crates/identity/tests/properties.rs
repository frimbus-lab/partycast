//! Properties of the identity specification over generated keys, nonces and
//! origins, complementing the fixed vectors in `vectors.rs`.

use data_encoding::BASE64URL_NOPAD;
use partycast_identity::{
    AuthContext, Fingerprint, MAX_ISSUED_AT, Origin, PublicKey, SecretSeed, decode_signature,
    encode_signature, sign_member_auth, sign_server_proof, verify_member_auth, verify_server_proof,
};
use proptest::prelude::*;

fn nonce() -> impl Strategy<Value = String> {
    any::<[u8; 32]>().prop_map(|bytes| BASE64URL_NOPAD.encode(&bytes))
}

fn fingerprint(seed: [u8; 32]) -> Fingerprint {
    PublicKey::of(&SecretSeed::from_bytes(seed).signing_key()).fingerprint()
}

fn context(server: [u8; 32], nonces: &(String, String), issued_at: u64) -> AuthContext {
    let origin: Origin = "https://amigos.example".parse().unwrap();
    AuthContext::new(origin, fingerprint(server), &nonces.0, &nonces.1, issued_at).unwrap()
}

#[test]
fn the_largest_timestamp_is_exact_in_every_language() {
    assert_eq!(MAX_ISSUED_AT, 2_u64.pow(53) - 1);
}

proptest! {
    // Key derivation and signing are slow in debug builds.
    #![proptest_config(ProptestConfig::with_cases(48))]

    #[test]
    fn contexts_keep_what_they_were_built_from(
        server in any::<[u8; 32]>(),
        nonces in (nonce(), nonce()),
        issued_at in 0..=MAX_ISSUED_AT,
    ) {
        let context = context(server, &nonces, issued_at);
        prop_assert_eq!(context.server(), &fingerprint(server));
        prop_assert_eq!(context.server_nonce(), nonces.0.as_str());
        prop_assert_eq!(context.client_nonce(), nonces.1.as_str());
        prop_assert_eq!(context.issued_at(), issued_at);
    }

    #[test]
    fn timestamps_beyond_two_to_the_53_are_refused(
        nonces in (nonce(), nonce()),
        beyond in MAX_ISSUED_AT + 1..,
    ) {
        let origin: Origin = "https://amigos.example".parse().unwrap();
        let build = |at| AuthContext::new(origin.clone(), fingerprint([1; 32]), &nonces.0, &nonces.1, at);
        prop_assert!(build(MAX_ISSUED_AT).is_ok());
        prop_assert!(build(beyond).is_err());
    }

    #[test]
    fn signatures_verify_only_for_their_key_and_context(
        (server, member) in (any::<[u8; 32]>(), any::<[u8; 32]>()),
        nonces in (nonce(), nonce()),
        issued_at in 0..MAX_ISSUED_AT,
    ) {
        let (server_key, member_key) = (SecretSeed::from_bytes(server).signing_key(), SecretSeed::from_bytes(member).signing_key());
        let signed = context(server, &nonces, issued_at);
        let wire = encode_signature(&sign_member_auth(&member_key, &signed));
        let signature = decode_signature(&wire).unwrap();
        prop_assert!(verify_member_auth(&PublicKey::of(&member_key), &signed, &signature).is_ok());
        let later = context(server, &nonces, issued_at + 1);
        prop_assert!(verify_member_auth(&PublicKey::of(&member_key), &later, &signature).is_err());
        let proof = sign_server_proof(&server_key, &signed);
        prop_assert!(verify_server_proof(&PublicKey::of(&server_key), &signed, &proof).is_ok());
        prop_assert!(verify_member_auth(&PublicKey::of(&server_key), &signed, &proof).is_err());
    }

    #[test]
    fn keys_fingerprints_and_origins_round_trip_through_text(
        seed in any::<[u8; 32]>(),
        port in 1..=u16::MAX,
    ) {
        let key = PublicKey::of(&SecretSeed::from_bytes(seed).signing_key());
        prop_assert_eq!(key.to_string().parse::<PublicKey>().unwrap(), key);
        prop_assert_eq!(key.fingerprint().as_str().parse::<Fingerprint>().unwrap(), key.fingerprint());
        let text = if port == 443 { "https://amigos.example".to_owned() } else { format!("https://amigos.example:{port}") };
        let origin: Origin = text.parse().unwrap();
        prop_assert_eq!(origin.as_str(), text.as_str());
        prop_assert_eq!(origin.to_string(), text.as_str());
        // Debug output names public values in full, for logs and errors.
        prop_assert_eq!(format!("{key:?}"), format!("PublicKey({key})"));
        prop_assert_eq!(format!("{:?}", key.fingerprint()), format!("Fingerprint({})", key.fingerprint()));
        prop_assert_eq!(format!("{origin:?}"), format!("Origin({text})"));
    }

    /// Identity §2: `http` is for loopback only, and an IPv4 octet with a
    /// leading zero or a sign is not a loopback address but a malformed one.
    #[test]
    fn padded_or_signed_ipv4_octets_are_never_loopback(octets in any::<[u8; 3]>(), zeros in 1..3_usize) {
        let [b, c, d] = octets;
        let padded = format!("http://{}127.{b}.{c}.{d}", "0".repeat(zeros));
        prop_assert!(padded.parse::<Origin>().is_err(), "{padded}");
        let signed = format!("http://127.+{b}.{c}.{d}");
        prop_assert!(signed.parse::<Origin>().is_err(), "{signed}");
        let plain = format!("http://127.{b}.{c}.{d}");
        prop_assert!(plain.parse::<Origin>().is_ok(), "{plain}");
    }
}
