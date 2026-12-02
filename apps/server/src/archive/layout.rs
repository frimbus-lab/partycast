//! Which paths make up a server's data, in the data directory and inside an
//! archive (`docs/spec/data.md`).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// The database inside the data directory and the archive.
pub const DATABASE: &str = "partycast.db";
/// The first member of every archive.
pub const MANIFEST: &str = "manifest.json";
/// Directory of long-lived secrets.
pub const KEYS: &str = "keys";
/// Directory of content-addressed files.
pub const BLOBS: &str = "blobs";
/// The empty file a server and an import lock (`archive::lock`).
pub const LOCK: &str = ".partycast.lock";

/// Entries of a data directory that hold server data. Anything else, such
/// as `backups/` or a file system's `lost+found`, is left alone.
pub const DATA_ENTRIES: [&str; 5] = [
    KEYS,
    DATABASE,
    "partycast.db-wal",
    "partycast.db-shm",
    BLOBS,
];

/// The data entries present in `data_dir`.
///
/// # Errors
/// Fails if the directory cannot be read.
pub fn present_entries(data_dir: &Path) -> io::Result<Vec<&'static str>> {
    if !data_dir.try_exists()? {
        return Ok(Vec::new());
    }
    Ok(DATA_ENTRIES
        .into_iter()
        .filter(|entry| fs::symlink_metadata(data_dir.join(entry)).is_ok())
        .collect())
}

/// Whether `path` may appear in an archive besides the manifest:
/// `partycast.db`, `keys/<name>`, or `blobs/sha256/ab/cd/<abcd…>`.
pub fn is_member(path: &str) -> bool {
    match path.split('/').collect::<Vec<_>>().as_slice() {
        [DATABASE] => true,
        [KEYS, name] => is_key_name(name),
        [BLOBS, "sha256", first, second, digest] => {
            is_sha256_hex(digest)
                && digest.get(..2) == Some(*first)
                && digest.get(2..4) == Some(*second)
        }
        _ => false,
    }
}

/// The digest a blob path names, which its content must have.
pub fn blob_digest(path: &str) -> Option<&str> {
    path.strip_prefix("blobs/sha256/")
        .and_then(|rest| rest.rsplit('/').next())
}

/// Lowercase hex of 32 bytes.
pub fn is_sha256_hex(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// A key file name: letters, digits, `.`, `_` and `-`, not hidden, and not
/// a temporary file left by an interrupted write.
fn is_key_name(name: &str) -> bool {
    !name.starts_with('.')
        && !Path::new(name)
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("tmp"))
        && !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Where member `path` lives under `root`.
pub fn member_path(root: &Path, path: &str) -> PathBuf {
    path.split('/')
        .fold(root.to_path_buf(), |dir, part| dir.join(part))
}

/// Every key and blob file under `data_dir`, as member paths, sorted. Files
/// that do not fit the layout, such as a blob still being written, are
/// skipped with a warning.
///
/// # Errors
/// Fails if a directory cannot be read.
pub fn data_files(data_dir: &Path) -> io::Result<Vec<String>> {
    let mut found = Vec::new();
    for top in [KEYS, BLOBS] {
        collect(&data_dir.join(top), top, &mut found)?;
    }
    found.retain(|path| {
        let keep = is_member(path);
        if !keep {
            tracing::warn!(path, "not part of the data layout; left out of the archive");
        }
        keep
    });
    found.sort();
    Ok(found)
}

fn collect(dir: &Path, prefix: &str, found: &mut Vec<String>) -> io::Result<()> {
    let entries = match fs::read_dir(dir) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        // Hidden entries are temporary: uploads being staged, writes in
        // progress. They are never data.
        if name.starts_with('.') {
            continue;
        }
        let path = format!("{prefix}/{name}");
        let kind = entry.file_type()?;
        if kind.is_dir() {
            collect(&entry.path(), &path, found)?;
        } else if kind.is_file() || is_link_to_file(&entry.path(), kind) {
            // A key may be a link to a mounted secret; the archive holds
            // its content as a regular file.
            found.push(path);
        } else if kind.is_symlink() {
            tracing::warn!(path, "a link to a directory; left out of the archive");
        }
    }
    Ok(())
}

fn is_link_to_file(path: &Path, kind: fs::FileType) -> bool {
    kind.is_symlink() && fs::metadata(path).is_ok_and(|target| target.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    const DIGEST: &str = "abcd000000000000000000000000000000000000000000000000000000000000";

    #[test]
    fn members_follow_the_layout() {
        let blob = format!("blobs/sha256/ab/cd/{DIGEST}");
        for path in [
            "partycast.db",
            "keys/server.key",
            "keys/livekit.secret",
            &blob,
        ] {
            assert!(is_member(path), "{path}");
        }
        let misplaced = format!("blobs/sha256/ab/ce/{DIGEST}");
        let upper = format!("blobs/sha256/AB/CD/{}", DIGEST.to_uppercase());
        for path in [
            "manifest.json",
            "../partycast.db",
            "/partycast.db",
            "keys/../partycast.db",
            "keys/.hidden",
            "keys/server.tmp",
            "keys/a/b",
            "keys/",
            "partycast.db-wal",
            "backups/x",
            &misplaced,
            &upper,
        ] {
            assert!(!is_member(path), "{path}");
        }
        assert_eq!(blob_digest(&blob), Some(DIGEST));
    }

    #[test]
    fn data_files_lists_keys_and_blobs_only() {
        let dir = tempfile::tempdir().unwrap();
        let blob_dir = dir.path().join("blobs/sha256/ab/cd");
        fs::create_dir_all(&blob_dir).unwrap();
        fs::create_dir_all(dir.path().join("keys")).unwrap();
        fs::create_dir_all(dir.path().join("backups")).unwrap();
        fs::write(blob_dir.join(DIGEST), "x").unwrap();
        fs::write(blob_dir.join("upload.part"), "x").unwrap();
        fs::write(dir.path().join("keys/server.key"), "k").unwrap();
        fs::write(dir.path().join("keys/server.tmp"), "k").unwrap();
        fs::write(dir.path().join("backups/old"), "b").unwrap();
        let blob = format!("blobs/sha256/ab/cd/{DIGEST}");
        assert_eq!(
            data_files(dir.path()).unwrap(),
            [blob.as_str(), "keys/server.key"]
        );
        assert_eq!(present_entries(dir.path()).unwrap(), ["keys", "blobs"]);
        assert_eq!(
            present_entries(&dir.path().join("missing")).unwrap(),
            [] as [&str; 0]
        );
    }
}
