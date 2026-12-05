//! Proving that an archive can be restored, without touching any data
//! directory. The archive is read to its end, restored as `import` restores
//! it into a private temporary directory, checked there, and the directory
//! is removed, whatever happens.

use std::cell::Cell;
use std::fmt;
use std::io::{self, Read};
use std::path::Path;
use std::rc::Rc;

use anyhow::Context;
use rusqlite::{Connection, OpenFlags};
use tempfile::TempDir;

use super::Passphrase;
use super::import::{check_integrity, check_key, extract_all};
use super::layout::DATABASE;
use super::manifest::Manifest;
use super::seal::Unsealed;

/// What a sound archive holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verified {
    pub manifest: Manifest,
    /// The archive's size in bytes, as read.
    pub bytes: u64,
    /// Rows a host recognises, when the restored database has the table.
    pub members: Option<u64>,
    pub channels: Option<u64>,
    pub messages: Option<u64>,
}

/// Why an archive cannot be restored.
#[derive(Debug)]
pub enum Problem {
    /// The archive or the temporary directory cannot be read or written.
    Unreadable(anyhow::Error),
    /// The passphrase does not open it.
    WrongPassphrase,
    /// It is not an archive this server writes.
    NotArchive(anyhow::Error),
    /// It ends before its end: an incomplete copy, or damage in its last part.
    Truncated,
    /// Its encryption or compression does not check out.
    Damaged(anyhow::Error),
    /// A member, the database or the key inside fails its check.
    Contents(anyhow::Error),
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unreadable(error) => write!(f, "cannot read the archive: {error:#}"),
            Self::WrongPassphrase => f.write_str(
                "the passphrase does not open this archive: it is wrong, or the archive's \
                 first bytes are damaged",
            ),
            Self::NotArchive(error) => write!(f, "this is not a PartyCast archive: {error:#}"),
            Self::Truncated => f.write_str("the archive ends early, or its last part is damaged"),
            Self::Damaged(error) | Self::Contents(error) => write!(f, "{error:#}"),
        }
    }
}

/// Reads the whole archive from `input` with `passphrase`, restores it
/// into an owner-only directory created in `scratch` and checks it there:
/// every member's size and SHA-256 digest, the database's schema version
/// and integrity, and the server key against the fingerprint. The
/// directory is removed before this returns.
///
/// A schema newer than this build's is verified too; the caller decides
/// what to say about it.
///
/// # Errors
/// Returns the first [`Problem`] found.
pub fn verify(
    input: impl Read,
    passphrase: &Passphrase,
    scratch: &Path,
) -> Result<Verified, Problem> {
    let dir = private_dir(scratch).map_err(Problem::Unreadable)?;
    let watch = Rc::new(Watch::default());
    let input = Watched {
        inner: input,
        watch: Rc::clone(&watch),
    };
    let mut unsealed = Unsealed::open(input, passphrase).map_err(|error| opening(error, &watch))?;
    let mut plaintext = Failing {
        inner: &mut unsealed,
        failed: None,
    };
    let extracted = extract_all(&mut plaintext, dir.path(), u32::MAX);
    let failed = plaintext.failed;
    let manifest = extracted.map_err(|error| reading(error, failed, &watch))?;
    unsealed
        .finish()
        .map_err(|error| reading(error, Some(io::ErrorKind::InvalidData), &watch))?;
    let counts = check_restored(dir.path(), &manifest).map_err(Problem::Contents)?;
    dir.close()
        .context("cannot remove the temporary directory")
        .map_err(Problem::Unreadable)?;
    Ok(Verified {
        manifest,
        bytes: watch.bytes.get(),
        members: counts[0],
        channels: counts[1],
        messages: counts[2],
    })
}

fn private_dir(scratch: &Path) -> anyhow::Result<TempDir> {
    let mut builder = tempfile::Builder::new();
    builder.prefix("partycast-verify-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(std::fs::Permissions::from_mode(0o700));
    }
    builder
        .tempdir_in(scratch)
        .with_context(|| format!("cannot create a directory in {}", scratch.display()))
}

/// Why the outer layers would not open.
fn opening(error: anyhow::Error, watch: &Watch) -> Problem {
    let wrong_passphrase = error.chain().any(|cause| {
        matches!(
            cause.downcast_ref::<age::DecryptError>(),
            Some(age::DecryptError::DecryptionFailed)
        )
    });
    if wrong_passphrase {
        Problem::WrongPassphrase
    } else if watch.at_end.get() && watch.starts_like_age() {
        Problem::Truncated
    } else {
        Problem::NotArchive(error)
    }
}

/// Why reading the members failed: the input's layers when reading them
/// failed, otherwise a member or the manifest.
fn reading(error: anyhow::Error, failed: Option<io::ErrorKind>, watch: &Watch) -> Problem {
    match failed {
        Some(io::ErrorKind::UnexpectedEof) => Problem::Truncated,
        Some(_) if watch.at_end.get() => Problem::Truncated,
        Some(_) => Problem::Damaged(error),
        None => Problem::Contents(error),
    }
}

/// Opens the restored database read-only, checks it and the key, and
/// counts members, channels and messages.
fn check_restored(root: &Path, manifest: &Manifest) -> anyhow::Result<[Option<u64>; 3]> {
    let connection =
        Connection::open_with_flags(root.join(DATABASE), OpenFlags::SQLITE_OPEN_READ_ONLY)
            .context("cannot open the restored partycast.db")?;
    check_integrity(&connection, manifest)?;
    let count = |table: &str| {
        connection
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .ok()
    };
    let counts = [count("members"), count("channels"), count("messages")];
    connection.close().map_err(|(_, error)| error)?;
    check_key(root, manifest)?;
    Ok(counts)
}

/// What reading the archive file showed.
#[derive(Debug, Default)]
struct Watch {
    bytes: Cell<u64>,
    at_end: Cell<bool>,
    head: Cell<[u8; MAGIC.len()]>,
}

/// How every age file starts.
const MAGIC: &[u8; 21] = b"age-encryption.org/v1";

impl Watch {
    fn starts_like_age(&self) -> bool {
        let seen = usize::try_from(self.bytes.get()).unwrap_or(usize::MAX);
        let head = self.head.get();
        head[..seen.min(MAGIC.len())] == MAGIC[..seen.min(MAGIC.len())]
    }
}

/// The archive file, counting what is read from it.
struct Watched<R> {
    inner: R,
    watch: Rc<Watch>,
}

impl<R: Read> Read for Watched<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let read = self.inner.read(buf)?;
        let before = usize::try_from(self.watch.bytes.get()).unwrap_or(usize::MAX);
        if before < MAGIC.len() {
            let mut head = self.watch.head.get();
            let take = read.min(MAGIC.len() - before);
            head[before..before + take].copy_from_slice(&buf[..take]);
            self.watch.head.set(head);
        }
        self.watch.bytes.set(self.watch.bytes.get() + read as u64);
        if read == 0 && !buf.is_empty() {
            self.watch.at_end.set(true);
        }
        Ok(read)
    }
}

/// The plaintext, remembering the first error reading it returned, which
/// tells a damaged archive from a damaged member.
struct Failing<'a, R> {
    inner: &'a mut R,
    failed: Option<io::ErrorKind>,
}

impl<R: Read> Read for Failing<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.inner.read(buf).inspect_err(|error| {
            self.failed.get_or_insert(error.kind());
        })
    }
}

#[cfg(test)]
mod tests;
