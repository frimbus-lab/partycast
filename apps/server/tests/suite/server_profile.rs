//! The server's icon (ADR 0023): admins set and remove it with a picture
//! from the avatar pipeline, and every member hears the change. A new server
//! has `welcome`, channel 2, as its welcome channel (ADR 0024).

use axum::http::{Method, StatusCode};
use image::ImageFormat;
use partycast_protocol::Role;
use serde_json::{Value, json};

use crate::common;

use common::avatars::{blob_path, uploaded};
use common::images::picture;
use common::realtime::{connect, listen, next_event};
use common::{Client, Server, error, expected, profile as with_limits};

async fn patch(server: &Server, client: &Client, body: Value) -> (StatusCode, Value) {
    server.act(client, Method::PATCH, "/server", body).await
}

#[tokio::test]
async fn an_admin_sets_the_icon_and_everyone_hears_it() {
    let server = Server::new();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let member = server.new_member().create().await;
    let (mut watcher, _) = connect(address, &member, Value::Null).await;
    let (_, empty) = server
        .act(&member, Method::GET, "/server", Value::Null)
        .await;
    assert_eq!(empty, with_limits(json!({ "welcomeChannelId": 2 })));
    let icon = uploaded(&server, &admin, picture(80, 60, ImageFormat::Png)).await;
    let (status, profile) = patch(&server, &admin, json!({ "icon": icon })).await;
    assert_eq!(
        (status, &profile),
        (
            StatusCode::OK,
            &with_limits(json!({ "icon": icon, "welcomeChannelId": 2 }))
        )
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
}

#[tokio::test]
async fn removing_the_icon_deletes_it_and_tells_everyone() {
    let server = Server::new();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let icon = uploaded(&server, &admin, picture(32, 32, ImageFormat::Png)).await;
    patch(&server, &admin, json!({ "icon": icon })).await;
    let (mut watcher, _) = connect(address, &admin, Value::Null).await;
    // Setting the same icon again changes nothing and tells nobody.
    let (status, _) = patch(&server, &admin, json!({ "icon": icon })).await;
    assert_eq!(status, StatusCode::OK);
    let (status, removed) = server
        .act(&admin, Method::DELETE, "/server/icon", Value::Null)
        .await;
    assert_eq!(
        (status, &removed),
        (
            StatusCode::OK,
            &with_limits(json!({ "welcomeChannelId": 2 }))
        )
    );
    let frame = next_event(&mut watcher).await;
    assert_eq!(
        (&frame["type"], &frame["server"]),
        (
            &json!("serverUpdated"),
            &with_limits(json!({ "welcomeChannelId": 2 }))
        )
    );
    assert!(
        !blob_path(&server, &icon).exists(),
        "an icon nothing shows is deleted"
    );
}

#[tokio::test]
async fn only_admins_change_the_icon() {
    let server = Server::new();
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let icon = uploaded(&server, &moderator, picture(32, 32, ImageFormat::Png)).await;
    let forbidden = expected(StatusCode::FORBIDDEN, "forbidden");
    let response = patch(&server, &moderator, json!({ "icon": icon })).await;
    assert_eq!(error(response), forbidden);
    let response = server
        .act(&moderator, Method::DELETE, "/server/icon", Value::Null)
        .await;
    assert_eq!(error(response), forbidden);
}

#[tokio::test]
async fn the_icon_must_be_a_stored_picture() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    for body in [json!({ "icon": null }), json!({ "icon": "x" })] {
        let response = patch(&server, &admin, body).await;
        assert_eq!(
            error(response),
            expected(StatusCode::BAD_REQUEST, "bad_request")
        );
    }
    let response = patch(&server, &admin, json!({ "icon": "0".repeat(64) })).await;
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
