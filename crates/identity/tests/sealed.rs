//! Rules of identity §14.6, §15 and §16 over generated inputs.

use data_encoding::BASE64URL_NOPAD;
use partycast_identity::{
    BoxPublicKey, BoxSecret, DeviceId, Fingerprint, GuestPairing, Handshake, HostPairing,
    IdentityError, MAX_PAIRING_PLAINTEXT, MAX_SNAPSHOT_SEALED, Origin, PairingContext,
    PairingError, PairingInvite, PairingSecret, PairingSlot, PublicKey, RecoverySnapshot,
    SNAPSHOT_STEP, SecretSeed, SiblingError, SiblingRecipient, SnapshotServer, hpke_open,
    hpke_seal, open_sibling_message, open_snapshot, seal_sibling_message, seal_snapshot,
    seal_snapshot_plaintext, signed_json, snapshot_plaintext,
};
use proptest::prelude::*;

const SERVER: &str = "pc1-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

fn box_key(seed: [u8; 32]) -> BoxSecret {
    BoxSecret::from_seed(&SecretSeed::from_bytes(seed))
}

fn context() -> PairingContext {
    PairingContext {
        slot: PairingSlot::from_bytes([1, 2, 3, 4, 5]),
        relay: "https://amigos.example.com".parse().unwrap(),
    }
}

fn pair(host: [u8; 32], guest: [u8; 32]) -> (Handshake, Handshake) {
    let guest = GuestPairing::new(context(), PairingSecret::new(box_key(guest), [7; 32]));
    let host = HostPairing::new(
        context(),
        PairingSecret::new(box_key(host), [8; 32]),
        &guest.commitment(),
    );
    let guest_side = guest
        .offer(&host.secret().public_key(), host.secret().nonce())
        .unwrap();
    let host_side = host
        .reveal(&guest.secret().public_key(), guest.secret().nonce())
        .unwrap();
    (host_side, guest_side)
}

#[test]
fn secrets_never_print() {
    let (host, _) = pair([1; 32], [2; 32]);
    assert!(!format!("{host:?}").contains("okm: ["));
    let channel = host.confirm();
    assert_eq!(
        format!("{channel:?}"),
        "PairingChannel { sent: 0, received: 0, ended: false, .. }"
    );
    let secret = PairingSecret::new(box_key([3; 32]), [0; 32]);
    assert!(format!("{secret:?}").contains("BoxSecret(<redacted>)"));
}

#[test]
fn a_low_order_key_gives_no_shared_secret() {
    let zero = BoxPublicKey::from_bytes([0; 32]);
    assert_eq!(
        box_key([1; 32]).agree(&zero).err(),
        Some(IdentityError::ZeroSharedSecret)
    );
    assert_eq!(
        hpke_seal(&zero, b"", b"", b"").err(),
        Some(IdentityError::ZeroSharedSecret)
    );
}

#[test]
fn the_host_waits_for_the_guest_and_a_failure_ends_the_channel() {
    let (host, guest) = pair([1; 32], [2; 32]);
    let (mut host, mut guest) = (host.confirm(), guest.confirm());
    assert_eq!(host.seal(b"bundle").err(), Some(PairingError::NotConfirmed));
    let first = guest.seal(b"confirmed").unwrap();
    assert_eq!(host.open(&first).unwrap(), b"confirmed");
    assert_eq!(host.open(&first).err(), Some(PairingError::Decrypt));
    assert_eq!(
        host.open(&guest.seal(b"x").unwrap()).err(),
        Some(PairingError::Ended)
    );
    assert_eq!(host.seal(b"x").err(), Some(PairingError::Ended));
    let too_large = vec![0; MAX_PAIRING_PLAINTEXT + 1];
    assert_eq!(guest.seal(&too_large).err(), Some(PairingError::TooLarge));
    assert_eq!(
        guest.seal(&too_large[1..]).unwrap().len(),
        MAX_PAIRING_PLAINTEXT + 16
    );
}

#[test]
fn https_on_a_loopback_host_has_no_short_code() {
    let relay: Origin = "https://localhost:8443".parse().unwrap();
    let invite = PairingInvite::new(relay, PairingSlot::from_bytes([0; 5]), None);
    assert_eq!(invite.short_code(), None);
    assert_eq!(invite.app_link(&SERVER.parse().unwrap()), None);
    assert_eq!(format!("{:?}", invite.slot()), "PairingSlot(00000000)");
    assert_eq!(
        "x".parse::<PairingSlot>(),
        Err(IdentityError::MalformedSlot)
    );
    assert_eq!(
        "x".parse::<PairingInvite>(),
        Err(IdentityError::MalformedPairingCode)
    );
}

#[test]
fn snapshots_above_64_kib_are_refused() {
    let key = box_key([4; 32]);
    let server: Fingerprint = SERVER.parse().unwrap();
    assert!(
        seal_snapshot_plaintext(&key.public_key(), &server, &vec![b' '; 15 * SNAPSHOT_STEP])
            .is_ok()
    );
    let too_large =
        seal_snapshot_plaintext(&key.public_key(), &server, &vec![b' '; 16 * SNAPSHOT_STEP]);
    assert_eq!(too_large.err(), Some(IdentityError::TooLarge));
}

#[test]
fn snapshots_that_do_not_open_are_refused() {
    let key = box_key([4; 32]);
    let server: Fingerprint = SERVER.parse().unwrap();
    let huge = BASE64URL_NOPAD.encode(&vec![0; MAX_SNAPSHOT_SEALED + 1]);
    assert_eq!(
        open_snapshot(&key, &server, &huge).err(),
        Some(IdentityError::TooLarge)
    );
    for text in ["{\"v\":2,\"writtenAt\":0,\"servers\":[]}", "null"] {
        let sealed = hpke_seal(
            &key.public_key(),
            &snapshot_info(&server),
            b"",
            text.as_bytes(),
        )
        .unwrap();
        let wire = BASE64URL_NOPAD.encode(&sealed);
        assert_eq!(
            open_snapshot(&key, &server, &wire).err(),
            Some(IdentityError::Unsealed)
        );
    }
    assert_eq!(
        open_snapshot(&key, &server, "%").err(),
        Some(IdentityError::Unsealed)
    );
    assert_eq!(
        hpke_open(&key, b"", b"", &[0; 47]).err(),
        Some(IdentityError::Unsealed)
    );
}

fn snapshot_info(server: &Fingerprint) -> Vec<u8> {
    format!("partycast-recovery-snapshot-v1\n{server}").into_bytes()
}

struct Siblings {
    sender: SecretSeed,
    sender_id: DeviceId,
    sender_key: PublicKey,
    box_key: BoxSecret,
    recipient_id: DeviceId,
    server: Fingerprint,
}

fn siblings(sender: [u8; 32], recipient: [u8; 32]) -> Siblings {
    let sender = SecretSeed::from_bytes(sender);
    let sender_key = PublicKey::of(&sender.signing_key());
    let recipient_id = DeviceId::of(&PublicKey::of(
        &SecretSeed::from_bytes(recipient).signing_key(),
    ));
    Siblings {
        sender_id: DeviceId::of(&sender_key),
        sender,
        sender_key,
        box_key: box_key(recipient),
        recipient_id,
        server: SERVER.parse().unwrap(),
    }
}

fn payload(s: &Siblings, v: u64, id: &str) -> Vec<u8> {
    let json = serde_json::json!({
        "v": v, "id": id, "server": SERVER, "from": s.sender_id.as_str(),
        "to": s.recipient_id.as_str(), "sentAt": 1, "type": "serverLeft", "body": {},
    });
    serde_json::to_vec(&json).unwrap()
}

fn open(s: &Siblings, wire: &str, key: PublicKey) -> Result<(), SiblingError> {
    let recipient = SiblingRecipient {
        key: &s.box_key,
        device: &s.recipient_id,
        server: &s.server,
    };
    open_sibling_message(recipient, wire, |_| Some(key), |_| false).map(|_| ())
}

#[test]
fn malformed_sibling_messages_are_dropped() {
    let s = siblings([1; 32], [2; 32]);
    let id = BASE64URL_NOPAD.encode(&[0; 16]);
    let info = format!("partycast-sibling-v1\n{SERVER}").into_bytes();
    let seal = |plaintext: &[u8]| {
        BASE64URL_NOPAD.encode(&hpke_seal(&s.box_key.public_key(), &info, b"", plaintext).unwrap())
    };
    let signed = |payload: &[u8]| seal(&signed_json(&s.sender.signing_key(), payload));
    for wire in [
        signed(&payload(&s, 2, &id)),
        signed(&payload(&s, 1, "short")),
        signed(b"null"),
        seal(b"{\"payload\":\"%\",\"signature\":\"x\"}"),
        seal(b"{\"payload\":\"AA\",\"signature\":\"x\"}"),
        "%".to_owned(),
        BASE64URL_NOPAD.encode(&vec![0; 64 * 1024 + 1]),
    ] {
        assert_eq!(open(&s, &wire, s.sender_key), Err(SiblingError::Malformed));
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    #[test]
    fn slots_round_trip_in_any_case(bytes in any::<[u8; 5]>()) {
        let slot = PairingSlot::from_bytes(bytes);
        let text = slot.to_string();
        prop_assert_eq!(text.len(), 8);
        prop_assert_eq!(text.to_ascii_lowercase().parse::<PairingSlot>().unwrap(), slot);
        prop_assert_eq!(format!("{}-{}", &text[..4], &text[4..]).parse::<PairingSlot>().unwrap().to_bytes(), bytes);
    }

    #[test]
    fn invites_round_trip(bytes in any::<[u8; 5]>(), port in proptest::option::of(1_u16..)) {
        let relay = match port.filter(|p| *p != 443) {
            Some(port) => format!("https://amigos.example.com:{port}"),
            None => "https://amigos.example.com".to_owned(),
        };
        let server: Fingerprint = SERVER.parse().unwrap();
        let invite = PairingInvite::new(relay.parse().unwrap(), PairingSlot::from_bytes(bytes), None);
        prop_assert_eq!(invite.short_code().unwrap().parse::<PairingInvite>().unwrap(), invite.clone());
        let linked = PairingInvite::new(invite.relay().clone(), invite.slot(), Some(server.clone()));
        prop_assert_eq!(invite.app_link(&server).unwrap().parse::<PairingInvite>().unwrap(), linked);
    }

    #[test]
    fn both_sides_agree_and_messages_flow(host in any::<[u8; 32]>(), guest in any::<[u8; 32]>(), m in proptest::collection::vec(any::<u8>(), 0..64)) {
        let (host, guest) = pair(host, guest);
        prop_assert_eq!(host.transcript(), guest.transcript());
        prop_assert_eq!(host.comparison_code(), guest.comparison_code());
        prop_assert_eq!(host.comparison_code().digits().len(), 6);
        let (mut host, mut guest) = (host.confirm(), guest.confirm());
        prop_assert_eq!(host.open(&guest.seal(&m).unwrap()).unwrap(), m.clone());
        prop_assert_eq!(guest.open(&host.seal(&m).unwrap()).unwrap(), m);
    }

    #[test]
    fn a_reveal_must_match_the_commitment(nonce in any::<[u8; 32]>()) {
        prop_assume!(nonce != [7; 32]);
        let guest = GuestPairing::new(context(), PairingSecret::new(box_key([2; 32]), [7; 32]));
        let host = HostPairing::new(context(), PairingSecret::new(box_key([1; 32]), [8; 32]), &guest.commitment());
        prop_assert_eq!(host.reveal(&guest.secret().public_key(), &nonce).err(), Some(PairingError::CommitmentMismatch));
    }

    #[test]
    fn hpke_round_trips_bound_to_info_and_aad(seed in any::<[u8; 32]>(), m in proptest::collection::vec(any::<u8>(), 0..64)) {
        let key = box_key(seed);
        let sealed = hpke_seal(&key.public_key(), b"info", b"aad", &m).unwrap();
        prop_assert_eq!(sealed.len(), 32 + m.len() + 16);
        prop_assert_eq!(hpke_open(&key, b"info", b"aad", &sealed).unwrap(), m);
        prop_assert!(hpke_open(&key, b"other", b"aad", &sealed).is_err());
        prop_assert!(hpke_open(&key, b"info", b"", &sealed).is_err());
    }

    #[test]
    fn sibling_messages_need_a_key_from_the_directory(a in any::<[u8; 32]>(), b in any::<[u8; 32]>(), other in any::<[u8; 32]>()) {
        let s = siblings(a, b);
        let id = BASE64URL_NOPAD.encode(&[0; 16]);
        let wire = seal_sibling_message(&s.sender.signing_key(), &s.box_key.public_key(), &s.server, &payload(&s, 1, &id)).unwrap();
        prop_assert_eq!(open(&s, &wire, s.sender_key), Ok(()));
        let wrong = PublicKey::of(&SecretSeed::from_bytes(other).signing_key());
        prop_assert_eq!(open(&s, &wire, wrong).is_ok(), other == a);
    }

    #[test]
    fn snapshots_are_padded_and_round_trip(seed in any::<[u8; 32]>(), name in ".{0,200}", count in 0_usize..20) {
        let server = SnapshotServer { origin: "https://a.example".into(), fingerprint: SERVER.into(), key: "k".into(), name };
        let snapshot = RecoverySnapshot { v: 1, written_at: 1, servers: vec![server; count] };
        let plaintext = snapshot_plaintext(&snapshot);
        let json = serde_json::to_vec(&snapshot).unwrap();
        prop_assert_eq!(plaintext.len() % SNAPSHOT_STEP, 0);
        prop_assert!(plaintext.len() - json.len() < SNAPSHOT_STEP);
        prop_assert!(plaintext[json.len()..].iter().all(|b| *b == b' '));
        let key = box_key(seed);
        let server: Fingerprint = SERVER.parse().unwrap();
        let wire = seal_snapshot(&key.public_key(), &server, &snapshot).unwrap();
        prop_assert_eq!(open_snapshot(&key, &server, &wire).unwrap(), snapshot);
    }
}

#[test]
fn a_sealed_sibling_message_may_be_exactly_64_kib() {
    let s = siblings([5; 32], [6; 32]);
    let id = BASE64URL_NOPAD.encode(&[0; 16]);
    let info = format!("partycast-sibling-v1\n{SERVER}").into_bytes();
    let signed = signed_json(&s.sender.signing_key(), &payload(&s, 1, &id));
    let sealed_of = |length: usize| {
        let mut padded = signed.clone();
        padded.resize(length, b' ');
        BASE64URL_NOPAD.encode(&hpke_seal(&s.box_key.public_key(), &info, b"", &padded).unwrap())
    };
    let limit = 64 * 1024 - 32 - 16;
    assert_eq!(open(&s, &sealed_of(limit), s.sender_key), Ok(()));
    assert_eq!(
        open(&s, &sealed_of(limit + 1), s.sender_key),
        Err(SiblingError::Malformed)
    );
}

#[test]
fn a_payload_that_is_not_utf8_is_dropped() {
    let s = siblings([7; 32], [8; 32]);
    let id = BASE64URL_NOPAD.encode(&[0; 16]);
    let mut bytes = payload(&s, 1, &id);
    let at = bytes.iter().position(|b| *b == b'L').unwrap();
    bytes[at] = 0xff;
    let info = format!("partycast-sibling-v1\n{SERVER}").into_bytes();
    let signed = signed_json(&s.sender.signing_key(), &bytes);
    let wire =
        BASE64URL_NOPAD.encode(&hpke_seal(&s.box_key.public_key(), &info, b"", &signed).unwrap());
    assert_eq!(open(&s, &wire, s.sender_key), Err(SiblingError::Malformed));
}
