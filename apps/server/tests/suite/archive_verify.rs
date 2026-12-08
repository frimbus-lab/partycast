//! `backup verify`: a backup proves it can be restored, and every way it
//! cannot has its own answer, without touching any data directory.

use std::path::{Path, PathBuf};

use partycast_protocol::Role;
use partycast_server::archive::{self, Passphrase, Problem, Verified};
use partycast_server::backup::verify::report;
use partycast_server::db;
use proptest::prelude::*;
use proptest::test_runner::{Config, TestRunner};

use crate::common;

use common::Server;
use common::archive::{
    Member, add_blob, entries, manifest, member, pack, passphrase, rewrite_manifest, unpack,
};

/// A backup of a community built through the API, with a blob large
/// enough that the archive spans several encrypted chunks.
struct Backup {
    server: Server,
    work: tempfile::TempDir,
    file: PathBuf,
}

impl Backup {
    async fn new() -> Self {
        let server = Server::new();
        let owner = server.new_member().role(Role::Owner).create().await;
        let member = server.new_member().create().await;
        let channel = server.new_channel(&owner).create().await;
        server.new_message(&owner).create().await;
        server
            .new_message(&member)
            .channel(channel.id)
            .create()
            .await;
        add_blob(server.dir.path(), &incompressible(200_000));
        let work = tempfile::tempdir().unwrap();
        std::fs::create_dir(work.path().join("scratch")).unwrap();
        let file = work.path().join("backup.tar.zst.age");
        archive::export(server.dir.path(), &file, &passphrase()).unwrap();
        Self { server, work, file }
    }

    fn bytes(&self) -> Vec<u8> {
        std::fs::read(&self.file).unwrap()
    }

    /// Verifies `bytes`, and checks that nothing is left behind.
    fn verify(&self, bytes: &[u8], passphrase: &Passphrase) -> Result<Verified, Problem> {
        let scratch = self.work.path().join("scratch");
        let result = archive::verify(bytes, passphrase, &scratch);
        assert_eq!(entries(&scratch), Vec::<String>::new(), "{result:?}");
        result
    }

    /// Writes `members` as an archive and verifies it.
    fn verify_members(&self, members: &[Member]) -> Result<Verified, Problem> {
        let file = self.work.path().join("modified.tar.zst.age");
        pack(&file, members);
        self.verify(&std::fs::read(file).unwrap(), &passphrase())
    }
}

/// Bytes zstd cannot shrink, the same on every run.
fn incompressible(length: usize) -> Vec<u8> {
    let mut state = 0x2545_f491_u32;
    (0..length)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            state.to_le_bytes()[0]
        })
        .collect()
}

#[tokio::test]
async fn a_backup_verifies_and_says_what_it_holds() {
    let backup = Backup::new().await;
    let verified = backup.verify(&backup.bytes(), &passphrase()).unwrap();
    let records = &verified.manifest.records;
    assert_eq!(verified.members, Some(records["members"]));
    assert_eq!(verified.members, Some(2));
    assert_eq!(verified.channels, Some(records["channels"]));
    assert_eq!(verified.messages, Some(records["messages"]));
    assert_eq!(verified.bytes, backup.bytes().len() as u64);
    assert_eq!(
        verified.manifest.fingerprint,
        backup.server.state.fingerprint()
    );
    let found = report(&Ok(verified), db::schema_version());
    assert!(!found.failed(), "{}", found.text());
    assert!(found.text().contains("2 members"), "{}", found.text());
}

#[tokio::test]
async fn each_way_a_backup_fails_has_its_own_answer() {
    let backup = Backup::new().await;
    let bytes = backup.bytes();
    let wrong = Passphrase::new("another-throwaway".into()).unwrap();
    let cases: [(Result<Verified, Problem>, &str); 4] = [
        (backup.verify(&bytes, &wrong), "passphrase does not open"),
        (
            backup.verify(&bytes[..bytes.len() - 100], &passphrase()),
            "ends early",
        ),
        (
            backup.verify(&flipped(&bytes, bytes.len() / 2), &passphrase()),
            "damaged",
        ),
        (
            backup.verify(b"plain text, not an archive", &passphrase()),
            "not a PartyCast",
        ),
    ];
    let mut messages = Vec::new();
    for (result, expected) in cases {
        let message = result.unwrap_err().to_string();
        assert!(message.contains(expected), "{message}");
        messages.push(message);
    }
    messages.dedup();
    assert_eq!(messages.len(), 4, "{messages:?}");
}

fn flipped(bytes: &[u8], position: usize) -> Vec<u8> {
    let mut copy = bytes.to_vec();
    copy[position] ^= 0x40;
    copy
}

#[tokio::test]
async fn a_member_that_does_not_match_the_manifest_is_named() {
    let backup = Backup::new().await;
    let mut members = unpack(&backup.file);
    let blob = members[1..]
        .iter()
        .find(|(name, _)| name.starts_with("blobs/"))
        .unwrap()
        .0
        .clone();
    member(&mut members, &blob)[0] ^= 1;
    let problem = backup.verify_members(&members).unwrap_err();
    assert!(matches!(problem, Problem::Contents(_)), "{problem:?}");
    assert!(problem.to_string().contains(&blob), "{problem}");
    let found = report(&Err(problem), db::schema_version());
    assert_eq!(found.findings[0].check, "contents");
}

#[tokio::test]
async fn a_newer_schema_verifies_but_this_build_cannot_restore_it() {
    let backup = Backup::new().await;
    let mut members = unpack(&backup.file);
    let newer = db::schema_version() + 1;
    let database = backup.work.path().join("newer.db");
    std::fs::write(&database, member(&mut members, "partycast.db")).unwrap();
    let connection = rusqlite::Connection::open(&database).unwrap();
    connection
        .pragma_update(None, "user_version", newer)
        .unwrap();
    drop(connection);
    *member(&mut members, "partycast.db") = std::fs::read(&database).unwrap();
    let mut changed = manifest(&members);
    changed["schemaVersion"] = newer.into();
    changed["softwareVersion"] = "9.9.9".into();
    rewrite_manifest(&mut members, changed);
    let verified = backup.verify_members(&members).unwrap();
    let found = report(&Ok(verified), db::schema_version());
    assert!(found.failed());
    let restore = found.findings.last().unwrap();
    assert!(restore.message.contains("cannot restore"), "{restore:?}");
    assert!(restore.fix.as_deref().unwrap().contains("9.9.9 or newer"));
}

#[tokio::test]
async fn any_flipped_byte_or_truncation_fails_without_panicking() {
    let backup = Backup::new().await;
    let bytes = backup.bytes();
    let length = bytes.len();
    let mut runner = TestRunner::new(Config {
        cases: 48,
        ..Config::default()
    });
    let flips = (0..length, 1..=255_u8);
    runner
        .run(&flips, |(position, mask)| {
            let mut damaged = bytes.clone();
            damaged[position] ^= mask;
            prop_assert!(backup.verify(&damaged, &passphrase()).is_err());
            Ok(())
        })
        .unwrap();
    runner
        .run(&(0..length), |cut| {
            let result = backup.verify(&bytes[..cut], &passphrase());
            prop_assert!(matches!(result, Err(Problem::Truncated)), "{result:?}");
            Ok(())
        })
        .unwrap();
}

/// Runs `backup verify` with `args`, the passphrase in the environment
/// and the system's temporary directory in `scratch`.
fn run_cli(args: &[&str], scratch: &Path, stdin: Option<&Path>) -> std::process::Output {
    let mut command = std::process::Command::new(env!("CARGO_BIN_EXE_partycast-server"));
    command
        .args(["backup", "verify"])
        .args(args)
        .env_remove("PARTYCAST_CONFIG")
        .env_remove("PARTYCAST_DATA_DIR")
        .env("PARTYCAST_BACKUP_PASSPHRASE", common::archive::PASSPHRASE)
        .envs(["TMPDIR", "TMP", "TEMP"].map(|name| (name, scratch)));
    command.stdin(stdin.map_or_else(std::process::Stdio::null, |file| {
        std::fs::File::open(file).unwrap().into()
    }));
    let output = command.output().unwrap();
    let printed = String::from_utf8_lossy(&output.stdout) + String::from_utf8_lossy(&output.stderr);
    assert!(!printed.contains(common::archive::PASSPHRASE), "{printed}");
    assert_eq!(entries(scratch), Vec::<String>::new());
    output
}

#[tokio::test]
async fn the_command_exits_by_its_verdict_as_text_json_or_from_stdin() {
    let backup = Backup::new().await;
    let scratch = backup.work.path().join("scratch");
    let file = backup.file.to_str().unwrap();
    let sound = run_cli(&[file], &scratch, None);
    let text = String::from_utf8_lossy(&sound.stdout);
    assert!(sound.status.success(), "{text}");
    assert!(text.contains("pass restore"), "{text}");
    let piped = run_cli(&["-", "--json"], &scratch, Some(&backup.file));
    assert!(piped.status.success());
    let json: serde_json::Value = serde_json::from_slice(&piped.stdout).unwrap();
    assert_eq!(json["findings"][3]["check"], "restore");
    let cut = backup.work.path().join("cut.tar.zst.age");
    std::fs::write(&cut, &backup.bytes()[..1000]).unwrap();
    let truncated = run_cli(&[cut.to_str().unwrap()], &scratch, None);
    assert_eq!(truncated.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&truncated.stdout).contains("FAIL archive"));
    let missing = run_cli(&["no-such.tar.zst.age"], &scratch, None);
    assert!(!missing.status.success());
    assert!(String::from_utf8_lossy(&missing.stderr).contains("cannot open"));
}
