//! Checks the pairing, sibling-message and snapshot parts of
//! `identity-devices-v1.json`, and HPKE against RFC 9180's own vector. Sealing
//! with a fixed ephemeral key is checked by `mise run vectors:check`, which
//! regenerates the file.

use data_encoding::{BASE64URL_NOPAD, HEXLOWER};
use partycast_identity::{
    BoxPublicKey, BoxSecret, Fingerprint, GuestPairing, Handshake, HostPairing,
    MAX_PAIRING_PLAINTEXT, PairingChannel, PairingContext, PairingError, PairingInvite,
    PairingSecret, PairingSlot, RecoveryEntropy, RecoverySnapshot, SecretSeed, SiblingError,
    SiblingRecipient, derive_recovery_box_key, derive_sibling_box_key, derive_sibling_signing_key,
    hpke_open, open_sibling_message, open_snapshot, snapshot_plaintext,
};
use serde_json::Value;

fn load() -> Value {
    let text = include_str!("../../../docs/spec/test-vectors/identity-devices-v1.json");
    serde_json::from_str(text).expect("committed vectors parse")
}

fn text(value: &Value) -> &str {
    value.as_str().expect("a string")
}

fn list(value: &Value) -> &[Value] {
    value.as_array().expect("an array")
}

fn bytes(value: &Value) -> Vec<u8> {
    HEXLOWER.decode(text(value).as_bytes()).expect("hex")
}

fn array<const N: usize>(value: &[u8]) -> [u8; N] {
    value.try_into().expect("expected length")
}

fn b64u<const N: usize>(value: &Value) -> [u8; N] {
    array(
        &BASE64URL_NOPAD
            .decode(text(value).as_bytes())
            .expect("b64u"),
    )
}

#[test]
fn hpke_opens_the_rfc_9180_vector() {
    let rfc: Value = serde_json::from_str(include_str!(
        "../../../docs/spec/test-vectors/hpke-rfc9180-a2.json"
    ))
    .unwrap();
    let key = BoxSecret::from_seed(&SecretSeed::from_bytes(array(&bytes(&rfc["skRm"]))));
    assert_eq!(key.public_key().to_bytes().to_vec(), bytes(&rfc["pkRm"]));
    let sealed = [bytes(&rfc["enc"]), bytes(&rfc["ct"])].concat();
    let opened = hpke_open(&key, &bytes(&rfc["info"]), &bytes(&rfc["aad"]), &sealed).unwrap();
    assert_eq!(opened, bytes(&rfc["pt"]));
}

#[test]
fn pairing_codes_match_vectors() {
    let pairing = &load()["pairing"];
    let slot = PairingSlot::from_bytes(array(&bytes(&pairing["slotBytesHex"])));
    assert_eq!(slot.to_string(), text(&pairing["slot"]));
    let server: Fingerprint = text(&pairing["fingerprint"]).parse().unwrap();
    let invite = PairingInvite::new(text(&pairing["relay"]).parse().unwrap(), slot, None);
    assert_eq!(
        invite.short_code().as_deref(),
        Some(text(&pairing["shortCode"]))
    );
    assert_eq!(
        invite.app_link(&server).as_deref(),
        Some(text(&pairing["appLink"]))
    );
    for case in list(&pairing["slots"]["decodings"]) {
        let parsed: PairingSlot = text(&case["typed"]).parse().unwrap();
        assert_eq!(parsed.to_string(), text(&case["slot"]));
    }
    for case in list(&pairing["slots"]["invalid"]) {
        assert!(
            text(&case["value"]).parse::<PairingSlot>().is_err(),
            "{}",
            case["reason"]
        );
    }
}

#[test]
fn pairing_invites_match_vectors() {
    let invites = &load()["pairing"]["invites"];
    for case in list(&invites["valid"]) {
        let invite: PairingInvite = text(&case["value"]).parse().unwrap();
        assert_eq!(invite.relay().as_str(), text(&case["relay"]));
        assert_eq!(invite.slot().to_string(), text(&case["slot"]));
        assert_eq!(
            invite.server().map(Fingerprint::as_str),
            case["fingerprint"].as_str()
        );
    }
    for case in list(&invites["invalid"]) {
        assert!(
            text(&case["value"]).parse::<PairingInvite>().is_err(),
            "{}",
            case["reason"]
        );
    }
}

fn secret(share: &Value) -> PairingSecret {
    let key = BoxSecret::from_seed(&SecretSeed::from_bytes(array(&bytes(&share["privateHex"]))));
    assert_eq!(key.public_key().to_string(), text(&share["public"]));
    PairingSecret::new(key, b64u(&share["nonce"]))
}

fn context(pairing: &Value) -> PairingContext {
    PairingContext {
        slot: text(&pairing["slot"]).parse().unwrap(),
        relay: text(&pairing["relay"]).parse().unwrap(),
    }
}

fn handshakes(pairing: &Value) -> (Handshake, Handshake) {
    let guest = GuestPairing::new(context(pairing), secret(&pairing["guest"]));
    assert_eq!(
        guest.commitment(),
        text(&pairing["handshake"]["commitment"])
    );
    let host = HostPairing::new(
        context(pairing),
        secret(&pairing["host"]),
        &guest.commitment(),
    );
    let host_key = text(&pairing["host"]["public"]).parse().unwrap();
    let guest_side = guest
        .offer(&host_key, &b64u(&pairing["host"]["nonce"]))
        .unwrap();
    let host_side = host
        .reveal(&guest.secret().public_key(), guest.secret().nonce())
        .unwrap();
    (host_side, guest_side)
}

/// Seals the vector's plaintext on one side and opens it on the other.
fn exchange(from: &mut PairingChannel, to: &mut PairingChannel, message: &Value) {
    let (plaintext, ciphertext) = (
        text(&message["plaintext"]).as_bytes(),
        bytes(&message["ciphertextHex"]),
    );
    assert_eq!(from.seal(plaintext).unwrap(), ciphertext);
    assert_eq!(to.open(&ciphertext).unwrap(), plaintext);
}

#[test]
fn the_pairing_handshake_matches_vectors() {
    let pairing = &load()["pairing"];
    let handshake = &pairing["handshake"];
    let (host_side, guest_side) = handshakes(pairing);
    assert_eq!(
        host_side.transcript().to_vec(),
        bytes(&handshake["transcriptHex"])
    );
    assert_eq!(
        host_side.comparison_code().to_string(),
        text(&handshake["comparisonCode"])
    );
    assert_eq!(guest_side.comparison_code(), host_side.comparison_code());
    let (mut host, mut guest) = (host_side.confirm(), guest_side.confirm());
    exchange(&mut guest, &mut host, &handshake["guestFirst"]);
    exchange(&mut host, &mut guest, &handshake["hostFirst"]);
}

#[test]
fn a_plaintext_above_192_kib_ends_the_pairing_even_when_it_decrypts() {
    use chacha20poly1305::aead::{Aead, KeyInit, Payload};
    let pairing = &load()["pairing"];
    let (host_side, _) = handshakes(pairing);
    let mut host = host_side.confirm();
    let key = bytes(&pairing["handshake"]["guestToHostHex"]);
    let transcript = bytes(&pairing["handshake"]["transcriptHex"]);
    let cipher = chacha20poly1305::ChaCha20Poly1305::new_from_slice(&key).unwrap();
    let seal = |counter: u8, length: usize| {
        let nonce = chacha20poly1305::Nonce::from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, counter]);
        let msg = vec![0; length];
        cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: &msg,
                    aad: &transcript,
                },
            )
            .unwrap()
    };
    assert_eq!(
        host.open(&seal(0, MAX_PAIRING_PLAINTEXT)).unwrap().len(),
        MAX_PAIRING_PLAINTEXT
    );
    assert_eq!(
        host.open(&seal(1, MAX_PAIRING_PLAINTEXT + 1)).err(),
        Some(PairingError::Decrypt)
    );
}

#[test]
fn pairing_rejections_match_vectors() {
    let pairing = &load()["pairing"];
    let rejections = &pairing["rejections"];
    let guest = GuestPairing::new(context(pairing), secret(&pairing["guest"]));
    let zero: BoxPublicKey = text(&rejections["zeroKey"]["public"]).parse().unwrap();
    let offer = guest.offer(&zero, &b64u(&pairing["host"]["nonce"]));
    assert_eq!(offer.err(), Some(PairingError::ZeroSharedSecret));
    let host = HostPairing::new(
        context(pairing),
        secret(&pairing["host"]),
        &guest.commitment(),
    );
    let mismatched = &rejections["mismatchedReveal"];
    let key: BoxPublicKey = text(&mismatched["public"]).parse().unwrap();
    let reveal = host.reveal(&key, &b64u(&mismatched["nonce"]));
    assert_eq!(reveal.err(), Some(PairingError::CommitmentMismatch));
}

fn sibling_error(name: &str) -> SiblingError {
    match name {
        "unknownSender" => SiblingError::UnknownSender,
        "wrongServer" => SiblingError::WrongServer,
        _ => SiblingError::WrongRecipient,
    }
}

fn seed(value: &Value) -> SecretSeed {
    SecretSeed::from_bytes(array(&bytes(value)))
}

#[test]
fn sibling_messages_are_signed_as_the_vectors_say() {
    let sibling = &load()["sibling"];
    let sender = derive_sibling_signing_key(&seed(&sibling["senderMasterSeedHex"]));
    let signed = partycast_identity::signed_json(
        &sender.signing_key(),
        text(&sibling["payload"]).as_bytes(),
    );
    assert_eq!(String::from_utf8(signed).unwrap(), text(&sibling["signed"]));
}

#[test]
fn sibling_messages_open_and_are_checked_as_the_vectors_say() {
    let sibling = &load()["sibling"];
    let key = derive_sibling_box_key(&seed(&sibling["recipientMasterSeedHex"]));
    let device = text(&sibling["recipientDeviceId"]).parse().unwrap();
    let server = text(&sibling["fingerprint"]).parse().unwrap();
    let recipient = SiblingRecipient {
        key: &key,
        device: &device,
        server: &server,
    };
    let sender = text(&sibling["senderSignKey"]).parse().unwrap();
    let directory = |id: &str| (id == text(&sibling["senderDeviceId"])).then_some(sender);
    let wire = text(&sibling["wire"]);
    let payload = open_sibling_message(recipient, wire, directory, |_| false).unwrap();
    assert_eq!(
        serde_json::to_string(&payload).unwrap(),
        text(&sibling["payload"])
    );
    let replayed = open_sibling_message(recipient, wire, directory, |_| true);
    assert_eq!(replayed.err(), Some(SiblingError::Replayed));
    for case in list(&sibling["rejections"]) {
        let result = open_sibling_message(recipient, text(&case["wire"]), directory, |_| false);
        let expected = sibling_error(text(&case["error"]));
        assert_eq!(result.err(), Some(expected), "{}", case["reason"]);
    }
}

#[test]
fn the_recovery_snapshot_matches_vectors() {
    let vectors = load();
    let snapshot = &vectors["recovery"]["snapshot"];
    let entropy = RecoveryEntropy::from_bytes(array(&bytes(&vectors["recovery"]["entropyHex"])));
    let content: RecoverySnapshot = serde_json::from_str(text(&snapshot["snapshot"])).unwrap();
    assert_eq!(
        serde_json::to_string(&content).unwrap(),
        text(&snapshot["snapshot"])
    );
    assert_eq!(
        snapshot_plaintext(&content).len() as u64,
        snapshot["plaintextLength"].as_u64().unwrap()
    );
    let server = text(&vectors["recovery"]["fingerprint"]).parse().unwrap();
    let opened = open_snapshot(
        &derive_recovery_box_key(&entropy),
        &server,
        text(&snapshot["wire"]),
    )
    .unwrap();
    assert_eq!(opened, content);
}
