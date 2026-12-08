//! Export and import (ADR 0010, `docs/spec/data.md`): the round trip, and
//! every way an import must refuse an archive without touching the data.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use partycast_protocol::Role;
use partycast_server::archive::{self, Manifest};
use partycast_server::db::{self, Database};
use proptest::prelude::*;
use rusqlite::Connection;

use crate::common;

use common::Server;
use common::archive::{
    Member, add_blob, entries, manifest, member, pack, passphrase, rewrite_manifest, unpack,
};

/// A community built through the API: members, channels and messages.
async fn community(members: usize, channels: usize, messages: usize) -> Server {
    let server = Server::new();
    let owner = server.new_member().role(Role::Owner).create().await;
    let mut authors = vec![owner];
    for _ in 1..members {
        authors.push(server.new_member().create().await);
    }
    let mut channel_ids = vec![1];
    for _ in 0..channels {
        channel_ids.push(server.new_channel(&authors[0]).create().await.id);
    }
    for index in 0..messages {
        let author = &authors[index % authors.len()];
        let channel = channel_ids[index % channel_ids.len()];
        server.new_message(author).channel(channel).create().await;
    }
    server
}

fn export(data_dir: &Path, file: &Path) -> Manifest {
    archive::export(data_dir, file, &passphrase()).unwrap()
}

/// A manifest without its creation time, which differs between exports.
fn timeless(manifest: Manifest) -> Manifest {
    Manifest {
        created_at: 0,
        ..manifest
    }
}

async fn round_trip(members: usize, channels: usize, messages: usize, blob: Vec<u8>) {
    let server = community(members, channels, messages).await;
    let blob_path = add_blob(server.dir.path(), &blob);
    let work = tempfile::tempdir().unwrap();
    let first = export(server.dir.path(), &work.path().join("first.tar.zst.age"));
    let imported = work.path().join("imported");
    let restored = archive::import(
        &imported,
        &work.path().join("first.tar.zst.age"),
        &passphrase(),
        false,
    );
    assert_eq!(restored.unwrap(), first);
    let second = export(&imported, &work.path().join("second.tar.zst.age"));
    assert!(first.file(&blob_path).is_some());
    assert_eq!(first.records["members"], members as u64);
    assert_eq!(timeless(second), timeless(first));
    #[cfg(unix)]
    common::archive::assert_owner_only(&imported);
    // The imported directory serves as the same server.
    let state = common::state(&imported, None);
    assert_eq!(state.fingerprint(), server.state.fingerprint());
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 6, ..ProptestConfig::default() })]

    /// Exporting an imported archive yields the same manifest.
    #[test]
    fn export_import_export_keeps_the_manifest(
        members in 1..4_usize,
        channels in 0..3_usize,
        messages in 0..10_usize,
        blob in proptest::collection::vec(any::<u8>(), 0..2048),
    ) {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(round_trip(members, channels, messages, blob));
    }
}

/// A server's archive, unpacked, and where to write modified copies.
struct Fixture {
    server: Server,
    work: tempfile::TempDir,
    members: Vec<Member>,
}

impl Fixture {
    async fn new() -> Self {
        let server = community(2, 1, 3).await;
        let work = tempfile::tempdir().unwrap();
        let file = work.path().join("original.tar.zst.age");
        export(server.dir.path(), &file);
        let members = unpack(&file);
        Self {
            server,
            work,
            members,
        }
    }

    fn original(&self) -> PathBuf {
        self.work.path().join("original.tar.zst.age")
    }

    /// Writes `members` as an archive and imports it into a new directory.
    fn import(&self, members: &[Member]) -> (PathBuf, anyhow::Result<Manifest>) {
        let file = self.work.path().join("modified.tar.zst.age");
        pack(&file, members);
        let target = self.work.path().join("target");
        let result = archive::import(&target, &file, &passphrase(), false);
        (target, result)
    }
}

/// The import failed with a message containing `expected`, and left the
/// target directory with nothing but the import's lock file.
fn assert_refused(target: &Path, result: anyhow::Result<Manifest>, expected: &str) {
    let error = format!("{:#}", result.expect_err("the import must fail"));
    assert!(error.contains(expected), "{error}");
    assert_eq!(
        entries(target),
        [".partycast.lock"],
        "nothing may be written"
    );
}

#[tokio::test]
async fn a_repacked_archive_imports_the_same() {
    let fixture = Fixture::new().await;
    let (target, result) = fixture.import(&fixture.members);
    result.unwrap();
    assert!(target.join("partycast.db").exists());
}

#[tokio::test]
async fn a_modified_member_is_refused_before_anything_is_written() {
    let fixture = Fixture::new().await;
    for path in ["partycast.db", "keys/server.key"] {
        let mut members = fixture.members.clone();
        let data = member(&mut members, path);
        let middle = data.len() / 2;
        data[middle] ^= 0x01;
        let (target, result) = fixture.import(&members);
        assert_refused(&target, result, "does not match the digest");
    }
}

#[tokio::test]
async fn missing_extra_and_misnamed_members_are_refused() {
    let fixture = Fixture::new().await;
    let mut missing = fixture.members.clone();
    missing.retain(|(name, _)| name != "keys/server.key");
    let mut extra = fixture.members.clone();
    extra.push(("keys/stray.key".into(), vec![1; 32]));
    let mut first = fixture.members.clone();
    first.swap(0, 1);
    for (members, expected) in [
        (missing, "lacks `keys/server.key`"),
        (extra, "does not list"),
        (first, "does not start with manifest.json"),
    ] {
        let (target, result) = fixture.import(&members);
        assert_refused(&target, result, expected);
    }
}

#[tokio::test]
async fn a_wrong_passphrase_or_damaged_file_is_refused() {
    let fixture = Fixture::new().await;
    let target = fixture.work.path().join("target");
    let wrong = archive::Passphrase::new("wrong-throwaway".into()).unwrap();
    let result = archive::import(&target, &fixture.original(), &wrong, false);
    assert_refused(&target, result, "passphrase is wrong");
    let mut bytes = std::fs::read(fixture.original()).unwrap();
    let last = bytes.len() - 10;
    bytes[last] ^= 0x80;
    let damaged = fixture.work.path().join("damaged.tar.zst.age");
    std::fs::write(&damaged, bytes).unwrap();
    let result = archive::import(&target, &damaged, &passphrase(), false);
    assert_refused(&target, result, "damaged");
}

/// Sets `PRAGMA user_version` of a database held in memory as bytes.
fn with_user_version(database: &[u8], version: u32) -> Vec<u8> {
    let file = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(file.path(), database).unwrap();
    let connection = Connection::open(file.path()).unwrap();
    connection
        .pragma_update(None, "user_version", version)
        .unwrap();
    connection.close().unwrap();
    std::fs::read(file.path()).unwrap()
}

#[tokio::test]
async fn a_newer_schema_is_refused() {
    let fixture = Fixture::new().await;
    let newer = db::schema_version() + 1;
    let mut members = fixture.members.clone();
    let database = member(&mut members, "partycast.db");
    *database = with_user_version(database, newer);
    let mut changed = manifest(&members);
    changed["schemaVersion"] = newer.into();
    rewrite_manifest(&mut members, changed);
    let (target, result) = fixture.import(&members);
    assert_refused(&target, result, "newer than this server supports");
}

/// A database as the first three migrations left it, before message flags.
fn version_3_database() -> Vec<u8> {
    let file = tempfile::NamedTempFile::new().unwrap();
    let connection = Connection::open(file.path()).unwrap();
    for migration in [
        include_str!("../../src/migrations/0001_members.sql"),
        include_str!("../../src/migrations/0002_chat.sql"),
        include_str!("../../src/migrations/0003_audit.sql"),
    ] {
        connection.execute_batch(migration).unwrap();
    }
    connection
        .execute_batch(
            "INSERT INTO members (nickname, role, joined_at) VALUES ('Ana', 'owner', 1);
             INSERT INTO messages (channel_id, author_id, content, created_at) VALUES (1, 1, 'oi', 2);
             PRAGMA user_version = 3;",
        )
        .unwrap();
    connection.close().unwrap();
    std::fs::read(file.path()).unwrap()
}

#[tokio::test]
async fn an_older_schema_is_migrated_forward() {
    let fixture = Fixture::new().await;
    let mut members = fixture.members.clone();
    *member(&mut members, "partycast.db") = version_3_database();
    let mut changed = manifest(&members);
    changed["schemaVersion"] = 3.into();
    rewrite_manifest(&mut members, changed);
    let (target, result) = fixture.import(&members);
    assert_eq!(result.unwrap().schema_version, 3);
    let connection = Connection::open(target.join("partycast.db")).unwrap();
    let version: u32 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap();
    assert_eq!(version, db::schema_version());
    let silent: i64 = connection
        .query_row(
            "SELECT silent FROM messages WHERE content = 'oi'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(silent, 0);
}

#[tokio::test]
async fn existing_data_needs_replace() {
    let fixture = Fixture::new().await;
    let other = Server::new();
    let target = other.dir.path().to_path_buf();
    let fingerprint = other.state.fingerprint().to_owned();
    std::fs::create_dir(target.join("backups")).unwrap();
    std::fs::write(target.join("backups/keep.txt"), "kept").unwrap();
    drop(other.state);
    let refused = archive::import(&target, &fixture.original(), &passphrase(), false);
    assert!(format!("{:#}", refused.unwrap_err()).contains("--replace"));
    let key = std::fs::read(target.join("keys/server.key")).unwrap();
    assert_eq!(key.len(), 32, "the refused import left the key alone");
    let imported = archive::import(&target, &fixture.original(), &passphrase(), true).unwrap();
    assert_ne!(imported.fingerprint, fingerprint);
    assert_eq!(imported.fingerprint, fixture.server.state.fingerprint());
    assert_eq!(
        entries(&target),
        [".partycast.lock", "backups", "keys", "partycast.db"],
        "staging and replaced data are gone; other entries stay"
    );
    assert_eq!(
        std::fs::read_to_string(target.join("backups/keep.txt")).unwrap(),
        "kept"
    );
}

#[tokio::test]
async fn import_refuses_a_directory_a_server_is_using() {
    let fixture = Fixture::new().await;
    let running = Server::new();
    let target = running.dir.path();
    let before = std::fs::read(target.join("keys/server.key")).unwrap();
    let result = archive::import(target, &fixture.original(), &passphrase(), true);
    let error = format!("{:#}", result.unwrap_err());
    assert!(error.contains("stop the server"), "{error}");
    assert_eq!(
        std::fs::read(target.join("keys/server.key")).unwrap(),
        before
    );
    assert_eq!(
        entries(target),
        [
            ".partycast.lock",
            "keys",
            "partycast.db",
            "partycast.db-shm",
            "partycast.db-wal"
        ]
    );
}

#[tokio::test]
async fn export_refuses_an_existing_file_or_a_missing_server() {
    let fixture = Fixture::new().await;
    let result = archive::export(
        fixture.server.dir.path(),
        &fixture.original(),
        &passphrase(),
    );
    assert!(format!("{:#}", result.unwrap_err()).contains("already exists"));
    let empty = tempfile::tempdir().unwrap();
    let file = fixture.work.path().join("none.tar.zst.age");
    let result = archive::export(empty.path(), &file, &passphrase());
    assert!(format!("{:#}", result.unwrap_err()).contains("no server"));
    assert!(!file.exists());
}

#[test]
fn export_under_concurrent_writes_is_consistent() {
    let data = tempfile::tempdir().unwrap();
    partycast_server::keys::load_or_create(data.path()).unwrap();
    drop(Database::open(data.path()).unwrap());
    let stop = Arc::new(AtomicBool::new(false));
    let writer = {
        let (path, stop) = (data.path().join("partycast.db"), Arc::clone(&stop));
        std::thread::spawn(move || write_until(&path, &stop))
    };
    let work = tempfile::tempdir().unwrap();
    for round in 0..4 {
        let file = work.path().join(format!("{round}.tar.zst.age"));
        let manifest = export(data.path(), &file);
        let target = work.path().join(format!("{round}"));
        archive::import(&target, &file, &passphrase(), false).unwrap();
        let connection = Connection::open(target.join("partycast.db")).unwrap();
        let check: String = connection
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        assert_eq!(check, "ok");
        let rows: u64 = connection
            .query_row("SELECT count(*) FROM audit_log", [], |row| row.get(0))
            .unwrap();
        assert_eq!(
            rows, manifest.records["audit_log"],
            "the snapshot is one transaction"
        );
    }
    stop.store(true, Ordering::Relaxed);
    assert!(writer.join().unwrap() > 0, "the writer kept writing");
}

/// Inserts rows in short transactions, as the server does, until `stop`.
fn write_until(path: &Path, stop: &AtomicBool) -> u64 {
    let mut connection = Connection::open(path).unwrap();
    connection
        .busy_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let mut written = 0;
    while !stop.load(Ordering::Relaxed) {
        let transaction = connection.transaction().unwrap();
        for _ in 0..3 {
            transaction
                .execute("INSERT INTO audit_log (at, action, detail) VALUES (1, 'test', hex(randomblob(64)))", [])
                .unwrap();
        }
        transaction.commit().unwrap();
        written += 3;
    }
    written
}
