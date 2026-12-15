//! What happens to attachments over time (ADR 0025, chat.md §10): deleting
//! their message or removing one, the limits and quota the host sets, the
//! sweep of what nobody sent, and archives that carry them.

use std::time::{Duration, SystemTime};

use axum::http::{Method, StatusCode};
use partycast_protocol::Role;
use partycast_server::archive;
use partycast_server::attachments::sweep;
use partycast_server::blobs::FsBlobStore;
use partycast_server::config::AttachmentsConfig;
use partycast_server::db::Database;
use serde_json::{Value, json};

use crate::common;

use common::archive::passphrase;
use common::attachments::{download, upload};
use common::avatars::blob_path;
use common::{Client, Server, error, expected};

const MIB: usize = 1024 * 1024;

/// One MiB a file, one file a message, two MiB in all.
const SMALL: AttachmentsConfig = AttachmentsConfig {
    max_file_size: 1,
    max_files_per_message: 1,
    quota: 2,
};

fn digest_of(bytes: &[u8]) -> String {
    use sha2::Digest;
    data_encoding::HEXLOWER.encode(&sha2::Sha256::digest(bytes))
}

async fn audit(server: &Server, admin: &Client) -> Value {
    let (_, entries) = server
        .act(admin, Method::GET, "/audit-log", Value::Null)
        .await;
    entries[0].clone()
}

#[tokio::test]
async fn deleting_a_message_deletes_its_files() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let bytes = b"a file to forget".to_vec();
    let file = server
        .new_attachment(&ana)
        .bytes(bytes.clone())
        .create()
        .await;
    let message = server
        .new_message(&ana)
        .attachments(&[file.id])
        .create()
        .await;
    assert!(blob_path(&server, &digest_of(&bytes)).exists());
    let path = format!("/messages/{}", message.id);
    let (status, _) = server.act(&ana, Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _, _) = download(&server, &ana, file.id, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(!blob_path(&server, &digest_of(&bytes)).exists());
}

#[tokio::test]
async fn shared_bytes_stay_while_another_message_uses_them() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let bytes = b"the same bytes twice".to_vec();
    let first = server
        .new_attachment(&ana)
        .bytes(bytes.clone())
        .create()
        .await;
    let second = server
        .new_attachment(&ana)
        .bytes(bytes.clone())
        .create()
        .await;
    let message = server
        .new_message(&ana)
        .attachments(&[first.id])
        .create()
        .await;
    server
        .new_message(&ana)
        .attachments(&[second.id])
        .create()
        .await;
    let path = format!("/messages/{}", message.id);
    let (status, _) = server.act(&ana, Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _, _) = download(&server, &ana, first.id, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "the deleted message's file");
    let (status, _, body) = download(&server, &ana, second.id, None).await;
    assert_eq!((status, body), (StatusCode::OK, bytes));
}

/// Removes attachment `id` as `client`.
async fn remove(server: &Server, client: &Client, id: u64) -> common::Response {
    let path = format!("/attachments/{id}");
    server.act(client, Method::DELETE, &path, Value::Null).await
}

/// Uploads `bytes` as `client`.
async fn uploaded(server: &Server, client: &Client, bytes: Vec<u8>) -> u64 {
    server.new_attachment(client).bytes(bytes).create().await.id
}

/// Sends the uploads `ids` as `client`, in the default channel.
async fn send(server: &Server, client: &Client, ids: &[u64]) {
    server.new_message(client).attachments(ids).create().await;
}

#[tokio::test]
async fn a_moderator_removing_someone_elses_file_is_audited() {
    let server = Server::new();
    let owner = server.new_member().role(Role::Owner).create().await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let ana = server.new_member().create().await;
    let bia = server.new_member().create().await;
    let one = uploaded(&server, &ana, b"one".to_vec()).await;
    let two = uploaded(&server, &ana, b"two".to_vec()).await;
    send(&server, &ana, &[one, two]).await;
    let refused = remove(&server, &bia, one).await;
    assert_eq!(error(refused), expected(StatusCode::FORBIDDEN, "forbidden"));
    let (status, _) = remove(&server, &moderator, one).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let entry = audit(&server, &owner).await;
    let detail = json!(ana.id.to_string());
    assert_eq!(entry["action"], "attachmentDeleted");
    assert_eq!(
        (&entry["targetId"], &entry["detail"]),
        (&json!(one), &detail)
    );
    let path = "/channels/1/messages";
    let (_, history) = server.act(&ana, Method::GET, path, Value::Null).await;
    let left = &history.as_array().unwrap().last().unwrap()["attachments"];
    assert_eq!(left[0]["id"], two);
    assert_eq!(left.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn removing_the_last_file_of_a_message_without_text_deletes_it() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let file = server.new_attachment(&ana).create().await;
    let message = server
        .new_message(&ana)
        .content("")
        .attachments(&[file.id])
        .create()
        .await;
    assert_eq!(
        remove(&server, &ana, file.id).await.0,
        StatusCode::NO_CONTENT
    );
    let path = format!("/messages/{}", message.id);
    let (status, _) = server
        .act(&ana, Method::PATCH, &path, json!({ "content": "x" }))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let pending = server.new_attachment(&ana).create().await;
    assert_eq!(
        remove(&server, &ana, pending.id).await.0,
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn the_host_sets_the_file_size() {
    let server = Server::with_attachments(SMALL);
    let ana = server.new_member().create().await;
    let (_, profile) = server.act(&ana, Method::GET, "/server", Value::Null).await;
    assert_eq!(
        profile["attachments"],
        json!({ "maxFileSize": MIB, "maxFilesPerMessage": 1 })
    );
    let response = upload(&server, &ana, 1, "big.bin", vec![1; MIB + 1]).await;
    assert_eq!(
        error(response),
        expected(StatusCode::PAYLOAD_TOO_LARGE, "file_too_large")
    );
}

#[tokio::test]
async fn the_host_sets_the_pending_count_and_the_quota() {
    let server = Server::with_attachments(SMALL);
    let ana = server.new_member().create().await;
    let first = uploaded(&server, &ana, vec![2; MIB]).await;
    // The same bytes again take no more room. Twice the per-message count
    // may wait to be sent, then no more.
    uploaded(&server, &ana, vec![2; MIB]).await;
    let response = upload(&server, &ana, 1, "late.bin", vec![4; 10]).await;
    let too_many = expected(StatusCode::CONFLICT, "too_many_uploads");
    assert_eq!(error(response), too_many);
    send(&server, &ana, &[first]).await;
    let half = uploaded(&server, &ana, vec![3; MIB / 2]).await;
    send(&server, &ana, &[half]).await;
    let response = upload(&server, &ana, 1, "full.bin", vec![5; MIB]).await;
    let full = expected(StatusCode::INSUFFICIENT_STORAGE, "storage_full");
    assert_eq!(error(response), full);
}

#[tokio::test]
async fn hosts_may_turn_uploads_off() {
    let off = AttachmentsConfig {
        max_file_size: 0,
        ..AttachmentsConfig::default()
    };
    let server = Server::with_attachments(off);
    let ana = server.new_member().create().await;
    let response = upload(&server, &ana, 1, "a.txt", b"hi".to_vec()).await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "feature_disabled")
    );
}

#[tokio::test]
async fn the_sweep_removes_uploads_nobody_sent_after_a_day() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let (kept, dropped) = (b"sent in time".to_vec(), b"never sent".to_vec());
    let sent = server
        .new_attachment(&ana)
        .bytes(kept.clone())
        .create()
        .await;
    server
        .new_message(&ana)
        .attachments(&[sent.id])
        .create()
        .await;
    let pending = server
        .new_attachment(&ana)
        .bytes(dropped.clone())
        .create()
        .await;
    let db = Database::open(server.dir.path()).unwrap();
    let store = FsBlobStore::in_data_dir(server.dir.path());
    let later = SystemTime::now() + sweep::PENDING_GRACE + Duration::from_secs(60);
    let swept = db
        .call(move |connection| sweep::sweep(connection, &store, later))
        .await
        .unwrap();
    assert_eq!((swept.pending, swept.records), (1, 1));
    assert!(!blob_path(&server, &digest_of(&dropped)).exists());
    assert!(blob_path(&server, &digest_of(&kept)).exists());
    let (status, _, _) = download(&server, &ana, pending.id, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn deleting_a_channel_deletes_its_files() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let channel = server.new_channel(&admin).create().await;
    let bytes = b"in a channel about to go".to_vec();
    let file = server
        .new_attachment(&admin)
        .channel(channel.id)
        .bytes(bytes.clone())
        .create()
        .await;
    server
        .new_message(&admin)
        .channel(channel.id)
        .attachments(&[file.id])
        .create()
        .await;
    let path = format!("/channels/{}", channel.id);
    server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert!(!blob_path(&server, &digest_of(&bytes)).exists());
}

#[tokio::test]
async fn an_archive_carries_attachments_to_a_new_machine() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let bytes = b"travels with the community".to_vec();
    let file = server
        .new_attachment(&ana)
        .name("notes.txt")
        .bytes(bytes.clone())
        .create()
        .await;
    server
        .new_message(&ana)
        .attachments(&[file.id])
        .create()
        .await;
    let work = tempfile::tempdir().unwrap();
    let path = work.path().join("backup.tar.zst.age");
    let manifest = archive::export(server.dir.path(), &path, &passphrase()).unwrap();
    let blob = format!(
        "blobs/sha256/{0}/{1}/{2}",
        &digest_of(&bytes)[..2],
        &digest_of(&bytes)[2..4],
        digest_of(&bytes)
    );
    assert!(manifest.file(&blob).is_some(), "the file is in the archive");
    let imported = work.path().join("imported");
    archive::import(&imported, &path, &passphrase(), false).unwrap();
    let moved = server.moved_to(&imported);
    let (status, _, body) = download(&moved, &ana, file.id, None).await;
    assert_eq!((status, body), (StatusCode::OK, bytes));
}
