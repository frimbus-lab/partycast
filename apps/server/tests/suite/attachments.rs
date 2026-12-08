//! Attachments (ADR 0025, chat.md §10): uploading a file, sending it with a
//! message, and serving it so that no upload can run script, to members who
//! may see it and nobody else.

use axum::http::header::{
    CONTENT_DISPOSITION, CONTENT_RANGE, CONTENT_SECURITY_POLICY, CONTENT_TYPE, ETAG,
    X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{Method, StatusCode};
use image::ImageFormat;
use partycast_protocol::{Attachment, Message, Role};
use serde_json::{Value, json};

use crate::common;

use common::attachments::{download, upload, upload_request};
use common::images::{picture, png_claiming};
use common::{Client, Server, error, expected};

/// Channel 2 is `welcome` on a new server, and channel 1 `general`.
const WELCOME: u64 = 2;
const GENERAL: u64 = 1;

fn not_found() -> (StatusCode, String) {
    expected(StatusCode::NOT_FOUND, "not_found")
}

/// Uploads `bytes` as `name` to `channel` and sends it in a message.
async fn sent(server: &Server, author: &Client, channel: u64, file: (&str, Vec<u8>)) -> Attachment {
    let (name, bytes) = file;
    let attachment = server
        .new_attachment(author)
        .channel(channel)
        .name(name)
        .bytes(bytes)
        .create()
        .await;
    let message = server
        .new_message(author)
        .channel(channel)
        .attachments(&[attachment.id]);
    message.create().await;
    attachment
}

/// Sends `body` as a message to the default channel.
async fn send(server: &Server, author: &Client, body: Value) -> common::Response {
    server
        .act(author, Method::POST, "/channels/1/messages", body)
        .await
}

#[tokio::test]
async fn a_file_sent_with_a_message_reaches_other_members() {
    let server = Server::new();
    let (ana, bia) = (
        server.new_member().create().await,
        server.new_member().create().await,
    );
    let bytes = b"%PDF-1.7\nnot really a pdf".to_vec();
    let file = server
        .new_attachment(&ana)
        .name("plan.pdf")
        .bytes(bytes.clone())
        .create()
        .await;
    assert_eq!(
        (file.media_type.as_str(), file.size),
        ("application/pdf", bytes.len() as u64)
    );
    let message = server
        .new_message(&ana)
        .content("")
        .attachments(&[file.id])
        .create()
        .await;
    assert_eq!(message.attachments, std::slice::from_ref(&file));
    let (_, history) = server
        .act(&bia, Method::GET, "/channels/1/messages", Value::Null)
        .await;
    let history: Vec<Message> = serde_json::from_value(history).unwrap();
    assert_eq!(history.last().unwrap().attachments, [file]);
}

#[tokio::test]
async fn a_file_is_served_as_a_download_that_cannot_run() {
    let server = Server::new();
    let (ana, bia) = (
        server.new_member().create().await,
        server.new_member().create().await,
    );
    let bytes = b"%PDF-1.7\nnot really a pdf".to_vec();
    let file = sent(&server, &ana, GENERAL, ("plan.pdf", bytes.clone())).await;
    let (status, headers, body) = download(&server, &bia, file.id, None).await;
    assert_eq!((status, body), (StatusCode::OK, bytes));
    assert_eq!(headers[CONTENT_TYPE], "application/pdf");
    let disposition = "attachment; filename=\"plan.pdf\"; filename*=UTF-8''plan.pdf";
    assert_eq!(headers[CONTENT_DISPOSITION], disposition);
    assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
    let policy = headers[CONTENT_SECURITY_POLICY].to_str().unwrap();
    assert!(policy.contains("default-src 'none'") && policy.contains("sandbox"));
    assert_eq!(headers[ETAG].to_str().unwrap().len(), 66);
}

#[tokio::test]
async fn sized_images_are_inline_and_ranges_are_served() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let png = picture(40, 30, ImageFormat::Png);
    let file = sent(&server, &ana, GENERAL, ("photo.png", png.clone())).await;
    assert_eq!((file.width, file.height), (Some(40), Some(30)));
    let (_, headers, _) = download(&server, &ana, file.id, None).await;
    assert_eq!(
        (&headers[CONTENT_TYPE], &headers[CONTENT_DISPOSITION]),
        (&"image/png".parse().unwrap(), &"inline".parse().unwrap())
    );
    let (status, headers, part) = download(&server, &ana, file.id, Some("bytes=0-7")).await;
    assert_eq!(
        (status, part.as_slice()),
        (StatusCode::PARTIAL_CONTENT, &png[..8])
    );
    assert_eq!(headers[CONTENT_RANGE], format!("bytes 0-7/{}", png.len()));
    let (status, _, _) = download(&server, &ana, file.id, Some("bytes=99999-")).await;
    assert_eq!(status, StatusCode::RANGE_NOT_SATISFIABLE);
}

/// Uploads that lie about their type, or are images too large to show: the
/// name, the declared type, the bytes and the type the server must find.
fn hostile() -> [(&'static str, &'static str, Vec<u8>, &'static str); 3] {
    let markup = "application/octet-stream";
    [
        (
            "cat.png",
            "image/png",
            b"<html><script>alert(1)</script>".to_vec(),
            markup,
        ),
        (
            "logo.svg",
            "image/svg+xml",
            b"<svg onload='alert(1)'/>".to_vec(),
            markup,
        ),
        (
            "huge.png",
            "image/png",
            png_claiming(100_000, 100_000, 8),
            "image/png",
        ),
    ]
}

#[tokio::test]
async fn hostile_files_are_never_inline_or_markup() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    for (name, declared, bytes, found) in hostile() {
        let request = upload_request(&ana, GENERAL, name, declared, bytes.into());
        let (status, _, body) = server.call_bytes(request).await;
        let file: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(
            (status, file["mediaType"].as_str().unwrap()),
            (StatusCode::CREATED, found)
        );
        assert!(file.get("width").is_none(), "{name} has no size");
        let (_, headers, _) = download(&server, &ana, file["id"].as_u64().unwrap(), None).await;
        assert_eq!(headers[CONTENT_TYPE], "application/octet-stream", "{name}");
        let disposition = headers[CONTENT_DISPOSITION].to_str().unwrap();
        assert!(
            disposition.starts_with("attachment;"),
            "{name}: {disposition}"
        );
    }
}

#[tokio::test]
async fn names_lose_their_paths_and_hidden_characters() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    for (name, kept) in [
        ("../../etc/passwd", "passwd"),
        ("..\\..\\boot.ini", "boot.ini"),
        ("report\u{202e}fdp.exe", "reportfdp.exe"),
        ("", "file"),
    ] {
        let file = server.new_attachment(&ana).name(name).create().await;
        assert_eq!(file.name, kept);
    }
}

#[tokio::test]
async fn new_members_get_only_the_welcome_channels_files() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let newcomer = server.new_member().role(Role::NewMember).create().await;
    let general = sent(&server, &ana, GENERAL, ("a.txt", b"a".to_vec())).await;
    let welcome = sent(&server, &ana, WELCOME, ("b.txt", b"b".to_vec())).await;
    let (status, _, _) = download(&server, &newcomer, welcome.id, None).await;
    assert_eq!(status, StatusCode::OK);
    for hidden in [general.id, 999_999] {
        let (status, _, body) = download(&server, &newcomer, hidden, None).await;
        let body = serde_json::from_slice(&body).unwrap();
        assert_eq!(error((status, body)), not_found(), "{hidden}");
    }
    let (status, body) = upload(&server, &newcomer, GENERAL, "a.txt", b"hi".to_vec()).await;
    assert_eq!(error((status, body)), not_found());
}

#[tokio::test]
async fn a_pending_upload_is_its_uploaders_alone() {
    let server = Server::new();
    let (ana, bia) = (
        server.new_member().create().await,
        server.new_member().create().await,
    );
    let pending = server.new_attachment(&ana).create().await;
    let (status, _, _) = download(&server, &ana, pending.id, None).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = download(&server, &bia, pending.id, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn another_servers_attachment_is_not_found() {
    let (first, second) = (Server::new(), Server::new());
    let ana = first.new_member().create().await;
    let bia = second.new_member().create().await;
    let file = sent(&first, &ana, GENERAL, ("a.txt", b"a".to_vec())).await;
    let (status, _, _) = download(&second, &bia, file.id, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Bia's token means nothing on the first server.
    let (status, _, _) = download(&first, &bia, file.id, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_message_takes_only_its_authors_pending_uploads_to_its_channel() {
    let server = Server::new();
    let (ana, bia) = (
        server.new_member().create().await,
        server.new_member().create().await,
    );
    let theirs = server.new_attachment(&bia).create().await;
    let elsewhere = server.new_attachment(&ana).channel(WELCOME).create().await;
    let mine = server.new_attachment(&ana).create().await;
    let invalid = expected(StatusCode::BAD_REQUEST, "invalid_attachment");
    let lists = [
        vec![theirs.id],
        vec![elsewhere.id],
        vec![mine.id, mine.id],
        vec![404],
        (1..=11).collect(),
    ];
    for files in lists {
        let response = send(
            &server,
            &ana,
            json!({ "content": "", "attachments": files }),
        )
        .await;
        assert_eq!(error(response), invalid, "{files:?}");
    }
}

#[tokio::test]
async fn an_upload_is_sent_once() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let mine = server.new_attachment(&ana).create().await;
    let body = json!({ "content": "", "attachments": [mine.id] });
    let (status, _) = send(&server, &ana, body.clone()).await;
    assert_eq!(status, StatusCode::CREATED);
    let again = send(&server, &ana, body).await;
    assert_eq!(
        error(again),
        expected(StatusCode::BAD_REQUEST, "invalid_attachment")
    );
    let blank = send(&server, &ana, json!({ "content": "" })).await;
    assert_eq!(
        error(blank),
        expected(StatusCode::BAD_REQUEST, "invalid_message")
    );
}

#[tokio::test]
async fn a_message_with_files_may_be_edited_to_no_text() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let file = server.new_attachment(&ana).create().await;
    let with = server
        .new_message(&ana)
        .attachments(&[file.id])
        .create()
        .await;
    let without = server.new_message(&ana).create().await;
    let empty = json!({ "content": "" });
    let path = |id: u64| format!("/messages/{id}");
    let (status, edited) = server
        .act(&ana, Method::PATCH, &path(with.id), empty.clone())
        .await;
    assert_eq!((status, &edited["content"]), (StatusCode::OK, &json!("")));
    assert_eq!(edited["attachments"][0]["id"], file.id);
    let refused = server
        .act(&ana, Method::PATCH, &path(without.id), empty)
        .await;
    assert_eq!(
        error(refused),
        expected(StatusCode::BAD_REQUEST, "invalid_message")
    );
}

#[tokio::test]
async fn names_longer_than_documented_are_refused() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let long = "a".repeat(1025);
    let response = upload(&server, &ana, GENERAL, &long, b"hi".to_vec()).await;
    assert_eq!(
        error(response),
        expected(StatusCode::BAD_REQUEST, "bad_request")
    );
    let kept = server
        .new_attachment(&ana)
        .name(&"b".repeat(1024))
        .create()
        .await;
    assert_eq!(kept.name.chars().count(), 128);
}
