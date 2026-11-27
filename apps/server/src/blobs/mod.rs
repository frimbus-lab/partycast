//! Files, content-addressed (ADR 0010): each blob is stored once under the
//! SHA-256 of its bytes, never changes, and lives behind the [`BlobStore`]
//! port. The filesystem adapter keeps them in `<data_dir>/blobs/sha256/ab/cd/<digest>`,
//! the layout archives carry. What a blob is (its media type, size and who
//! uploaded it) is recorded in SQLite ([`records`]).

pub mod records;

use std::fmt::Debug;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::archive::layout::{self, is_sha256_hex};
use crate::keys::{create_private_dir, private_file_options};

/// Where blobs are kept. A blob is written once, read many times, and
/// removed once nothing refers to it.
pub trait BlobStore: Debug + Send + Sync {
    /// Stores `bytes` and returns their SHA-256 in lower-case hex. Storing the
    /// same bytes again costs nothing.
    ///
    /// # Errors
    /// Fails when the blob cannot be written.
    fn put(&self, bytes: &[u8]) -> io::Result<String>;

    /// The bytes of the blob named `digest`, or `None` if there is none.
    ///
    /// # Errors
    /// Fails when the blob exists but cannot be read.
    fn get(&self, digest: &str) -> io::Result<Option<Vec<u8>>>;

    /// Removes the blob named `digest`; removing one that is gone is no error.
    ///
    /// # Errors
    /// Fails when the blob exists but cannot be removed.
    fn remove(&self, digest: &str) -> io::Result<()>;
}

/// Blobs in a directory, as `sha256/ab/cd/<digest>`.
#[derive(Debug, Clone)]
pub struct FsBlobStore {
    root: PathBuf,
}

impl FsBlobStore {
    /// The store in `<data_dir>/blobs`, created when the first blob is written.
    pub fn in_data_dir(data_dir: &Path) -> Self {
        Self {
            root: data_dir.join(layout::BLOBS),
        }
    }

    /// The file a digest names, if it is a well-formed digest.
    fn path(&self, digest: &str) -> Option<PathBuf> {
        is_sha256_hex(digest).then(|| {
            self.root
                .join("sha256")
                .join(&digest[..2])
                .join(&digest[2..4])
                .join(digest)
        })
    }

    /// Removes the temporary files of writes that a crash interrupted, and
    /// returns how many there were.
    ///
    /// # Errors
    /// Fails when the store cannot be read.
    pub fn sweep_temporary(&self) -> io::Result<usize> {
        let mut removed = 0;
        for first in entries(&self.root.join("sha256"))? {
            for second in entries(&first)? {
                for file in entries(&second)? {
                    if is_temporary(&file) {
                        fs::remove_file(&file)?;
                        removed += 1;
                    }
                }
            }
        }
        Ok(removed)
    }
}

/// The entries of `directory`, or none if it does not exist.
fn entries(directory: &Path) -> io::Result<Vec<PathBuf>> {
    match fs::read_dir(directory) {
        Ok(entries) => entries
            .map(|entry| entry.map(|entry| entry.path()))
            .collect(),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error),
    }
}

/// `.<digest>.<nonce>.tmp`, as [`BlobStore::put`] names them.
fn is_temporary(path: &Path) -> bool {
    let hidden = path
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with('.'));
    hidden && path.extension().is_some_and(|extension| extension == "tmp")
}

/// Lower-case hex of the SHA-256 of `bytes`.
pub fn digest_of(bytes: &[u8]) -> String {
    data_encoding::HEXLOWER.encode(&Sha256::digest(bytes))
}

impl BlobStore for FsBlobStore {
    fn put(&self, bytes: &[u8]) -> io::Result<String> {
        let digest = digest_of(bytes);
        let path = self.path(&digest).expect("a SHA-256 digest is well formed");
        if path.exists() {
            return Ok(digest);
        }
        let directory = path.parent().expect("a blob path has a directory");
        create_private_dir(directory)?;
        // Written whole to a temporary file, then renamed: a blob on disk is
        // always complete, and its name always matches its bytes.
        // A random suffix keeps two uploads of the same bytes from sharing it.
        let mut nonce = [0; 8];
        getrandom::fill(&mut nonce).map_err(io::Error::other)?;
        let suffix = data_encoding::HEXLOWER.encode(&nonce);
        let temporary = directory.join(format!(".{digest}.{suffix}.tmp"));
        let written = write_new(&temporary, bytes).and_then(|()| fs::rename(&temporary, &path));
        if let Err(error) = written {
            let _ = fs::remove_file(&temporary);
            return Err(error);
        }
        sync_directory(directory)?;
        Ok(digest)
    }

    fn get(&self, digest: &str) -> io::Result<Option<Vec<u8>>> {
        let Some(path) = self.path(digest) else {
            return Ok(None);
        };
        match fs::read(path) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn remove(&self, digest: &str) -> io::Result<()> {
        let Some(path) = self.path(digest) else {
            return Ok(());
        };
        match fs::remove_file(path) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    }
}

/// Writes `bytes` to a new owner-only file, on disk before it returns.
fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = private_file_options().create_new(true).open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// Makes a rename in `directory` durable. Windows cannot open a directory.
#[cfg(unix)]
fn sync_directory(directory: &Path) -> io::Result<()> {
    fs::File::open(directory)?.sync_all()
}

#[cfg(not(unix))]
fn sync_directory(_directory: &Path) -> io::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_each_blob_once_under_its_digest() {
        let dir = tempfile::tempdir().unwrap();
        let store = FsBlobStore::in_data_dir(dir.path());
        let digest = store.put(b"hello").unwrap();
        assert_eq!(
            digest,
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
        assert_eq!(store.put(b"hello").unwrap(), digest);
        let path = dir.path().join(format!("blobs/sha256/2c/f2/{digest}"));
        assert_eq!(fs::read(&path).unwrap(), b"hello");
        assert_eq!(store.get(&digest).unwrap().as_deref(), Some(&b"hello"[..]));
        let entries = fs::read_dir(path.parent().unwrap()).unwrap().count();
        assert_eq!(entries, 1, "no temporary file is left behind");
        assert!(layout::is_member(&format!("blobs/sha256/2c/f2/{digest}")));
    }

    #[test]
    fn removes_a_blob_once_and_ignores_malformed_names() {
        let dir = tempfile::tempdir().unwrap();
        let store = FsBlobStore::in_data_dir(dir.path());
        let digest = store.put(b"gone").unwrap();
        store.remove(&digest).unwrap();
        store.remove(&digest).unwrap();
        assert_eq!(store.get(&digest).unwrap(), None);
        store.remove("../../keys/server.key").unwrap();
    }

    #[test]
    fn sweeps_the_temporary_files_of_interrupted_writes() {
        let dir = tempfile::tempdir().unwrap();
        let store = FsBlobStore::in_data_dir(dir.path());
        assert_eq!(store.sweep_temporary().unwrap(), 0);
        let digest = store.put(b"kept").unwrap();
        let directory = store.path(&digest).unwrap();
        let directory = directory.parent().unwrap();
        fs::write(directory.join(format!(".{digest}.0011.tmp")), b"half").unwrap();
        assert_eq!(store.sweep_temporary().unwrap(), 1);
        assert_eq!(fs::read_dir(directory).unwrap().count(), 1);
        assert_eq!(store.get(&digest).unwrap().as_deref(), Some(&b"kept"[..]));
    }

    #[test]
    fn finds_nothing_for_unknown_or_malformed_digests() {
        let dir = tempfile::tempdir().unwrap();
        let store = FsBlobStore::in_data_dir(dir.path());
        assert_eq!(store.get(&"0".repeat(64)).unwrap(), None);
        for name in ["../../keys/server.key", "ABCD", &"g".repeat(64), ""] {
            assert_eq!(store.get(name).unwrap(), None, "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn keeps_blobs_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let store = FsBlobStore::in_data_dir(dir.path());
        let digest = store.put(b"secret").unwrap();
        let path = store.path(&digest).unwrap();
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let directory = path.parent().unwrap();
        assert_eq!(
            fs::metadata(directory).unwrap().permissions().mode() & 0o777,
            0o700
        );
    }
}
