//! Profiles (ADR 0011) over the blob store (ADR 0010): showing a picture,
//! changing nickname and picture, and what every member hears. Uploads have
//! their own tests (`avatars.rs`).

use axum::http::{Method, StatusCode};
use image::ImageFormat;
use partycast_protocol::Role;
use serde_json::{Value, json};
use tower::ServiceExt;

use crate::common;

use common::avatars::{blob_path, get_avatar, upload, uploaded};
use common::images::picture;
use common::realtime::{connect, listen, next, quiet};
use common::{Client, Server, error, expected};

#[tokio::test]
async fn a_profile_change_reaches_every_member() {
    let server = Server::new();
    let address = listen(&server).await;
    let ana = server.new_member().nickname("Ana").create().await;
    let bruno = server.new_member().create().await;
    let (mut watcher, _) = connect(address, &bruno, Value::Null).await;
    let (_, uploaded) = upload(&server, &ana, picture(64, 64, ImageFormat::Png)).await;
    let digest = uploaded["avatar"].as_str().unwrap().to_owned();

    let change = json!({ "nickname": "  Ana Clara ", "avatar": digest });
    let (status, member) = server.act(&ana, Method::PATCH, "/me", change).await;
    assert_eq!(status, StatusCode::OK, "{member}");
    assert_eq!(member["nickname"], "Ana Clara");
    assert_eq!(member["avatar"], digest.as_str());
    let frame = next(&mut watcher).await;
    assert_eq!(frame["type"], "memberUpdated");
    assert_eq!(frame["member"], member);
    let (_, members) = server
        .act(&bruno, Method::GET, "/members", Value::Null)
        .await;
    let listed = members
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == ana.id);
    assert_eq!(listed, Some(&member));

    let (status, member) = server
        .act(&ana, Method::DELETE, "/me/avatar", Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(member.get("avatar").is_none(), "{member}");
    assert_eq!(next(&mut watcher).await["member"], member);
}

#[tokio::test]
async fn a_profile_change_must_be_valid() {
    let server = Server::new();
    let ana = server.new_member().nickname("Ana").create().await;
    let cases = [
        (json!({ "nickname": "" }), "invalid_nickname"),
        (json!({ "nickname": "a".repeat(33) }), "invalid_nickname"),
        (json!({ "avatar": "not a digest" }), "bad_request"),
        (json!({ "avatar": null }), "bad_request"),
    ];
    for (change, code) in cases {
        let response = server.act(&ana, Method::PATCH, "/me", change).await;
        assert_eq!(error(response), expected(StatusCode::BAD_REQUEST, code));
    }
    let unknown = json!({ "avatar": "0".repeat(64) });
    let response = server.act(&ana, Method::PATCH, "/me", unknown).await;
    assert_eq!(
        error(response),
        expected(StatusCode::NOT_FOUND, "not_found")
    );
    let (_, me) = server.act(&ana, Method::GET, "/me", Value::Null).await;
    assert_eq!(me["nickname"], "Ana");
    // Nothing to change is a valid change.
    let (status, unchanged) = server.act(&ana, Method::PATCH, "/me", json!({})).await;
    assert_eq!((status, unchanged), (StatusCode::OK, me));
}

#[tokio::test]
async fn pictures_travel_with_an_export() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let (_, uploaded) = upload(&server, &ana, picture(64, 64, ImageFormat::Png)).await;
    let digest = uploaded["avatar"].as_str().unwrap().to_owned();
    server
        .act(&ana, Method::PATCH, "/me", json!({ "avatar": digest }))
        .await;
    let work = tempfile::tempdir().unwrap();
    let file = work.path().join("export.tar.zst.age");
    let passphrase = common::archive::passphrase();
    partycast_server::archive::export(server.dir.path(), &file, &passphrase).unwrap();
    let names: Vec<String> = common::archive::unpack(&file)
        .into_iter()
        .map(|(name, _)| name)
        .collect();
    let blob = format!("blobs/sha256/{}/{}/{digest}", &digest[..2], &digest[2..4]);
    assert!(names.contains(&blob), "{names:?}");

    let imported = work.path().join("imported");
    partycast_server::archive::import(&imported, &file, &passphrase, false).unwrap();
    // The imported server keeps the sessions too, so Ana's token still works.
    let restored = partycast_server::http::router(common::state(&imported, None));
    let response = restored
        .oneshot(get_avatar(Some(&ana), &digest, None))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn a_change_to_nothing_tells_no_one_and_a_rename_is_audited() {
    let server = Server::new();
    let address = listen(&server).await;
    let owner = server.member(Role::Owner, 1, "Ana").await;
    let bia = server.member(Role::Member, 2, "Bia").await;
    let (mut watcher, _) = connect(address, &owner, Value::Null).await;
    let same = json!({ "nickname": " Bia " });
    let (status, _) = server.act(&bia, Method::PATCH, "/me", same).await;
    assert_eq!(status, StatusCode::OK);
    quiet(&mut watcher, std::time::Duration::from_millis(200)).await;
    let renamed = json!({ "nickname": "Bia Lima" });
    server.act(&bia, Method::PATCH, "/me", renamed).await;
    assert_eq!(next(&mut watcher).await["member"]["nickname"], "Bia Lima");
    let (_, log) = server
        .act(&owner, Method::GET, "/audit-log", Value::Null)
        .await;
    let entry = &log.as_array().unwrap()[0];
    assert_eq!(entry["action"], "memberRenamed");
    assert_eq!(
        (&entry["actorId"], &entry["targetId"]),
        (&json!(bia.id), &json!(bia.id))
    );
    assert_eq!(entry["detail"], "Bia");
}

/// Shows the uploaded picture `digest` as `client`'s.
async fn show(server: &Server, client: &Client, digest: &str) {
    let (status, body) = server
        .act(client, Method::PATCH, "/me", json!({ "avatar": digest }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[tokio::test]
async fn a_replaced_picture_is_removed_once_no_member_shows_it() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let bia = server.new_member().create().await;
    let first = uploaded(&server, &ana, picture(32, 32, ImageFormat::Png)).await;
    show(&server, &ana, &first).await;
    show(&server, &bia, &first).await;
    let second = uploaded(&server, &ana, picture(48, 48, ImageFormat::Png)).await;
    show(&server, &ana, &second).await;
    // Bia still shows the first picture.
    assert!(blob_path(&server, &first).exists());
    server
        .act(&bia, Method::DELETE, "/me/avatar", Value::Null)
        .await;
    assert!(!blob_path(&server, &first).exists());
    let (status, _, _) = server
        .call_bytes(get_avatar(Some(&ana), &first, None))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let gone = json!({ "avatar": first });
    let response = server.act(&ana, Method::PATCH, "/me", gone).await;
    assert_eq!(
        error(response),
        expected(StatusCode::NOT_FOUND, "not_found")
    );
    server
        .act(&ana, Method::DELETE, "/me/avatar", Value::Null)
        .await;
    assert!(!blob_path(&server, &second).exists());
}
