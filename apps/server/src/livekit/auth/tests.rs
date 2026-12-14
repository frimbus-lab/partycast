use data_encoding::BASE64;
use partycast_protocol::MediaSource;
use proptest::prelude::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::*;
use crate::config::Secret;

fn credentials(key: &str) -> Credentials {
    Credentials {
        key: key.into(),
        secret: Secret::new(format!("throwaway-{key}-secret")),
    }
}

/// A webhook signature as LiveKit makes one.
fn signature(body: &[u8], signer: &Credentials, nbf: u64, exp: u64) -> String {
    let sha256 = BASE64.encode(&Sha256::digest(body));
    let claims = json!({ "iss": signer.key, "nbf": nbf, "exp": exp, "sha256": sha256 });
    jwt::sign(&claims, signer.secret.expose())
}

#[test]
fn access_tokens_grant_one_room_and_the_given_sources() {
    let api = credentials("key");
    let participant = Participant {
        room: "pc1-x-voice-2",
        identity: "7",
        name: "Ana",
        metadata: "",
        sources: &[
            MediaSource::Microphone,
            MediaSource::ScreenShare,
            MediaSource::Unknown,
        ],
        data: true,
        subscribe: true,
        hidden: false,
        room_limit: None,
    };
    let token = access_token(&api, participant, 1000);
    let claims: Value = jwt::verify(&token, api.secret.expose()).unwrap();
    assert_eq!(
        claims,
        json!({
            "iss": "key", "sub": "7", "exp": 1000, "name": "Ana",
            "video": {
                "room": "pc1-x-voice-2", "roomJoin": true, "canSubscribe": true,
                "canPublish": true, "canPublishData": true, "canUpdateOwnMetadata": false,
                "canPublishSources": ["microphone", "screen_share"],
            },
        })
    );
}

#[test]
fn a_member_who_may_publish_nothing_only_listens() {
    let api = credentials("key");
    let listener = Participant {
        room: "r",
        identity: "7",
        name: "Ana",
        metadata: "",
        sources: &[],
        data: false,
        subscribe: true,
        hidden: true,
        room_limit: Some(11),
    };
    let token = access_token(&api, listener, 1000);
    let claims: Value = jwt::verify(&token, api.secret.expose()).unwrap();
    assert_eq!(claims["video"]["canPublish"], false);
    assert_eq!(claims["video"]["canPublishData"], false);
    assert!(claims["video"].get("canPublishSources").is_none());
    // LiveKit tells the room's other participants nothing of a hidden one.
    assert_eq!(claims["video"]["hidden"], true);
    // A room this join creates holds at most this many (LiveKit's RoomConfiguration).
    assert_eq!(claims["roomConfig"], json!({ "maxParticipants": 11 }));
}

#[test]
fn api_tokens_administer_only_the_named_room() {
    let api = credentials("key");
    let listing: Value = jwt::verify(&api_token(&api, "", 100), "throwaway-key-secret").unwrap();
    assert_eq!(
        listing,
        json!({ "iss": "key", "exp": 160, "video": { "roomList": true } })
    );
    let admin: Value = jwt::verify(&api_token(&api, "r", 100), "throwaway-key-secret").unwrap();
    assert_eq!(
        admin["video"],
        json!({ "room": "r", "roomCreate": true, "roomList": true, "roomAdmin": true })
    );
}

#[test]
fn webhooks_need_the_webhook_key_and_their_own_body() {
    let webhook = credentials("hook");
    let body = br#"{"event":"room_started"}"#;
    let valid = signature(body, &webhook, 100, 400);
    let verify =
        |header: Option<&str>, body: &[u8], now| verify_webhook(header, body, &webhook, now);
    assert_eq!(verify(Some(&valid), body, 200), Ok(()));
    assert_eq!(verify(Some(&format!("Bearer {valid}")), body, 200), Ok(()));
    assert_eq!(verify(None, body, 200), Err(Refused::Malformed));
    assert_eq!(verify(Some("x"), body, 200), Err(Refused::Malformed));
    assert_eq!(verify(Some(&valid), b"{}", 200), Err(Refused::Body));
    assert_eq!(verify(Some(&valid), body, 461), Err(Refused::Expired));
    assert_eq!(verify(Some(&valid), body, 39), Err(Refused::Expired));
    let other = signature(body, &credentials("other"), 100, 400);
    assert_eq!(verify(Some(&other), body, 200), Err(Refused::Signature));
    // The right secret under another key's name is refused too.
    let renamed = Credentials {
        key: "other".into(),
        ..webhook.clone()
    };
    let renamed = signature(body, &renamed, 100, 400);
    assert_eq!(verify(Some(&renamed), body, 200), Err(Refused::Signature));
}

proptest! {
    #[test]
    fn a_signed_body_verifies_only_unchanged(body in any::<Vec<u8>>(), other in any::<Vec<u8>>()) {
        let webhook = credentials("hook");
        let header = signature(&body, &webhook, 0, 100);
        prop_assert_eq!(verify_webhook(Some(&header), &body, &webhook, 50), Ok(()));
        if other != body {
            prop_assert_eq!(verify_webhook(Some(&header), &other, &webhook, 50), Err(Refused::Body));
        }
    }
}
