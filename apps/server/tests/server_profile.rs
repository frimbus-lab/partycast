//! The server's icon (ADR 0022): admins set and remove it with a picture
//! from the avatar pipeline, and every member hears the change.

use axum::http::{Method, StatusCode};
use image::ImageFormat;
use partycast_protocol::Role;
use serde_json::{Value, json};

mod common;

use common::avatars::{blob_path, uploaded};
use common::images::picture;
use common::realtime::{connect, listen, next_event};
use common::{Server, error, expected};

#[tokio::test]
async fn an_admin_sets_and_removes_the_icon_and_everyone_hears_it() {
    let server = Server::new();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let member = server.new_member().create().await;
    let (mut watcher, _) = connect(address, &member, Value::Null).await;
    let (_, empty) = server
        .act(&member, Method::GET, "/server", Value::Null)
        .await;
    assert_eq!(empty, json!({}));

    let icon = uploaded(&server, &admin, picture(80, 60, ImageFormat::Png)).await;
    let set = json!({ "icon": icon });
    let (status, profile) = server
        .act(&admin, Method::PATCH, "/server", set.clone())
        .await;
    assert_eq!(
        (status, &profile),
        (StatusCode::OK, &json!({ "icon": icon }))
    );
    let frame = next_event(&mut watcher).await;
    assert_eq!(
        (&frame["type"], &frame["server"]),
        (&json!("serverUpdated"), &profile)
    );
    let (_, read) = server
        .act(&member, Method::GET, "/server", Value::Null)
        .await;
    assert_eq!(read, profile);
    // Setting the same icon again changes nothing and tells nobody.
    let (status, _) = server.act(&admin, Method::PATCH, "/server", set).await;
    assert_eq!(status, StatusCode::OK);

    let (status, removed) = server
        .act(&admin, Method::DELETE, "/server/icon", Value::Null)
        .await;
    assert_eq!((status, &removed), (StatusCode::OK, &json!({})));
    assert_eq!(next_event(&mut watcher).await["server"], json!({}));
    assert!(
        !blob_path(&server, &icon).exists(),
        "an icon nothing shows is deleted"
    );
}

#[tokio::test]
async fn only_admins_change_the_icon_and_only_to_a_stored_picture() {
    let server = Server::new();
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let icon = uploaded(&server, &moderator, picture(32, 32, ImageFormat::Png)).await;
    let response = server
        .act(
            &moderator,
            Method::PATCH,
            "/server",
            json!({ "icon": icon }),
        )
        .await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "forbidden")
    );
    let response = server
        .act(&moderator, Method::DELETE, "/server/icon", Value::Null)
        .await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "forbidden")
    );
    for (body, code) in [
        (json!({ "icon": null }), "bad_request"),
        (json!({ "icon": "x" }), "bad_request"),
    ] {
        let response = server.act(&admin, Method::PATCH, "/server", body).await;
        assert_eq!(error(response), expected(StatusCode::BAD_REQUEST, code));
    }
    let unknown = json!({ "icon": "0".repeat(64) });
    let response = server.act(&admin, Method::PATCH, "/server", unknown).await;
    assert_eq!(
        error(response),
        expected(StatusCode::NOT_FOUND, "not_found")
    );
}

#[tokio::test]
async fn the_icon_is_shown_so_it_survives_its_uploader_changing_their_picture() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let icon = uploaded(&server, &admin, picture(40, 40, ImageFormat::Png)).await;
    server
        .act(&admin, Method::PATCH, "/server", json!({ "icon": icon }))
        .await;
    // The same picture as the admin's own, then replaced: the icon still shows it.
    server
        .act(&admin, Method::PATCH, "/me", json!({ "avatar": icon }))
        .await;
    let (status, _) = server
        .act(&admin, Method::DELETE, "/me/avatar", Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(blob_path(&server, &icon).exists());
    let kicker = server.new_member().role(Role::Owner).create().await;
    let path = format!("/members/{}", admin.id);
    server
        .act(&kicker, Method::DELETE, &path, Value::Null)
        .await;
    assert!(
        blob_path(&server, &icon).exists(),
        "removing its uploader keeps the icon"
    );
}
