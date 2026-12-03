//! The pairing section of `identity-devices-v1.json` (identity §15).

use partycast_identity::{
    BoxPublicKey, BoxSecret, Fingerprint, GuestPairing, HostPairing, PairingContext, PairingError,
    PairingInvite, PairingSecret, PairingSlot, SecretSeed,
};
use serde_json::{Value, json};

use super::{hex, sequential};

const SLOT: [u8; 5] = [0x0e, 0x81, 0x83, 0xcd, 0x34];
const RELAY: &str = "https://amigos.example.com";
const HOST_KEY_START: u8 = 0xb0;
const HOST_NONCE_START: u8 = 0xd0;
const GUEST_KEY_START: u8 = 0x70;
const GUEST_NONCE_START: u8 = 0xe0;
/// The guest's first encrypted message and the host's, short stand-ins for the real ones.
const GUEST_FIRST: &str =
    r#"{"t":"confirmed","device":{"deviceId":"QZGKis9Bqdm9WP-PRd2iSQ","label":"Laptop"}}"#;
const HOST_FIRST: &str = r#"{"t":"bundle","v":1}"#;

/// Typed slots that decode, each exercising one rule of `c32`.
const SLOT_DECODINGS: &[&str] = &[
    "1T0R7K9M",
    "1t0r-7k9m",
    "IT0R 7K9M",
    "ltor7k9m",
    " 1-T 0-R 7 K 9 M ",
];
const INVALID_SLOTS: &[(&str, &str)] = &[
    ("1T0R7K9", "7 characters"),
    ("1T0R7K9M0", "9 characters"),
    ("1T0R7K9U", "U is not in the alphabet"),
    ("1T0R7K9*", "punctuation"),
    ("1T0R_7K9M", "an underscore"),
    ("", "empty"),
];

fn secret(key_start: u8, nonce_start: u8) -> PairingSecret {
    let key = BoxSecret::from_seed(&SecretSeed::from_bytes(sequential(key_start)));
    PairingSecret::new(key, sequential(nonce_start))
}

fn slot_cases() -> Value {
    let decodings: Vec<Value> = SLOT_DECODINGS
        .iter()
        .map(|typed| {
            let slot: PairingSlot = typed.parse().expect("decodable slot");
            json!({ "typed": typed, "slot": slot.to_string() })
        })
        .collect();
    let invalid: Vec<Value> = INVALID_SLOTS
        .iter()
        .map(|(value, reason)| {
            assert!(value.parse::<PairingSlot>().is_err(), "{reason}");
            json!({ "value": value, "reason": reason })
        })
        .collect();
    json!({ "decodings": decodings, "invalid": invalid })
}

/// Pairing invites: `{s}` is the slot, `{l}` it in lowercase and `{f}` the fingerprint.
const VALID_INVITES: &[&str] = &[
    "{s4}-{s8}@amigos.example.com",
    "{l}@Amigos.Example.com",
    "{s4}-{s8}@amigos.example.com:8443",
    "{s4}-{s8}@localhost:8480",
    "partycast://amigos.example.com/link/{s}#{f}",
    "partycast://[::1]:8480/link/{s}#{f}",
];
const INVALID_INVITES: &[(&str, &str)] = &[
    ("{s}", "no host"),
    ("{s}@amigos.example.com:443", "the default port"),
    ("{s}@amigos.example.com/x", "a path"),
    (
        "{s}@amigos.example.com#{f}",
        "a fingerprint in a short code",
    ),
    ("{s}@ana@amigos.example.com", "user information"),
    (
        "partycast://amigos.example.com/link/{l}#{f}",
        "a lowercase slot in an app link",
    ),
    (
        "partycast://amigos.example.com/link/{s4}-{s8}#{f}",
        "a hyphen in an app link",
    ),
    (
        "partycast://amigos.example.com/link/{s}",
        "an app link without a fingerprint",
    ),
    (
        "partycast://amigos.example.com/link/{s}#{F}",
        "an uppercase fingerprint",
    ),
    ("partycast://amigos.example.com/i/{s}#{f}", "another path"),
    (
        "partycast://Amigos.example.com/link/{s}#{f}",
        "an uppercase host in an app link",
    ),
];

fn fill(template: &str, slot: &str, server: &Fingerprint) -> String {
    template
        .replace("{s4}", &slot[..4])
        .replace("{s8}", &slot[4..])
        .replace("{s}", slot)
        .replace("{l}", &slot.to_ascii_lowercase())
        .replace("{f}", server.as_str())
        .replace("{F}", &server.as_str().to_ascii_uppercase())
}

fn invite_cases(server: &Fingerprint) -> Value {
    let slot = PairingSlot::from_bytes(SLOT).to_string();
    let valid: Vec<Value> = VALID_INVITES
        .iter()
        .map(|template| {
            let text = fill(template, &slot, server);
            let invite: PairingInvite = text.parse().expect("valid invite");
            json!({
                "value": text,
                "relay": invite.relay().as_str(),
                "slot": invite.slot().to_string(),
                "fingerprint": invite.server().map(Fingerprint::as_str),
            })
        })
        .collect();
    let invalid: Vec<Value> = INVALID_INVITES
        .iter()
        .map(|(template, reason)| {
            let text = fill(template, &slot, server);
            assert!(text.parse::<PairingInvite>().is_err(), "{reason}");
            json!({ "value": text, "reason": reason })
        })
        .collect();
    json!({ "valid": valid, "invalid": invalid })
}

fn handshake_section(context: &PairingContext) -> Value {
    let guest = GuestPairing::new(context.clone(), secret(GUEST_KEY_START, GUEST_NONCE_START));
    let host = HostPairing::new(
        context.clone(),
        secret(HOST_KEY_START, HOST_NONCE_START),
        &guest.commitment(),
    );
    let (host_key, host_nonce) = (host.secret().public_key(), *host.secret().nonce());
    let (guest_key, guest_nonce) = (guest.secret().public_key(), *guest.secret().nonce());
    let guest_side = guest.offer(&host_key, &host_nonce).expect("valid offer");
    let host_side = host.reveal(&guest_key, &guest_nonce).expect("valid reveal");
    assert_eq!(guest_side.transcript(), host_side.transcript());
    let host_key_secret = BoxSecret::from_seed(&SecretSeed::from_bytes(sequential(HOST_KEY_START)));
    let (k_ag, k_ga) =
        super::fixed::pairing_keys(&host_key_secret, &guest_key, host_side.transcript());
    let json = json!({
        "commitment": guest.commitment(),
        "transcriptHex": hex(host_side.transcript()),
        "hostToGuestHex": hex(&k_ag),
        "guestToHostHex": hex(&k_ga),
        "comparisonCode": host_side.comparison_code().to_string(),
    });
    let (mut host_channel, mut guest_channel) = (host_side.confirm(), guest_side.confirm());
    let guest_first = guest_channel.seal(GUEST_FIRST.as_bytes()).expect("sealed");
    host_channel.open(&guest_first).expect("opens");
    let host_first = host_channel.seal(HOST_FIRST.as_bytes()).expect("sealed");
    guest_channel.open(&host_first).expect("opens");
    let mut json = json;
    json["guestFirst"] = json!({ "plaintext": GUEST_FIRST, "ciphertextHex": hex(&guest_first) });
    json["hostFirst"] = json!({ "plaintext": HOST_FIRST, "ciphertextHex": hex(&host_first) });
    json
}

fn rejections(context: &PairingContext) -> Value {
    let guest = GuestPairing::new(context.clone(), secret(GUEST_KEY_START, GUEST_NONCE_START));
    let zero = BoxPublicKey::from_bytes([0; 32]);
    let nonce: [u8; 32] = sequential(HOST_NONCE_START);
    assert_eq!(
        guest.offer(&zero, &nonce).err(),
        Some(PairingError::ZeroSharedSecret)
    );
    let host = HostPairing::new(
        context.clone(),
        secret(HOST_KEY_START, HOST_NONCE_START),
        &guest.commitment(),
    );
    let other_nonce: [u8; 32] = sequential(GUEST_NONCE_START.wrapping_add(1));
    let mismatch = host
        .reveal(&guest.secret().public_key(), &other_nonce)
        .err();
    assert_eq!(mismatch, Some(PairingError::CommitmentMismatch));
    json!({
        "zeroKey": { "public": zero.to_string(), "reason": "a low-order key gives an all-zero shared secret" },
        "mismatchedReveal": {
            "public": guest.secret().public_key().to_string(),
            "nonce": super::b64u(&other_nonce),
            "reason": "the nonce differs from the committed one",
        },
    })
}

pub fn pairing_section(server: &Fingerprint) -> Value {
    let slot = PairingSlot::from_bytes(SLOT);
    let relay = RELAY.parse().expect("valid origin");
    let context = PairingContext { slot, relay };
    let invite = PairingInvite::new(context.relay.clone(), slot, None);
    let (host, guest) = (
        secret(HOST_KEY_START, HOST_NONCE_START),
        secret(GUEST_KEY_START, GUEST_NONCE_START),
    );
    json!({
        "slotBytesHex": hex(&SLOT),
        "slot": slot.to_string(),
        "relay": RELAY,
        "fingerprint": server.as_str(),
        "shortCode": invite.short_code(),
        "appLink": invite.app_link(server),
        "slots": slot_cases(),
        "invites": invite_cases(server),
        "host": { "privateHex": hex(&sequential::<32>(HOST_KEY_START)), "public": host.public_key().to_string(), "nonce": super::b64u(host.nonce()) },
        "guest": { "privateHex": hex(&sequential::<32>(GUEST_KEY_START)), "public": guest.public_key().to_string(), "nonce": super::b64u(guest.nonce()) },
        "handshake": handshake_section(&context),
        "rejections": rejections(&context),
    })
}
