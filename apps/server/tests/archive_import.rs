//! Imports over data a crashed server left, around locks, and with archive
//! members that are not regular files.

use std::fs;
use std::path::{Path, PathBuf};

use partycast_protocol::Role;
use partycast_server::archive::{self, Manifest};

mod common;

use common::Server;
use common::archive::{Member, entries, pack_with, passphrase, unpack};

/// A server with one member, exported into `work`.
async fn exported(work: &Path) -> (Server, PathBuf) {
    let server = Server::new();
    server.new_member().role(Role::Owner).create().await;
    let file = work.join("archive.tar.zst.age");
    archive::export(server.dir.path(), &file, &passphrase()).unwrap();
    (server, file)
}

fn import(target: &Path, file: &Path, replace: bool) -> anyhow::Result<Manifest> {
    archive::import(target, file, &passphrase(), replace)
}

fn error(result: anyhow::Result<Manifest>) -> String {
    format!("{:#}", result.expect_err("the import must fail"))
}

/// Copies the keys and database files of a running server, write-ahead log
/// included, as a crash would leave them.
async fn crashed_copy(work: &Path) -> PathBuf {
    let running = Server::new();
    for _ in 0..3 {
        running.new_member().create().await;
    }
    let copy = work.join("crashed");
    fs::create_dir_all(copy.join("keys")).unwrap();
    let key = Path::new("keys").join("server.key");
    fs::copy(running.dir.path().join(&key), copy.join(&key)).unwrap();
    for name in ["partycast.db", "partycast.db-wal", "partycast.db-shm"] {
        fs::copy(running.dir.path().join(name), copy.join(name)).unwrap();
    }
    let log = fs::metadata(copy.join("partycast.db-wal")).unwrap().len();
    assert!(log > 0, "the copy has an unapplied write-ahead log");
    copy
}

#[tokio::test]
async fn replace_works_over_a_crashed_servers_write_ahead_log() {
    let work = tempfile::tempdir().unwrap();
    let (server, file) = exported(work.path()).await;
    let crashed = crashed_copy(work.path()).await;
    let manifest = import(&crashed, &file, true).unwrap();
    assert_eq!(manifest.fingerprint, server.state.fingerprint());
    assert_eq!(
        entries(&crashed),
        [".partycast.lock", "keys", "partycast.db"]
    );
    let state = common::state(&crashed, None);
    assert_eq!(state.fingerprint(), server.state.fingerprint());
}

#[tokio::test]
async fn data_an_interrupted_import_set_aside_is_never_deleted() {
    let work = tempfile::tempdir().unwrap();
    let (_, file) = exported(work.path()).await;
    let target = work.path().join("target");
    let aside = target.join(".partycast-replaced").join("keys");
    fs::create_dir_all(&aside).unwrap();
    fs::write(aside.join("server.key"), [7; 32]).unwrap();
    for replace in [false, true] {
        assert!(error(import(&target, &file, replace)).contains("interrupted"));
    }
    assert_eq!(fs::read(aside.join("server.key")).unwrap(), [7; 32]);
}

#[tokio::test]
async fn a_server_and_an_import_exclude_each_other() {
    let work = tempfile::tempdir().unwrap();
    let (_, file) = exported(work.path()).await;
    let target = work.path().join("target");
    fs::create_dir(&target).unwrap();
    let server_lock = archive::lock_for_server(&target).unwrap();
    assert!(error(import(&target, &file, false)).contains("stop the server"));
    drop(server_lock);
    // An import holds the lock file exclusively.
    let lock = fs::File::open(target.join(".partycast.lock")).unwrap();
    lock.try_lock().unwrap();
    let refused = archive::lock_for_server(&target).unwrap_err();
    assert!(
        refused.to_string().contains("import is running"),
        "{refused}"
    );
    assert!(error(import(&target, &file, false)).contains("another import"));
    lock.unlock().unwrap();
    import(&target, &file, false).unwrap();
}

/// Imports `members` followed by `other` into a new directory, and returns
/// the error, checking that only the lock file was written.
fn refusal(work: &Path, members: &[Member], other: (&str, tar::EntryType)) -> String {
    let file = work.join(format!("{}.tar.zst.age", other.0.replace('/', "-")));
    pack_with(&file, members, &[other]);
    let target = work.join(format!("target-{:?}", other.1));
    let message = error(import(&target, &file, false));
    assert_eq!(entries(&target), [".partycast.lock"], "{other:?}");
    message
}

#[tokio::test]
async fn links_and_directories_in_an_archive_are_refused() {
    let work = tempfile::tempdir().unwrap();
    let (_, file) = exported(work.path()).await;
    let members = unpack(&file);
    let mut without_key = members.clone();
    without_key.retain(|(name, _)| name != "keys/server.key");
    for kind in [tar::EntryType::Symlink, tar::EntryType::Link] {
        let message = refusal(work.path(), &without_key, ("keys/server.key", kind));
        assert!(
            message.contains("not a regular file"),
            "{kind:?}: {message}"
        );
    }
    let message = refusal(work.path(), &members, ("blobs/", tar::EntryType::Directory));
    assert!(message.contains("does not list"), "{message}");
}

#[cfg(unix)]
#[tokio::test]
async fn a_key_linked_to_a_mounted_secret_is_exported_as_a_file() {
    let work = tempfile::tempdir().unwrap();
    let server = Server::new();
    let secret = work.path().join("secret-volume");
    fs::create_dir(&secret).unwrap();
    let key = server.dir.path().join("keys/server.key");
    fs::rename(&key, secret.join("server.key")).unwrap();
    std::os::unix::fs::symlink(secret.join("server.key"), &key).unwrap();
    std::os::unix::fs::symlink(&secret, server.dir.path().join("keys/linked-dir")).unwrap();
    let file = work.path().join("linked.tar.zst.age");
    let manifest = archive::export(server.dir.path(), &file, &passphrase()).unwrap();
    assert!(manifest.file("keys/server.key").is_some());
    let target = work.path().join("target");
    let imported = import(&target, &file, false).unwrap();
    assert_eq!(imported.fingerprint, server.state.fingerprint());
    assert!(
        fs::symlink_metadata(target.join("keys/server.key"))
            .unwrap()
            .is_file()
    );
}
