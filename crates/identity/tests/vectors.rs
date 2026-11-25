//! Checks the committed test vectors against this implementation, and the
//! rejection rules the specification requires.

use data_encoding::HEXLOWER;
use partycast_identity::{
    AuthContext, Fingerprint, IdentityError, MAX_ISSUED_AT, Origin, PublicKey, SecretSeed,
    decode_signature, derive_member_key, verify_member_auth, verify_server_proof,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Vectors {
    server: ServerVector,
    member: MemberVector,
    auth: AuthVector,
    origins: OriginVector,
    invalid: InvalidVector,
}

#[derive(Deserialize)]
struct OriginVector {
    valid: Vec<String>,
    invalid: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServerVector {
    seed_hex: String,
    public_key: String,
    fingerprint: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemberVector {
    master_seed_hex: String,
    derived_seed_hex: String,
    public_key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthVector {
    origin: String,
    server_nonce: String,
    client_nonce: String,
    issued_at: u64,
    member_signature: String,
    server_signature: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InvalidVector {
    public_keys: Vec<InvalidValue>,
    member_signatures: Vec<InvalidValue>,
}

#[derive(Deserialize)]
struct InvalidValue {
    value: String,
    reason: String,
}

fn load() -> Vectors {
    let text = include_str!("../../../docs/spec/test-vectors/identity-v1.json");
    serde_json::from_str(text).expect("committed vectors parse")
}

fn context(v: &Vectors, origin: &str, server: &str) -> AuthContext {
    let (origin, server) = (origin.parse().unwrap(), server.parse().unwrap());
    let auth = &v.auth;
    AuthContext::new(
        origin,
        server,
        &auth.server_nonce,
        &auth.client_nonce,
        auth.issued_at,
    )
    .unwrap()
}

fn seed(hex: &str) -> SecretSeed {
    let bytes = HEXLOWER
        .decode(hex.as_bytes())
        .expect("valid lowercase hex");
    SecretSeed::from_bytes(bytes.try_into().expect("32-byte seed"))
}

#[test]
fn server_key_and_fingerprint_match_vectors() {
    let v = load();
    let public = PublicKey::of(&seed(&v.server.seed_hex).signing_key());
    assert_eq!(public.to_string(), v.server.public_key);
    assert_eq!(public.fingerprint().to_string(), v.server.fingerprint);
}

#[test]
fn member_key_derivation_matches_vectors() {
    let v = load();
    let fingerprint: Fingerprint = v.server.fingerprint.parse().unwrap();
    let derived = derive_member_key(&seed(&v.member.master_seed_hex), &fingerprint);
    let derived_hex = HEXLOWER.encode(derived.as_bytes());
    assert_eq!(derived_hex, v.member.derived_seed_hex);
    assert_eq!(
        PublicKey::of(&derived.signing_key()).to_string(),
        v.member.public_key
    );
}

#[test]
fn committed_signatures_verify() {
    let v = load();
    let context = context(&v, &v.auth.origin, &v.server.fingerprint);
    let member: PublicKey = v.member.public_key.parse().unwrap();
    let server: PublicKey = v.server.public_key.parse().unwrap();
    verify_member_auth(
        &member,
        &context,
        &decode_signature(&v.auth.member_signature).unwrap(),
    )
    .unwrap();
    verify_server_proof(
        &server,
        &context,
        &decode_signature(&v.auth.server_signature).unwrap(),
    )
    .unwrap();
}

#[test]
fn member_signature_binds_server_and_origin() {
    let v = load();
    let other = PublicKey::of(&SecretSeed::from_bytes([9; 32]).signing_key()).fingerprint();
    let member: PublicKey = v.member.public_key.parse().unwrap();
    let signature = decode_signature(&v.auth.member_signature).unwrap();
    for replayed in [
        context(&v, &v.auth.origin, other.as_str()),
        context(&v, "https://relay.example.net", &v.server.fingerprint),
    ] {
        assert_eq!(
            verify_member_auth(&member, &replayed, &signature),
            Err(IdentityError::BadSignature)
        );
    }
}

#[test]
fn server_proof_is_bound_to_the_client_nonce() {
    let v = load();
    let server: PublicKey = v.server.public_key.parse().unwrap();
    let signature = decode_signature(&v.auth.server_signature).unwrap();
    let other_nonce = "QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl8";
    let replayed = AuthContext::new(
        v.auth.origin.parse().unwrap(),
        v.server.fingerprint.parse().unwrap(),
        &v.auth.server_nonce,
        other_nonce,
        v.auth.issued_at,
    )
    .unwrap();
    assert_eq!(
        verify_server_proof(&server, &replayed, &signature),
        Err(IdentityError::BadSignature)
    );
}

#[test]
fn origins_match_vectors() {
    let v = load();
    for origin in &v.origins.valid {
        assert!(origin.parse::<Origin>().is_ok(), "{origin:?}");
    }
    for origin in &v.origins.invalid {
        assert!(origin.parse::<Origin>().is_err(), "{origin:?}");
    }
}

#[test]
fn invalid_vectors_are_rejected() {
    let v = load();
    for key in &v.invalid.public_keys {
        let parsed = key.value.parse::<PublicKey>();
        assert_eq!(
            parsed,
            Err(IdentityError::InvalidPublicKey),
            "{}",
            key.reason
        );
    }
    let member: PublicKey = v.member.public_key.parse().unwrap();
    let context = context(&v, &v.auth.origin, &v.server.fingerprint);
    for signature in &v.invalid.member_signatures {
        let decoded = decode_signature(&signature.value).unwrap();
        let result = verify_member_auth(&member, &context, &decoded);
        assert_eq!(
            result,
            Err(IdentityError::BadSignature),
            "{}",
            signature.reason
        );
    }
}

#[test]
fn malformed_wire_values_are_rejected() {
    assert_eq!(
        "ed25519:abc".parse::<PublicKey>(),
        Err(IdentityError::MalformedPublicKey)
    );
    assert_eq!(
        "rsa:abc".parse::<PublicKey>(),
        Err(IdentityError::MalformedPublicKey)
    );
    assert_eq!(
        "pc1-ABC".parse::<Fingerprint>(),
        Err(IdentityError::MalformedFingerprint)
    );
    let upper = "pc1-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    assert_eq!(
        upper.parse::<Fingerprint>(),
        Err(IdentityError::MalformedFingerprint)
    );
    assert_eq!(
        decode_signature("short").unwrap_err(),
        IdentityError::MalformedSignature
    );
}

#[test]
fn auth_contexts_reject_malformed_fields() {
    let origin: Origin = "https://amigos.example.com".parse().unwrap();
    let server: Fingerprint = "pc1-kzdvvj2umnduyauf35o36k6kw462mujv".parse().unwrap();
    let nonce = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    let context = |client_nonce: &str, issued_at| {
        AuthContext::new(
            origin.clone(),
            server.clone(),
            nonce,
            client_nonce,
            issued_at,
        )
    };
    assert_eq!(
        context("too-short", 0).unwrap_err(),
        IdentityError::MalformedNonce
    );
    assert_eq!(
        context(nonce, MAX_ISSUED_AT + 1).unwrap_err(),
        IdentityError::MalformedTimestamp
    );
    assert!(context(nonce, MAX_ISSUED_AT).is_ok());
}

#[test]
fn secret_seeds_never_print() {
    assert_eq!(
        format!("{:?}", SecretSeed::from_bytes([7; 32])),
        "SecretSeed(<redacted>)"
    );
}
