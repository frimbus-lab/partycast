//! Archives read and written with the `age` tool and the zstd and tar crates,
//! as an operator's standard tools would, so tests can inspect and modify
//! them independently of the server's own code. Every archive a test unpacks
//! or packs here also shows that `age` opens what the server writes, and
//! that the server opens what `age` writes.

use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};

use data_encoding::HEXLOWER;
use partycast_server::archive::Passphrase;
use serde_json::Value;
use sha2::{Digest, Sha256};

/// Obviously not a real secret.
pub const PASSPHRASE: &str = "throwaway-test-passphrase";

/// The test passphrase, with a scrypt work factor low enough to stay fast.
pub fn passphrase() -> Passphrase {
    Passphrase::new(PASSPHRASE.into())
        .unwrap()
        .with_work_factor(2)
}

/// An archive member: its path and content.
pub type Member = (String, Vec<u8>);

/// Every member of the archive at `path`, in order.
pub fn unpack(path: &Path) -> Vec<Member> {
    let plaintext = age("--decrypt", &std::fs::read(path).unwrap());
    let decoder = ruzstd::decoding::StreamingDecoder::new(plaintext.as_slice()).unwrap();
    let mut archive = tar::Archive::new(decoder);
    archive
        .entries()
        .unwrap()
        .map(|entry| {
            let mut entry = entry.unwrap();
            let name = String::from_utf8(entry.path_bytes().into_owned()).unwrap();
            let mut data = Vec::new();
            entry.read_to_end(&mut data).unwrap();
            (name, data)
        })
        .collect()
}

/// Writes `members` as an archive at `path`.
pub fn pack(path: &Path, members: &[Member]) {
    pack_with(path, members, &[]);
}

/// Writes `members`, then entries of other kinds (links to `/etc/passwd`,
/// empty directories), as an archive at `path`.
pub fn pack_with(path: &Path, members: &[Member], others: &[(&str, tar::EntryType)]) {
    let mut builder = tar::Builder::new(Vec::new());
    for (name, data) in members {
        let mut header = tar::Header::new_gnu();
        header.set_size(data.len() as u64);
        header.set_mode(0o600);
        builder
            .append_data(&mut header, name, data.as_slice())
            .unwrap();
    }
    for (name, kind) in others {
        let mut header = tar::Header::new_gnu();
        header.set_entry_type(*kind);
        header.set_size(0);
        header.set_mode(0o700);
        if kind.is_symlink() || kind.is_hard_link() {
            builder
                .append_link(&mut header, name, "/etc/passwd")
                .unwrap();
        } else {
            builder.append_data(&mut header, name, &[][..]).unwrap();
        }
    }
    seal(path, &builder.into_inner().unwrap());
}

/// Compresses and encrypts `tar` into an archive at `path`.
fn seal(path: &Path, tar: &[u8]) {
    let compressed =
        ruzstd::encoding::compress_to_vec(tar, ruzstd::encoding::CompressionLevel::Fastest);
    std::fs::write(path, age("--encrypt", &compressed)).unwrap();
}

/// What the reference `age` tool (`mise.toml`) makes of `input` with the test
/// passphrase, which its `batchpass` plugin takes from the environment.
fn age(direction: &str, input: &[u8]) -> Vec<u8> {
    let mut tool = Command::new("age")
        .args([direction, "-j", "batchpass"])
        .env("AGE_PASSPHRASE", PASSPHRASE)
        .env("AGE_PASSPHRASE_WORK_FACTOR", "2")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("`age` is not on PATH; run the tests through mise");
    let mut stdin = tool.stdin.take().unwrap();
    let output = std::thread::scope(|scope| {
        // The tool may stop reading early; its exit status then says why.
        scope.spawn(move || stdin.write_all(input));
        tool.wait_with_output().unwrap()
    });
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "age {direction}: {errors}");
    output.stdout
}

/// The parsed manifest, the first member.
pub fn manifest(members: &[Member]) -> Value {
    assert_eq!(members[0].0, "manifest.json");
    serde_json::from_slice(&members[0].1).unwrap()
}

/// Replaces the manifest, then recomputes every file's digest and size.
pub fn rewrite_manifest(members: &mut [Member], mut manifest: Value) {
    for file in manifest["files"].as_array_mut().unwrap() {
        let path = file["path"].as_str().unwrap();
        let data = &members.iter().find(|(name, _)| name == path).unwrap().1;
        file["size"] = data.len().into();
        file["sha256"] = HEXLOWER.encode(&Sha256::digest(data)).into();
    }
    members[0].1 = serde_json::to_vec(&manifest).unwrap();
}

/// The content of member `path`.
pub fn member<'a>(members: &'a mut [Member], path: &str) -> &'a mut Vec<u8> {
    &mut members.iter_mut().find(|(name, _)| name == path).unwrap().1
}

/// The names in `dir`, sorted; empty if it does not exist.
pub fn entries(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir).map_or_else(
        |_| Vec::new(),
        |entries| {
            entries
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect()
        },
    );
    names.sort();
    names
}

/// Puts a content-addressed blob into `data_dir`, as a later blob store will.
pub fn add_blob(data_dir: &Path, content: &[u8]) -> String {
    let digest = HEXLOWER.encode(&Sha256::digest(content));
    let dir = data_dir
        .join("blobs/sha256")
        .join(&digest[..2])
        .join(&digest[2..4]);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(&digest), content).unwrap();
    format!("blobs/sha256/{}/{}/{digest}", &digest[..2], &digest[2..4])
}

/// Every file and directory under `dir` is private to its owner.
#[cfg(unix)]
pub fn assert_owner_only(dir: &Path) {
    use std::os::unix::fs::PermissionsExt;
    for entry in std::fs::read_dir(dir).unwrap() {
        let entry = entry.unwrap();
        let mode = entry.metadata().unwrap().permissions().mode() & 0o777;
        let expected = if entry.file_type().unwrap().is_dir() {
            assert_owner_only(&entry.path());
            0o700
        } else {
            0o600
        };
        assert_eq!(mode, expected, "{}", entry.path().display());
    }
}
