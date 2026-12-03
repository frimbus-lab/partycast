//! Prints the identity test vectors for devices and recovery as JSON.
//!
//! `mise run vectors:check` regenerates
//! `docs/spec/test-vectors/identity-devices-v1.json` with this program and fails
//! if the committed file differs. Every PartyCast implementation, in any
//! language, must reproduce these values.

use data_encoding::HEXLOWER;
use partycast_identity::{
    AuthContext, EnrollmentCode, Fingerprint, PhraseCheck, PublicKey, RecoveryCommitment,
    RecoveryEntropy, RecoveryLink, SecretSeed, StepUp, StepUpProof, check_phrase, decode_phrase,
    derive_member_key, derive_recovery_box_key, derive_recovery_key, derive_sibling_box_key,
    derive_sibling_signing_key, encode_phrase, encode_signature, recover_message,
    recovery_change_message, sign_member_auth, sign_recover, sign_recovery_change, sign_step_up,
    step_up_message,
};
use serde_json::{Value, json};

#[path = "identity_devices_vectors/cases.rs"]
mod cases;
#[path = "identity_devices_vectors/fixed.rs"]
mod fixed;
#[path = "identity_devices_vectors/pairing.rs"]
mod pairing;
#[path = "identity_devices_vectors/sealed.rs"]
mod sealed;

/// The inputs of `identity-v1.json`, so both files describe one person and one server.
const SERVER_SEED_START: u8 = 0x00;
const MASTER_SEED_START: u8 = 0x40;
/// The master seed of the device a person recovers onto.
const NEW_DEVICE_SEED_START: u8 = 0x60;
const ORIGIN: &str = "https://amigos.example.com";
const SERVER_NONCE: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const CLIENT_NONCE: &str = "ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8";
const ISSUED_AT: u64 = 1_795_000_000;
const CODE_START: u8 = 0xa0;
const ENTROPY_START: u8 = 0x80;
/// The entropy of the phrase that replaces it in a recovery change.
const NEXT_ENTROPY_START: u8 = 0x90;
const KEY_ID: u64 = 7;
const LABEL: &str = "Notebook da Ana ✨";

/// `N` consecutive byte values beginning at `start`.
fn sequential<const N: usize>(start: u8) -> [u8; N] {
    std::array::from_fn(|i| start.wrapping_add(u8::try_from(i).expect("index < 256")))
}

fn hex(bytes: &[u8]) -> String {
    HEXLOWER.encode(bytes)
}

fn b64u(bytes: &[u8]) -> String {
    data_encoding::BASE64URL_NOPAD.encode(bytes)
}

fn utf8(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes).expect("messages are UTF-8")
}

struct Setup {
    server: Fingerprint,
    server_key: PublicKey,
    context: AuthContext,
    member: SecretSeed,
}

fn setup() -> Setup {
    let server_key = SecretSeed::from_bytes(sequential(SERVER_SEED_START)).signing_key();
    let server_public = PublicKey::of(&server_key);
    let server = server_public.fingerprint();
    let master = SecretSeed::from_bytes(sequential(MASTER_SEED_START));
    let context = AuthContext::new(
        ORIGIN.parse().expect("valid origin"),
        server.clone(),
        SERVER_NONCE,
        CLIENT_NONCE,
        ISSUED_AT,
    )
    .expect("valid context");
    let member = derive_member_key(&master, &server);
    Setup {
        server,
        server_key: server_public,
        context,
        member,
    }
}

fn device_section() -> Value {
    let master = SecretSeed::from_bytes(sequential(MASTER_SEED_START));
    let sign = derive_sibling_signing_key(&master);
    let sign_public = PublicKey::of(&sign.signing_key());
    let boxed = derive_sibling_box_key(&master);
    json!({
        "masterSeedHex": hex(master.as_bytes()),
        "siblingSignSeedHex": hex(sign.as_bytes()),
        "siblingSignKey": sign_public.to_string(),
        "siblingBoxPrivateHex": hex(boxed.as_bytes()),
        "siblingBoxPublic": boxed.public_key().to_string(),
        "deviceId": partycast_identity::DeviceId::of(&sign_public).to_string(),
    })
}

fn step_up_case(setup: &Setup, step_up: &StepUp) -> Value {
    let signature = sign_step_up(&setup.member.signing_key(), &setup.context, step_up);
    let proof = StepUpProof::new(SERVER_NONCE, signature).expect("valid nonce");
    json!({
        "action": step_up.action(),
        "subject": step_up.subject(),
        "message": utf8(step_up_message(&setup.context, step_up)),
        "signature": encode_signature(&signature),
        "proof": proof.to_string(),
    })
}

fn step_up_section(setup: &Setup, commitment: &RecoveryCommitment) -> Value {
    let step_ups = [
        StepUp::device_invitation(),
        StepUp::revoke_device(KEY_ID).expect("valid key id"),
        StepUp::rename_device(KEY_ID, LABEL).expect("valid label"),
        StepUp::recovery(Some(commitment)),
        StepUp::recovery(None),
        StepUp::approve_recovery(commitment),
    ];
    json!({
        "origin": ORIGIN,
        "fingerprint": setup.server.as_str(),
        "serverNonce": SERVER_NONCE,
        "clientNonce": CLIENT_NONCE,
        "issuedAt": ISSUED_AT,
        "memberKey": PublicKey::of(&setup.member.signing_key()).to_string(),
        "cases": step_ups.iter().map(|s| step_up_case(setup, s)).collect::<Vec<_>>(),
        "invalid": cases::invalid_step_ups(),
        "invalidProofs": cases::invalid_proofs(),
    })
}

fn code_section(setup: &Setup) -> Value {
    let bytes: [u8; 16] = sequential(CODE_START);
    let code = EnrollmentCode::from_bytes(&bytes);
    let link = RecoveryLink::new(
        ORIGIN.parse().expect("valid origin"),
        code.clone(),
        setup.server.clone(),
    );
    json!({
        "bytesHex": hex(&bytes),
        "code": code.as_str(),
        "codeHashHex": hex(&code.hash()),
        "link": link.web_link(),
        "appLink": link.app_link(),
        "validCodes": cases::valid_codes(&code),
        "invalidCodes": cases::invalid_codes(&code),
        "validLinks": cases::valid_links(&code, &setup.server),
        "invalidLinks": cases::invalid_links(&code, &setup.server),
    })
}

fn phrase_section() -> Value {
    json!({
        "encodings": cases::BIP39_VECTORS.iter().map(|(entropy, phrase)| {
            let bytes = HEXLOWER.decode(entropy.as_bytes()).expect("hex");
            let entropy_bytes = RecoveryEntropy::from_bytes(bytes.try_into().expect("16 bytes"));
            assert_eq!(encode_phrase(&entropy_bytes).as_str(), *phrase);
            json!({ "entropyHex": entropy, "phrase": phrase })
        }).collect::<Vec<_>>(),
        "decodings": cases::decodings().iter().map(|typed| {
            let entropy = decode_phrase(typed).expect("decodable");
            json!({ "typed": typed, "entropyHex": hex(entropy.as_bytes()) })
        }).collect::<Vec<_>>(),
        "invalid": cases::invalid_phrases(),
    })
}

fn recover_section(setup: &Setup, recovery: &SecretSeed) -> Value {
    let new_master = SecretSeed::from_bytes(sequential(NEW_DEVICE_SEED_START));
    let device = derive_member_key(&new_master, &setup.server).signing_key();
    let device_key = PublicKey::of(&device);
    let signature = sign_recover(&recovery.signing_key(), &setup.context, &device_key);
    json!({
        "newMasterSeedHex": hex(new_master.as_bytes()),
        "deviceKey": device_key.to_string(),
        "message": utf8(recover_message(&setup.context, &device_key)),
        "recoverySignature": encode_signature(&signature),
        "memberSignature": encode_signature(&sign_member_auth(&device, &setup.context)),
    })
}

/// A change from the phrase `recovery` to the one of `NEXT_ENTROPY_START`, and a removal.
fn change_section(recovery: &SecretSeed) -> Value {
    let current = recovery.signing_key();
    let next = RecoveryEntropy::from_bytes(sequential(NEXT_ENTROPY_START));
    let key = PublicKey::of(&derive_recovery_key(&next).signing_key());
    let box_key = derive_recovery_box_key(&next).public_key();
    let current_key = PublicKey::of(&current);
    let keys = Some((&key, &box_key));
    json!({
        "nextEntropyHex": hex(next.as_bytes()),
        "nextKey": key.to_string(),
        "nextBoxPublic": box_key.to_string(),
        "message": utf8(recovery_change_message(&current_key, keys)),
        "signature": encode_signature(&sign_recovery_change(&current, keys)),
        "removalMessage": utf8(recovery_change_message(&current_key, None)),
        "removalSignature": encode_signature(&sign_recovery_change(&current, None)),
    })
}

fn check_cases(phrase: &str, kept: &PublicKey) -> Value {
    let other = encode_phrase(&RecoveryEntropy::from_bytes([0xff; 16]));
    let abbreviated: Vec<String> = phrase
        .split(' ')
        .map(|w| w.chars().take(4).collect())
        .collect();
    let typed = [
        (phrase.to_owned(), Some(kept)),
        (abbreviated.join(" "), Some(kept)),
        (other.as_str().to_owned(), Some(kept)),
        (phrase.to_owned(), None),
    ];
    let result = |check| match check {
        PhraseCheck::Matches => "matches",
        PhraseCheck::DoesNotMatch => "doesNotMatch",
        PhraseCheck::NoRecoveryKey => "noRecoveryKey",
    };
    typed.iter().map(|(typed, kept)| {
        let check = check_phrase(typed, *kept).expect("valid phrase");
        json!({ "typed": typed, "keptKey": kept.map(ToString::to_string), "result": result(check) })
    }).collect()
}

fn recovery_section(setup: &Setup, entropy: &RecoveryEntropy) -> Value {
    let recovery = derive_recovery_key(entropy);
    let public = PublicKey::of(&recovery.signing_key());
    let boxed = derive_recovery_box_key(entropy);
    let phrase = encode_phrase(entropy);
    json!({
        "entropyHex": hex(entropy.as_bytes()),
        "phrase": phrase.as_str(),
        "recoverySeedHex": hex(recovery.as_bytes()),
        "recoveryKey": public.to_string(),
        "recoveryBoxPrivateHex": hex(boxed.as_bytes()),
        "recoveryBoxPublic": boxed.public_key().to_string(),
        "fingerprint": setup.server.as_str(),
        "commitment": RecoveryCommitment::of(&setup.server, &public).as_str(),
        "recover": recover_section(setup, &recovery),
        "change": change_section(&recovery),
        "check": check_cases(phrase.as_str(), &public),
        "snapshot": sealed::snapshot_section(&setup.server, &setup.server_key, entropy),
    })
}

fn main() {
    let setup = setup();
    let entropy = RecoveryEntropy::from_bytes(sequential(ENTROPY_START));
    let recovery_key = PublicKey::of(&derive_recovery_key(&entropy).signing_key());
    let commitment = RecoveryCommitment::of(&setup.server, &recovery_key);
    let vectors = json!({
        "version": 1,
        "device": device_section(),
        "stepUp": step_up_section(&setup, &commitment),
        "codes": code_section(&setup),
        "phrase": phrase_section(),
        "recovery": recovery_section(&setup, &entropy),
        "pairing": pairing::pairing_section(&setup.server),
        "sibling": sealed::sibling_section(&setup.server),
    });
    println!(
        "{}",
        serde_json::to_string_pretty(&vectors).expect("vectors serialize")
    );
}
