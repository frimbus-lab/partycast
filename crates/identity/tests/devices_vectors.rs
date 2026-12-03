//! Checks `identity-devices-v1.json` against this implementation: every value
//! is recomputed from the inputs the file states, and every rejected input is
//! rejected.

use data_encoding::HEXLOWER;
use partycast_identity::{
    AuthContext, DeviceId, EnrollmentCode, PhraseCheck, PhraseError, PublicKey, RecoveryCommitment,
    RecoveryEntropy, RecoveryLink, SecretSeed, StepUp, StepUpProof, check_phrase, decode_phrase,
    decode_signature, derive_recovery_box_key, derive_recovery_key, derive_sibling_box_key,
    derive_sibling_signing_key, encode_phrase, recover_message, recovery_change_message,
    step_up_message, verify_member_auth, verify_recover, verify_recovery_change, verify_step_up,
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

fn bytes<const N: usize>(value: &Value) -> [u8; N] {
    let decoded = HEXLOWER.decode(text(value).as_bytes()).expect("hex");
    decoded.try_into().expect("expected length")
}

fn entropy(value: &Value) -> RecoveryEntropy {
    RecoveryEntropy::from_bytes(bytes(value))
}

fn context(step_up: &Value) -> AuthContext {
    AuthContext::new(
        text(&step_up["origin"]).parse().unwrap(),
        text(&step_up["fingerprint"]).parse().unwrap(),
        text(&step_up["serverNonce"]),
        text(&step_up["clientNonce"]),
        step_up["issuedAt"].as_u64().unwrap(),
    )
    .unwrap()
}

fn key(value: &Value) -> PublicKey {
    text(value).parse().unwrap()
}

#[test]
fn device_keys_match_vectors() {
    let device = &load()["device"];
    let master = SecretSeed::from_bytes(bytes(&device["masterSeedHex"]));
    let sign = derive_sibling_signing_key(&master);
    let sign_public = PublicKey::of(&sign.signing_key());
    let boxed = derive_sibling_box_key(&master);
    assert_eq!(
        HEXLOWER.encode(sign.as_bytes()),
        text(&device["siblingSignSeedHex"])
    );
    assert_eq!(sign_public.to_string(), text(&device["siblingSignKey"]));
    assert_eq!(
        HEXLOWER.encode(boxed.as_bytes()),
        text(&device["siblingBoxPrivateHex"])
    );
    assert_eq!(
        boxed.public_key().to_string(),
        text(&device["siblingBoxPublic"])
    );
    assert_eq!(
        DeviceId::of(&sign_public).to_string(),
        text(&device["deviceId"])
    );
    assert!(text(&device["deviceId"]).parse::<DeviceId>().is_ok());
}

fn step_up_of(case: &Value) -> StepUp {
    let subject = text(&case["subject"]);
    let commitment = |s: &str| s.parse::<RecoveryCommitment>().unwrap();
    match text(&case["action"]) {
        "deviceInvitation" => StepUp::device_invitation(),
        "revokeDevice" => StepUp::revoke_device(subject.parse().unwrap()).unwrap(),
        "renameDevice" => {
            let (id, label) = subject.split_once('\n').unwrap();
            StepUp::rename_device(id.parse().unwrap(), label).unwrap()
        }
        "recovery" if subject == "-" => StepUp::recovery(None),
        "recovery" => StepUp::recovery(Some(&commitment(subject))),
        "approveRecovery" => StepUp::approve_recovery(&commitment(subject)),
        other => panic!("unknown action {other}"),
    }
}

#[test]
fn step_up_messages_and_signatures_match_vectors() {
    let vectors = &load()["stepUp"];
    let (context, member) = (context(vectors), key(&vectors["memberKey"]));
    for case in list(&vectors["cases"]) {
        let step_up = step_up_of(case);
        assert_eq!(step_up.action(), text(&case["action"]));
        let message = step_up_message(&context, &step_up);
        assert_eq!(String::from_utf8(message).unwrap(), text(&case["message"]));
        let proof: StepUpProof = text(&case["proof"]).parse().unwrap();
        assert_eq!(proof.to_string(), text(&case["proof"]));
        assert_eq!(proof.server_nonce(), context.server_nonce());
        assert_eq!(
            proof.signature(),
            &decode_signature(text(&case["signature"])).unwrap()
        );
        verify_step_up(&member, &context, &step_up, proof.signature()).unwrap();
    }
}

#[test]
fn rejected_step_ups_and_proofs_match_vectors() {
    let vectors = &load()["stepUp"];
    for case in list(&vectors["invalid"]) {
        let id = case["keyId"].as_u64().unwrap();
        let built = match text(&case["action"]) {
            "renameDevice" => StepUp::rename_device(id, text(&case["label"])),
            _ => StepUp::revoke_device(id),
        };
        assert!(built.is_err(), "{}", case["reason"]);
    }
    for case in list(&vectors["invalidProofs"]) {
        assert!(
            text(&case["value"]).parse::<StepUpProof>().is_err(),
            "{}",
            case["reason"]
        );
    }
}

#[test]
fn codes_match_vectors() {
    let codes = &load()["codes"];
    let code = EnrollmentCode::from_bytes(&bytes(&codes["bytesHex"]));
    assert_eq!(code.as_str(), text(&codes["code"]));
    assert_eq!(HEXLOWER.encode(&code.hash()), text(&codes["codeHashHex"]));
    for case in list(&codes["validCodes"]) {
        let parsed: EnrollmentCode = text(&case["value"]).parse().unwrap();
        assert_eq!(parsed.as_str(), text(&case["code"]));
    }
    for case in list(&codes["invalidCodes"]) {
        assert!(
            text(&case["value"]).parse::<EnrollmentCode>().is_err(),
            "{}",
            case["reason"]
        );
    }
}

#[test]
fn recovery_links_match_vectors() {
    let codes = &load()["codes"];
    let link: RecoveryLink = text(&codes["link"]).parse().unwrap();
    assert_eq!(link.app_link().as_deref(), Some(text(&codes["appLink"])));
    for case in list(&codes["validLinks"]) {
        let link: RecoveryLink = text(&case["value"]).parse().unwrap();
        assert_eq!(link.origin().as_str(), text(&case["origin"]));
        assert_eq!(link.code().as_str(), text(&case["code"]));
        assert_eq!(link.server().as_str(), text(&case["fingerprint"]));
        assert_eq!(link.web_link(), text(&case["link"]));
        assert_eq!(link.app_link().as_deref(), case["appLink"].as_str());
    }
    for case in list(&codes["invalidLinks"]) {
        assert!(
            text(&case["value"]).parse::<RecoveryLink>().is_err(),
            "{}",
            case["reason"]
        );
    }
}

fn phrase_error(name: &str) -> PhraseError {
    match name {
        "wrongCount" => PhraseError::WrongCount,
        "unknownWord" => PhraseError::UnknownWord,
        "badChecksum" => PhraseError::BadChecksum,
        other => panic!("unknown error {other}"),
    }
}

#[test]
fn phrases_match_vectors() {
    let phrase = &load()["phrase"];
    for case in list(&phrase["encodings"]) {
        let entropy = entropy(&case["entropyHex"]);
        assert_eq!(encode_phrase(&entropy).as_str(), text(&case["phrase"]));
        let decoded = decode_phrase(text(&case["phrase"])).unwrap();
        assert_eq!(decoded.as_bytes(), entropy.as_bytes());
    }
    for case in list(&phrase["decodings"]) {
        let decoded = decode_phrase(text(&case["typed"])).unwrap();
        assert_eq!(decoded.as_bytes(), &bytes::<16>(&case["entropyHex"]));
    }
    for case in list(&phrase["invalid"]) {
        let error = phrase_error(text(&case["error"]));
        assert_eq!(
            decode_phrase(text(&case["typed"])).err(),
            Some(error),
            "{}",
            case["reason"]
        );
    }
}

#[test]
fn recovery_keys_and_commitment_match_vectors() {
    let recovery = &load()["recovery"];
    let entropy = entropy(&recovery["entropyHex"]);
    assert_eq!(encode_phrase(&entropy).as_str(), text(&recovery["phrase"]));
    let seed = derive_recovery_key(&entropy);
    let public = PublicKey::of(&seed.signing_key());
    let boxed = derive_recovery_box_key(&entropy);
    assert_eq!(
        HEXLOWER.encode(seed.as_bytes()),
        text(&recovery["recoverySeedHex"])
    );
    assert_eq!(public.to_string(), text(&recovery["recoveryKey"]));
    assert_eq!(
        HEXLOWER.encode(boxed.as_bytes()),
        text(&recovery["recoveryBoxPrivateHex"])
    );
    assert_eq!(
        boxed.public_key().to_string(),
        text(&recovery["recoveryBoxPublic"])
    );
    let server = text(&recovery["fingerprint"]).parse().unwrap();
    let commitment = RecoveryCommitment::of(&server, &public);
    assert_eq!(commitment.as_str(), text(&recovery["commitment"]));
}

#[test]
fn the_recover_message_and_signatures_match_vectors() {
    let vectors = load();
    let (recovery, context) = (&vectors["recovery"], context(&vectors["stepUp"]));
    let recover = &recovery["recover"];
    let new_master = SecretSeed::from_bytes(bytes(&recover["newMasterSeedHex"]));
    let device = partycast_identity::derive_member_key(&new_master, context.server());
    let device_key = PublicKey::of(&device.signing_key());
    assert_eq!(device_key.to_string(), text(&recover["deviceKey"]));
    let message = recover_message(&context, &device_key);
    assert_eq!(
        String::from_utf8(message).unwrap(),
        text(&recover["message"])
    );
    let recovery_signature = decode_signature(text(&recover["recoverySignature"])).unwrap();
    verify_recover(
        &key(&recovery["recoveryKey"]),
        &context,
        &device_key,
        &recovery_signature,
    )
    .unwrap();
    let member_signature = decode_signature(text(&recover["memberSignature"])).unwrap();
    verify_member_auth(&device_key, &context, &member_signature).unwrap();
}

#[test]
fn phrase_checks_match_vectors() {
    for case in list(&load()["recovery"]["check"]) {
        let kept = case["keptKey"]
            .as_str()
            .map(|k| k.parse::<PublicKey>().unwrap());
        let expected = match text(&case["result"]) {
            "matches" => PhraseCheck::Matches,
            "doesNotMatch" => PhraseCheck::DoesNotMatch,
            _ => PhraseCheck::NoRecoveryKey,
        };
        assert_eq!(
            check_phrase(text(&case["typed"]), kept.as_ref()),
            Ok(expected)
        );
    }
}

#[test]
fn recovery_changes_match_vectors() {
    let recovery = &load()["recovery"];
    let change = &recovery["change"];
    let current = key(&recovery["recoveryKey"]);
    let next = entropy(&change["nextEntropyHex"]);
    let next_key = PublicKey::of(&derive_recovery_key(&next).signing_key());
    let next_box = derive_recovery_box_key(&next).public_key();
    assert_eq!(next_key.to_string(), text(&change["nextKey"]));
    assert_eq!(next_box.to_string(), text(&change["nextBoxPublic"]));
    let keys = Some((&next_key, &next_box));
    let message = recovery_change_message(&current, keys);
    assert_eq!(
        String::from_utf8(message).unwrap(),
        text(&change["message"])
    );
    let signature = decode_signature(text(&change["signature"])).unwrap();
    verify_recovery_change(&current, keys, &signature).unwrap();
    assert!(verify_recovery_change(&current, None, &signature).is_err());
    assert!(verify_recovery_change(&next_key, keys, &signature).is_err());
    let removal = recovery_change_message(&current, None);
    assert_eq!(
        String::from_utf8(removal).unwrap(),
        text(&change["removalMessage"])
    );
    let removal_signature = decode_signature(text(&change["removalSignature"])).unwrap();
    verify_recovery_change(&current, None, &removal_signature).unwrap();
}
