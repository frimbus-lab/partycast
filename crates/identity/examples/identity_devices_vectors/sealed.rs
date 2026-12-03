//! The sealed sections of `identity-devices-v1.json`: sibling messages (identity
//! §16) and the recovery snapshot (§14.6), each sealed with a fixed ephemeral key.

use partycast_identity::{
    DeviceId, Fingerprint, PublicKey, RecoveryEntropy, RecoverySnapshot, SecretSeed, SiblingError,
    SiblingPayload, SiblingRecipient, SnapshotServer, derive_recovery_box_key,
    derive_sibling_box_key, derive_sibling_signing_key, open_sibling_message, open_snapshot,
    signed_json, snapshot_plaintext,
};
use serde_json::{Value, json};

use super::fixed::seal_with_ikm;
use super::{b64u, hex, sequential};

/// The sender is the device of `identity-v1.json`; the recipient, the device recovered onto.
const SENDER_SEED_START: u8 = 0x40;
const RECIPIENT_SEED_START: u8 = 0x60;
/// A device in no directory, which signs the "unknown signer" message.
const STRANGER_SEED_START: u8 = 0x90;
const IKM_E_START: u8 = 0xf0;
const MESSAGE_ID_START: u8 = 0x11;
const SENT_AT: u64 = 1_795_000_100;
const OTHER_SERVER: &str = "pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

struct Device {
    sign: SecretSeed,
    key: PublicKey,
    id: DeviceId,
}

fn device(start: u8) -> Device {
    let sign = derive_sibling_signing_key(&SecretSeed::from_bytes(sequential(start)));
    let key = PublicKey::of(&sign.signing_key());
    let id = DeviceId::of(&key);
    Device { sign, key, id }
}

/// A payload in the field order of identity §16; the body's keys sort alike.
fn payload(server: &str, from: &DeviceId, to: &str) -> String {
    let payload = SiblingPayload {
        v: 1,
        id: b64u(&sequential::<16>(MESSAGE_ID_START)),
        server: server.to_owned(),
        from: from.as_str().to_owned(),
        to: to.to_owned(),
        sent_at: SENT_AT,
        kind: "deviceKey".to_owned(),
        body: json!({ "fingerprint": server, "keyId": 7 }),
    };
    serde_json::to_string(&payload).expect("payload serializes")
}

fn info(server: &Fingerprint) -> Vec<u8> {
    format!("partycast-sibling-v1\n{server}").into_bytes()
}

fn seal(sender: &Device, server: &Fingerprint, payload: &str) -> (String, String) {
    let recipient =
        derive_sibling_box_key(&SecretSeed::from_bytes(sequential(RECIPIENT_SEED_START)));
    let signed = signed_json(&sender.sign.signing_key(), payload.as_bytes());
    let ikm: [u8; 32] = sequential(IKM_E_START);
    let sealed = seal_with_ikm(&ikm, &recipient.public_key(), &info(server), &signed);
    (String::from_utf8(signed).expect("JSON"), b64u(&sealed))
}

fn open(server: &Fingerprint, wire: &str, directory: &Device) -> Result<(), SiblingError> {
    let key = derive_sibling_box_key(&SecretSeed::from_bytes(sequential(RECIPIENT_SEED_START)));
    let recipient = SiblingRecipient {
        key: &key,
        device: &device(RECIPIENT_SEED_START).id,
        server,
    };
    let lookup = |id: &str| (id == directory.id.as_str()).then_some(directory.key);
    open_sibling_message(recipient, wire, lookup, |_| false).map(|_| ())
}

fn rejection(
    server: &Fingerprint,
    sender: &Device,
    payload: &str,
    expected: SiblingError,
    reason: &str,
) -> Value {
    let (_, wire) = seal(sender, server, payload);
    assert_eq!(
        open(server, &wire, &device(SENDER_SEED_START)),
        Err(expected),
        "{reason}"
    );
    let error = match expected {
        SiblingError::UnknownSender => "unknownSender",
        SiblingError::WrongServer => "wrongServer",
        _ => "wrongRecipient",
    };
    json!({ "payload": payload, "wire": wire, "error": error, "reason": reason })
}

pub fn sibling_section(server: &Fingerprint) -> Value {
    let (sender, recipient, stranger) = (
        device(SENDER_SEED_START),
        device(RECIPIENT_SEED_START),
        device(STRANGER_SEED_START),
    );
    let text = payload(server.as_str(), &sender.id, recipient.id.as_str());
    let (signed, wire) = seal(&sender, server, &text);
    open(server, &wire, &sender).expect("the message opens");
    let other = payload(OTHER_SERVER, &sender.id, recipient.id.as_str());
    let elsewhere = payload(server.as_str(), &sender.id, sender.id.as_str());
    let unknown = payload(server.as_str(), &stranger.id, recipient.id.as_str());
    json!({
        "senderMasterSeedHex": hex(&sequential::<32>(SENDER_SEED_START)),
        "senderDeviceId": sender.id.as_str(),
        "senderSignKey": sender.key.to_string(),
        "recipientMasterSeedHex": hex(&sequential::<32>(RECIPIENT_SEED_START)),
        "recipientDeviceId": recipient.id.as_str(),
        "fingerprint": server.as_str(),
        "ikmEHex": hex(&sequential::<32>(IKM_E_START)),
        "payload": text,
        "signed": signed,
        "wire": wire,
        "rejections": [
            rejection(server, &sender, &other, SiblingError::WrongServer, "a message for another server"),
            rejection(server, &sender, &elsewhere, SiblingError::WrongRecipient, "a message for another device"),
            rejection(server, &stranger, &unknown, SiblingError::UnknownSender, "a sender in no directory"),
        ],
    })
}

pub fn snapshot_section(
    server: &Fingerprint,
    server_key: &PublicKey,
    entropy: &RecoveryEntropy,
) -> Value {
    let snapshot = RecoverySnapshot {
        v: 1,
        written_at: SENT_AT,
        servers: vec![SnapshotServer {
            origin: "https://amigos.example.com".to_owned(),
            fingerprint: server.to_string(),
            key: server_key.to_string(),
            name: "Os Amigos".to_owned(),
        }],
    };
    let plaintext = snapshot_plaintext(&snapshot);
    let boxed = derive_recovery_box_key(entropy);
    let info = format!("partycast-recovery-snapshot-v1\n{server}").into_bytes();
    let ikm: [u8; 32] = sequential(IKM_E_START);
    let sealed = seal_with_ikm(&ikm, &boxed.public_key(), &info, &plaintext);
    let wire = b64u(&sealed);
    assert_eq!(
        open_snapshot(&boxed, server, &wire).expect("opens"),
        snapshot
    );
    let json = serde_json::to_string(&snapshot).expect("snapshot serializes");
    json!({
        "snapshot": json,
        "plaintextLength": plaintext.len(),
        "ikmEHex": hex(&ikm),
        "wire": wire,
    })
}
