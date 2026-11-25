//! Prints the identity v1 test vectors as JSON.
//!
//! `mise run vectors:check` regenerates `docs/spec/test-vectors/identity-v1.json`
//! with this program and fails if the committed file differs. Every PartyCast
//! implementation, in any language, must reproduce these values.

use data_encoding::{BASE64URL_NOPAD, HEXLOWER};
use partycast_identity::{
    AuthContext, Fingerprint, PublicKey, SecretSeed, Signature, SigningKey, derive_member_key,
    encode_signature, member_auth_message, server_proof_message, sign_member_auth,
    sign_server_proof,
};
use serde_json::{Value, json};

/// Fixed, obviously synthetic inputs. Never reuse these seeds for real keys.
const SERVER_SEED_START: u8 = 0x00;
const MASTER_SEED_START: u8 = 0x40;
const ORIGIN: &str = "https://amigos.example.com";
/// Unpadded base64url of bytes 0x00..=0x1f and 0x20..=0x3f.
const SERVER_NONCE: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const CLIENT_NONCE: &str = "ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8";
const ISSUED_AT: u64 = 1_795_000_000;

/// 32 consecutive byte values beginning at `start`.
fn sequential(start: u8) -> [u8; 32] {
    std::array::from_fn(|i| start.wrapping_add(u8::try_from(i).expect("index < 32")))
}

fn server_section(seed: &[u8; 32], fingerprint: &Fingerprint, public: &PublicKey) -> Value {
    json!({
        "seedHex": HEXLOWER.encode(seed),
        "publicKey": public.to_string(),
        "fingerprint": fingerprint.to_string(),
    })
}

fn member_section(master: &[u8; 32], derived: &SecretSeed) -> Value {
    json!({
        "masterSeedHex": HEXLOWER.encode(master),
        "derivedSeedHex": HEXLOWER.encode(derived.as_bytes()),
        "publicKey": PublicKey::of(&derived.signing_key()).to_string(),
    })
}

fn auth_section(context: &AuthContext, member: &SigningKey, server: &SigningKey) -> Value {
    let utf8 = |bytes: Vec<u8>| String::from_utf8(bytes).expect("messages are UTF-8");
    json!({
        "origin": context.origin().as_str(),
        "serverNonce": context.server_nonce(),
        "clientNonce": context.client_nonce(),
        "issuedAt": context.issued_at(),
        "memberMessage": utf8(member_auth_message(context)),
        "memberSignature": encode_signature(&sign_member_auth(member, context)),
        "serverMessage": utf8(server_proof_message(context)),
        "serverSignature": encode_signature(&sign_server_proof(server, context)),
    })
}

/// Inputs every implementation must reject, each with the rule it breaks.
fn invalid_section(member_signature: &Signature) -> Value {
    let key = |bytes: [u8; 32], reason: &str| json!({ "value": format!("ed25519:{}", BASE64URL_NOPAD.encode(&bytes)), "reason": reason });
    let mut y_is_p_plus_3 = [0xff; 32];
    y_is_p_plus_3[0] = 0xf0;
    y_is_p_plus_3[31] = 0x7f;
    json!({
        "publicKeys": [
            key(little_endian(1), "small order: the identity point"),
            key(y_is_p_plus_3, "non-canonical: y = p + 3"),
            key(little_endian(2), "not on the curve: y = 2"),
        ],
        "memberSignatures": [
            { "value": add_group_order(member_signature), "reason": "non-canonical: S + L" },
        ],
    })
}

/// Canonical origins every implementation must accept.
const VALID_ORIGINS: &[&str] = &[
    ORIGIN,
    "https://amigos.example.com:8443",
    "https://203.0.113.7",
    "https://xn--bcher-kva.example",
    "http://localhost:8480",
    "http://127.0.0.1:8480",
    "http://[::1]:8480",
];

/// Near misses that must be rejected rather than normalized.
const INVALID_ORIGINS: &[&str] = &[
    "https://Amigos.example.com",
    "https://amigos.example.com/",
    "https://amigos.example.com:443",
    "https://amigos.example.com:+8443",
    "https://amigos.example.com:08443",
    "https://amigos.example.com:65536",
    "https://amigos..example.com",
    "https://-amigos.example.com",
    "https://amigos-.example.com",
    "https://amigos.example.com.",
    "https://127.1",
    "https://0x7f.0.0.1",
    "https://127.000.000.001",
    "https://999.999.999.999",
    "https://[0:0:0:0:0:0:0:1]",
    "https://[::ffff:127.0.0.1]",
    "http://amigos.example.com",
    "http://203.0.113.7",
    "wss://amigos.example.com",
    "https://user@amigos.example.com",
    "https://amigos.example.com\nx",
    "https://",
];

fn origins_section() -> Value {
    json!({ "valid": VALID_ORIGINS, "invalid": INVALID_ORIGINS })
}

fn little_endian(value: u8) -> [u8; 32] {
    std::array::from_fn(|i| if i == 0 { value } else { 0 })
}

/// The member signature with L added to S: the same signature, encoded non-canonically.
fn add_group_order(signature: &Signature) -> String {
    const L: [u8; 32] = [
        0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde,
        0x14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10,
    ];
    let mut bytes = signature.to_bytes();
    let mut carry = 0u16;
    for (s, l) in bytes[32..].iter_mut().zip(L) {
        let sum = u16::from(*s) + u16::from(l) + carry;
        *s = sum.to_le_bytes()[0];
        carry = sum >> 8;
    }
    BASE64URL_NOPAD.encode(&bytes)
}

fn main() {
    let (server_seed, master_seed) = (sequential(SERVER_SEED_START), sequential(MASTER_SEED_START));
    let server_key = SecretSeed::from_bytes(server_seed).signing_key();
    let server_public = PublicKey::of(&server_key);
    let fingerprint = server_public.fingerprint();
    let derived = derive_member_key(&SecretSeed::from_bytes(master_seed), &fingerprint);
    let origin = ORIGIN.parse().expect("valid origin");
    let context = AuthContext::new(
        origin,
        fingerprint.clone(),
        SERVER_NONCE,
        CLIENT_NONCE,
        ISSUED_AT,
    )
    .expect("valid context");
    let member_key = derived.signing_key();

    let vectors = json!({
        "version": 1,
        "server": server_section(&server_seed, &fingerprint, &server_public),
        "member": member_section(&master_seed, &derived),
        "auth": auth_section(&context, &member_key, &server_key),
        "origins": origins_section(),
        "invalid": invalid_section(&sign_member_auth(&member_key, &context)),
    });
    let text = serde_json::to_string_pretty(&vectors).expect("vectors serialize");
    println!("{text}");
}
