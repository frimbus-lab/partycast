//! The media switches of `docs/spec/voice.md` §6: what each combination
//! advertises, grants and refuses. `tests/suite/livekit.rs` checks the enabled
//! ones against a real LiveKit.

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use partycast_protocol::{Discovery, MediaFeature, MediaSource, Role, VoiceToken};
use partycast_server::livekit::jwt;
use partycast_server::media::MediaConfig;
use serde_json::{Value, json};
use tower::ServiceExt;

use crate::common;

use common::realtime::{connect, listen};
use common::voice::event;
use common::{Server, credentials, error, expected, livekit};

/// Voice, with cameras and screen shares as given.
fn voice(camera: bool, screen_share: bool) -> MediaConfig {
    MediaConfig {
        voice: true,
        camera: Some(camera),
        screen_share: Some(screen_share),
        ..MediaConfig::default()
    }
}

/// A LiveKit the server never reaches in these tests.
fn unreachable() -> partycast_server::livekit::LiveKit {
    livekit("http://127.0.0.1:9".into(), "server")
}

async fn get(server: &Server, path: &str) -> (StatusCode, Vec<u8>) {
    let request = Request::get(path).body(Body::empty()).unwrap();
    let router = partycast_server::http::router(server.state.clone());
    let response = router.oneshot(request).await.unwrap();
    let status = response.status();
    (
        status,
        response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
}

async fn discovery(server: &Server) -> Discovery {
    let (_, body) = get(server, "/.well-known/partycast").await;
    serde_json::from_slice(&body).unwrap()
}

fn disabled() -> (StatusCode, String) {
    expected(StatusCode::FORBIDDEN, "feature_disabled")
}

#[tokio::test]
async fn each_feature_set_is_advertised_and_granted_exactly() {
    for (camera, screen_share) in [(false, false), (true, false), (false, true), (true, true)] {
        let server = Server::with_features(Some(&unreachable()), voice(camera, screen_share));
        let mut features = vec![MediaFeature::Voice];
        let mut sources = vec![MediaSource::Microphone];
        if camera {
            features.push(MediaFeature::Camera);
            sources.push(MediaSource::Camera);
        }
        if screen_share {
            features.push(MediaFeature::ScreenShare);
            sources.extend([MediaSource::ScreenShare, MediaSource::ScreenShareAudio]);
        }
        let media = discovery(&server).await.media.expect("voice is offered");
        assert_eq!(media.features, Some(features));
        let admin = server.new_member().role(Role::Admin).create().await;
        let channel = server.new_channel(&admin).voice().create().await;
        let (_, body) = server.voice_token(&admin, channel.id).await;
        let token: VoiceToken = serde_json::from_value(body).unwrap();
        assert_eq!(
            token.sources, sources,
            "camera {camera}, screen {screen_share}"
        );
        let claims: Value =
            jwt::verify(&token.token, credentials("server").secret.expose()).unwrap();
        let granted = claims["video"]["canPublishSources"]
            .as_array()
            .unwrap()
            .len();
        assert_eq!(granted, sources.len());
    }
}

#[tokio::test]
async fn a_chat_only_server_offers_no_media_even_with_livekit_configured() {
    let server = Server::with_features(Some(&unreachable()), MediaConfig::default());
    let address = listen(&server).await;
    assert_eq!(discovery(&server).await.media, None);
    assert_eq!(
        get(&server, "/rtc/v1/validate").await.0,
        StatusCode::NOT_FOUND
    );
    let joined = event("EV_1", "participant_joined", &server.room(1), "1", "PA_1");
    let hook = server.webhook(&credentials("server"), &joined).await;
    assert_eq!(hook, StatusCode::NOT_FOUND);
    let admin = server.new_member().role(Role::Admin).create().await;
    let body = json!({ "name": "Sala", "kind": "voice" });
    let created = server.act(&admin, Method::POST, "/channels", body).await;
    assert_eq!(error(created), disabled());
    let (_socket, ready) = connect(address, &admin, Value::Null).await;
    assert!(ready.get("voice").is_none(), "{ready}");
}

#[tokio::test]
async fn voice_channels_stay_but_refuse_joins_while_voice_is_off() {
    let server = Server::with_media(Some(&unreachable()));
    let admin = server.new_member().role(Role::Admin).create().await;
    let channel = server.new_channel(&admin).voice().create().await;
    // The host turns voice off and restarts on the same data.
    let chat_only = server.restarted(Some(&unreachable()), MediaConfig::default());
    let (_, channels) = chat_only
        .act(&admin, Method::GET, "/channels", Value::Null)
        .await;
    assert_eq!(channels[2]["kind"], "voice", "{channels}");
    assert_eq!(
        error(chat_only.voice_token(&admin, channel.id).await),
        disabled()
    );
    let path = format!("/channels/{}", channel.id);
    let renamed = chat_only
        .act(&admin, Method::PATCH, &path, json!({ "name": "Old" }))
        .await;
    assert_eq!(renamed.0, StatusCode::OK);
    let deleted = chat_only
        .act(&admin, Method::DELETE, &path, Value::Null)
        .await;
    assert_eq!(deleted.0, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn watch_links_are_advertised_only_when_the_host_turns_them_on() {
    let off = Server::with_features(Some(&unreachable()), voice(true, true));
    let listed = discovery(&off).await.media.unwrap().features.unwrap();
    assert!(!listed.contains(&MediaFeature::WatchLinks), "{listed:?}");
    let on = MediaConfig {
        watch_links: true,
        ..voice(true, true)
    };
    let on = Server::with_features(Some(&unreachable()), on);
    let listed = discovery(&on).await.media.unwrap().features.unwrap();
    assert!(listed.contains(&MediaFeature::WatchLinks), "{listed:?}");
}
